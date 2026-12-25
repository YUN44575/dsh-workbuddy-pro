/**
 * Offline AES-256-GCM decryption for WorkBuddy desktop `$wbEncrypted` credential fields.
 *
 * Attribution (MIT):
 *   - Field framing AAD & key derivation ported from `dingminhua/dsh-connect-workbuddy`
 *     (`src/at-rest.ts`, Copyright (c) 2026 LaoDing) and `dsh-rotakit`
 *     (`2861292267/DSH-Official-WorkBuddy-Credit-Proxy`).
 *
 * Note for WorkBuddy 5.13.2+ on Windows:
 *   `<installDir>\WorkBuddy.exe` is a launcher stub, NOT Electron. The real Electron
 *   binary lives under `<installDir>\versions\<ver>\WorkBuddy-app.exe`.
 *
 * Security hygiene:
 *   - Keys are cached strictly in memory for the process lifetime.
 *   - Neither key payloads nor decrypted tokens are ever written to logs.
 */
import { execFile, execFileSync } from 'node:child_process'
import { createDecipheriv, createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const AAD_DOMAIN = Buffer.from('WB-AAD\0', 'ascii')
const SYMMETRIC_SCHEME = 'sym-v1'
const FIELD_FORMAT_ID = 'WBEV1'
const FIELD_FRAMING_CODE = 2
const KEY_FETCH_TIMEOUT_MS = 10_000
const KEY_FAILURE_BACKOFF_MS = 30_000

const atRestKeysById = new Map()
let inflightKeys = null
let lastKeyFailureAtMs = 0

function encodeUint32(value) {
  const bytes = Buffer.allocUnsafe(4)
  bytes.writeUInt32BE(value)
  return bytes
}

function encodeLengthPrefixed(value) {
  const bytes = Buffer.from(value, 'utf8')
  return Buffer.concat([encodeUint32(bytes.length), bytes])
}

export function fieldAad(keyId, suite, scheme = SYMMETRIC_SCHEME) {
  if (!/^[0-9a-f]{16}$/u.test(keyId)) {
    throw new Error('workbuddy: envelope keyId is malformed')
  }
  return Buffer.concat([
    AAD_DOMAIN,
    Buffer.from([1]),
    encodeLengthPrefixed(FIELD_FORMAT_ID),
    encodeLengthPrefixed(scheme),
    encodeUint32(suite),
    encodeLengthPrefixed(keyId),
    Buffer.from([FIELD_FRAMING_CODE]),
    Buffer.from([0]),
    Buffer.from([0]),
  ])
}

export function isEncryptedField(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const keys = Object.keys(value).sort()
  return (
    keys.length === 2 &&
    keys[0] === '$wbEncrypted' &&
    keys[1] === 'envelope' &&
    value.$wbEncrypted === 1 &&
    typeof value.envelope === 'string'
  )
}

export function encryptedFieldKeyId(field) {
  try {
    const record = JSON.parse(Buffer.from(field.envelope, 'base64').toString('utf8'))
    return typeof record?.keyId === 'string' ? record.keyId : undefined
  } catch {
    return undefined
  }
}

export function deriveAtRestKeyId(key) {
  return createHash('sha256').update(key).digest('hex').slice(0, 16)
}

/**
 * Derive the 32-byte field key from the desktop app's loggerGet() JSON payload.
 * IMPORTANT: hashes the base64 STRING itself (`atRestSecretKey`), not decoded bytes.
 */
export function deriveAtRestKey(payloadJson) {
  let payload
  try {
    payload = JSON.parse(payloadJson)
  } catch {
    throw new Error('workbuddy: at-rest key payload is not valid JSON')
  }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new Error('workbuddy: at-rest key payload is not an object')
  }
  const secret = payload.atRestSecretKey
  if (typeof secret !== 'string' || secret === '') {
    throw new Error('workbuddy: at-rest key payload carries no atRestSecretKey')
  }
  return createHash('sha256').update(secret, 'utf8').digest()
}

export function openEncryptedField(field, key) {
  let envelope
  try {
    envelope = JSON.parse(Buffer.from(field.envelope, 'base64').toString('utf8'))
  } catch {
    throw new Error('workbuddy: encrypted field envelope is not valid JSON')
  }
  if (typeof envelope !== 'object' || envelope === null || Array.isArray(envelope)) {
    throw new Error('workbuddy: encrypted field envelope is not an object')
  }
  const { suite, keyId, nonce, authTag, ciphertext } = envelope
  if (typeof suite !== 'number' || typeof keyId !== 'string') {
    throw new Error('workbuddy: encrypted field envelope is missing suite or keyId')
  }
  if (typeof nonce !== 'string' || typeof authTag !== 'string' || typeof ciphertext !== 'string') {
    throw new Error('workbuddy: encrypted field envelope is missing nonce, authTag or ciphertext')
  }
  const expectedKeyId = deriveAtRestKeyId(key)
  if (keyId !== expectedKeyId) {
    throw new Error(`workbuddy: encrypted field belongs to key ${keyId}, not ${expectedKeyId}`)
  }
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(nonce, 'base64'), { authTagLength: 16 })
  decipher.setAAD(fieldAad(keyId, suite))
  decipher.setAuthTag(Buffer.from(authTag, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64')), decipher.final()]).toString('utf8')
}

export function openMaybeEncrypted(value, keysById) {
  if (typeof value === 'string') return value
  if (!isEncryptedField(value)) return ''
  if (!(keysById instanceof Map) || keysById.size === 0) return ''
  const wantedId = encryptedFieldKeyId(value)
  let key = wantedId ? keysById.get(wantedId) : undefined
  if (!key && keysById.size === 1) {
    key = keysById.values().next().value
  }
  if (!key) return ''
  return openEncryptedField(value, key)
}

function macosBundleExecutable(bundle) {
  try {
    const plist = fs.readFileSync(path.join(bundle, 'Contents', 'Info.plist'), 'utf8')
    const idMatch = /<key>\s*CFBundleIdentifier\s*<\/key>\s*<string>([^<]*)<\/string>/u.exec(plist)?.[1]?.trim()
    if (idMatch && !/workbuddy|codebuddy/i.test(idMatch)) return undefined
    const name = /<key>\s*CFBundleExecutable\s*<\/key>\s*<string>([^<]*)<\/string>/u.exec(plist)?.[1]?.trim()
    if (!name || name.includes('/') || name.includes('\\') || name === '.' || name === '..') return undefined
    return path.join(bundle, 'Contents', 'MacOS', name)
  } catch {
    return undefined
  }
}

function windowsRegistryInstallDirs() {
  if (process.platform !== 'win32') return []
  const roots = [
    'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  ]
  const dirs = []
  for (const root of roots) {
    let listing = ''
    try {
      listing = execFileSync('reg', ['query', root, '/s', '/v', 'DisplayName'], {
        encoding: 'utf8',
        timeout: 5000,
        windowsHide: true,
        maxBuffer: 8 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
    } catch {
      continue
    }
    const blocks = listing.split(/\r?\n(?=HKEY_)/u).filter((blk) => /WorkBuddy|CodeBuddy/iu.test(blk))
    for (const blk of blocks) {
      const keyPath = /^(HKEY_[^\r\n]+)/u.exec(blk)?.[1]?.trim()
      if (!keyPath) continue
      for (const valueName of ['DisplayIcon', 'InstallLocation']) {
        try {
          const out = execFileSync('reg', ['query', keyPath, '/v', valueName], {
            encoding: 'utf8',
            timeout: 5000,
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'ignore'],
          })
          const raw = /REG_(?:SZ|EXPAND_SZ)\s+(.+)$/mu.exec(out)?.[1]?.trim()
          if (!raw) continue
          const cleaned = raw.replace(/^"/u, '').replace(/",-?\d+$/u, '').replace(/,-?\d+$/u, '').trim()
          if (!cleaned) continue
          dirs.push(/\.exe$/i.test(cleaned) ? path.dirname(cleaned) : cleaned)
        } catch {
          // ignore missing registry value
        }
      }
    }
  }
  return dirs
}

function compareVersionsDesc(a, b) {
  const pa = a.split(/[^0-9]+/).filter(Boolean).map(Number)
  const pb = b.split(/[^0-9]+/).filter(Boolean).map(Number)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] ?? 0
    const db = pb[i] ?? 0
    if (da !== db) return db - da
  }
  return b.localeCompare(a)
}

function collectWindowsBinariesFromDir(dir, out) {
  if (!dir) return
  try {
    if (!fs.existsSync(dir)) return
  } catch {
    return
  }
  // 1) Preferred for WorkBuddy 5.13.2+: <dir>\versions\<ver>\WorkBuddy-app.exe
  const versionsDir = path.join(dir, 'versions')
  try {
    if (fs.existsSync(versionsDir) && fs.statSync(versionsDir).isDirectory()) {
      const subdirs = fs
        .readdirSync(versionsDir, { withFileTypes: true })
        .filter((ent) => ent.isDirectory() && !ent.name.startsWith('.'))
        .map((ent) => ent.name)
        .sort(compareVersionsDesc)
      for (const sub of subdirs) {
        const appExe = path.join(versionsDir, sub, 'WorkBuddy-app.exe')
        if (fs.existsSync(appExe)) out.push(appExe)
      }
    }
  } catch {
    // ignore unreadable versions dir
  }
  // 2) Direct WorkBuddy-app.exe or WorkBuddy.exe (older layouts)
  for (const name of ['WorkBuddy-app.exe', 'WorkBuddy.exe', 'WorkBuddyAI.exe']) {
    const candidate = path.join(dir, name)
    try {
      if (fs.existsSync(candidate)) out.push(candidate)
    } catch {
      // skip
    }
  }
}

export function resolveElectronBinaries(configExePath = '', platform = process.platform, env = process.env) {
  const seen = new Set()
  const out = []
  const add = (p) => {
    if (!p) return
    const norm = path.normalize(p)
    const key = platform === 'win32' ? norm.toLowerCase() : norm
    if (seen.has(key)) return
    try {
      if (!fs.existsSync(norm)) return
    } catch {
      return
    }
    seen.add(key)
    out.push(norm)
  }

  const explicit = [configExePath, env.WORKBUDDY_APP_EXECUTABLE, env.WORKBUDDY_EXE_PATH]
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean)

  if (platform === 'win32') {
    const raw = []
    const rootDirs = []
    for (const p of explicit) {
      if (/WorkBuddy-app\.exe$/i.test(p)) raw.push(p)
      rootDirs.push(/\.exe$/i.test(p) ? path.dirname(p) : p)
    }
    rootDirs.push(...windowsRegistryInstallDirs())
    const localAppData = env.LOCALAPPDATA?.trim()
    const programFiles = env.ProgramFiles?.trim() || 'C:\\Program Files'
    const programFilesX86 = env['ProgramFiles(x86)']?.trim() || 'C:\\Program Files (x86)'
    if (localAppData) {
      rootDirs.push(path.join(localAppData, 'Programs', 'WorkBuddy'))
      rootDirs.push(path.join(localAppData, 'WorkBuddy'))
    }
    rootDirs.push(
      path.join(programFiles, 'WorkBuddy'),
      path.join(programFilesX86, 'WorkBuddy'),
      'C:\\WorkBuddy',
      'D:\\WorkBuddy',
      'E:\\WorkBuddy',
    )
    for (const dir of rootDirs) {
      collectWindowsBinariesFromDir(dir, raw)
    }
    for (const p of explicit) raw.push(p)
    for (const candidate of raw) add(candidate)
    return out
  }

  if (platform === 'darwin') {
    for (const p of explicit) add(p)
    for (const base of ['/Applications', path.join(os.homedir(), 'Applications')]) {
      for (const bundleName of ['WorkBuddy.app', 'WorkBuddy AI.app']) {
        add(macosBundleExecutable(path.join(base, bundleName)))
      }
    }
    return out
  }

  for (const p of explicit) add(p)
  return out
}

function fetchAtRestKeyPayload(executable) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    delete env.ELECTRON_NO_ATTACH_CONSOLE
    delete env.NODE_OPTIONS
    execFile(
      executable,
      [
        '-e',
        "try{process.stdout.write(process._linkedBinding('electron_browser_workbuddy_storage').loggerGet())}catch(e){process.exitCode=3;process.stderr.write(String(e&&e.message||e))}",
      ],
      {
        env,
        timeout: KEY_FETCH_TIMEOUT_MS,
        windowsHide: true,
        maxBuffer: 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error !== null) {
          reject(new Error(`at-rest key fetch failed (${String(stderr || error.message).trim()})`))
          return
        }
        const payload = String(stdout ?? '').trim()
        if (!payload.startsWith('{')) {
          reject(new Error('executable did not return JSON key payload (launcher stub?)'))
          return
        }
        resolve(payload)
      },
    )
  })
}

export async function ensureAtRestKeys(configExePath = '') {
  if (atRestKeysById.size > 0) return atRestKeysById
  if (Date.now() - lastKeyFailureAtMs < KEY_FAILURE_BACKOFF_MS) return atRestKeysById
  if (inflightKeys !== null) return inflightKeys

  inflightKeys = (async () => {
    const candidates = resolveElectronBinaries(configExePath)
    if (candidates.length === 0) {
      lastKeyFailureAtMs = Date.now()
      return atRestKeysById
    }
    let anySuccess = false
    for (const exe of candidates) {
      try {
        const payload = await fetchAtRestKeyPayload(exe)
        const key = deriveAtRestKey(payload)
        atRestKeysById.set(deriveAtRestKeyId(key), key)
        anySuccess = true
        break
      } catch {
        // try next candidate (e.g. launcher stub -> real WorkBuddy-app.exe)
      }
    }
    lastKeyFailureAtMs = anySuccess ? 0 : Date.now()
    return atRestKeysById
  })().finally(() => {
    inflightKeys = null
  })
  return inflightKeys
}

function decodeJwtTimes(token) {
  if (typeof token !== 'string') return { iatMs: 0, expMs: 0 }
  const parts = token.trim().split('.')
  if (parts.length !== 3) return { iatMs: 0, expMs: 0 }
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    const iat = Number(payload?.iat)
    const exp = Number(payload?.exp)
    return {
      iatMs: Number.isFinite(iat) && iat > 0 ? iat * 1000 : 0,
      expMs: Number.isFinite(exp) && exp > 0 ? exp * 1000 : 0,
    }
  } catch {
    return { iatMs: 0, expMs: 0 }
  }
}

export function parseDesktopAuthData(parsed, keysById = new Map()) {
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: '登录信息文件不是合法 JSON 对象' }
  }
  const auth = parsed.auth && typeof parsed.auth === 'object' ? parsed.auth : null
  const account = parsed.account && typeof parsed.account === 'object' ? parsed.account : null
  if (!auth) {
    return { ok: false, error: '登录信息文件缺少 auth 字段' }
  }

  let accessToken = ''
  let refreshToken = ''
  let nickname = ''
  let email = ''
  try {
    accessToken = openMaybeEncrypted(auth.accessToken, keysById).trim()
    refreshToken = openMaybeEncrypted(auth.refreshToken, keysById).trim()
    nickname = openMaybeEncrypted(account?.nickname, keysById).trim()
    email = openMaybeEncrypted(account?.email, keysById).trim()
  } catch (error) {
    return { ok: false, error: `解密本地凭据失败：${error?.message ?? error}` }
  }

  if (accessToken === '' || accessToken.length < 16) {
    const encrypted = isEncryptedField(auth.accessToken)
    return {
      ok: false,
      error: encrypted
        ? '未能解密 $wbEncrypted accessToken（未找到可用的官方客户端密钥）'
        : '登录信息里没有可用的 accessToken',
    }
  }

  const uid = String(account?.uid ?? '').trim()
  const { iatMs, expMs } = decodeJwtTimes(accessToken)
  return {
    ok: true,
    account: {
      uid: uid || null,
      name: nickname || email || 'WorkBuddy',
      accessToken,
      refreshToken: refreshToken.length >= 16 ? refreshToken : null,
      product: typeof account?.type === 'string' && account.type.trim() !== '' ? account.type.trim() : 'personal',
      enterpriseId:
        typeof account?.enterpriseId === 'string' && account.enterpriseId.trim() !== ''
          ? account.enterpriseId.trim()
          : null,
      domain: typeof auth.domain === 'string' ? auth.domain.trim() : '',
      iatMs,
      expMs,
    },
  }
}

export async function readDesktopAuthFile(filePath, { keysById = null, configExePath = '' } = {}) {
  try {
    if (!fs.existsSync(filePath)) return { ok: false, error: `文件不存在：${filePath}` }
    const stat = fs.statSync(filePath)
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
    const keys = keysById ?? (await ensureAtRestKeys(configExePath))
    const result = parseDesktopAuthData(parsed, keys)
    if (!result.ok) return result
    return { ok: true, account: { ...result.account, mtimeMs: stat.mtimeMs } }
  } catch (error) {
    return { ok: false, error: `读取登录信息失败：${error?.message ?? error}` }
  }
}

export async function readAllOfficialDesktopAccounts({ workbuddyDir, configExePath = '' } = {}) {
  const wbDir = workbuddyDir || path.join(os.homedir(), '.workbuddy')
  const files = []
  const liveFile = path.join(wbDir, 'auth', 'workbuddy-desktop.info')
  if (fs.existsSync(liveFile)) files.push(liveFile)

  const slotsDir = path.join(wbDir, 'auth-slots')
  if (fs.existsSync(slotsDir)) {
    try {
      for (const ent of fs.readdirSync(slotsDir, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue
        const f = path.join(slotsDir, ent.name, 'workbuddy-desktop.info')
        if (fs.existsSync(f)) files.push(f)
      }
    } catch {
      // ignore unreadable slots dir
    }
  }

  if (files.length === 0) {
    return { ok: false, error: '未在本机找到任何 WorkBuddy 登录文件（auth/ 或 auth-slots/ 为空）', accounts: [] }
  }

  const keys = await ensureAtRestKeys(configExePath)
  const byUid = new Map()
  const anonymous = []
  let lastError = ''

  for (const file of files) {
    const res = await readDesktopAuthFile(file, { keysById: keys, configExePath })
    if (!res.ok) {
      lastError = res.error
      continue
    }
    const acc = res.account
    if (!acc.uid) {
      anonymous.push(acc)
      continue
    }
    const prev = byUid.get(acc.uid)
    const newer =
      !prev ||
      (acc.iatMs || 0) > (prev.iatMs || 0) ||
      ((acc.iatMs || 0) === (prev.iatMs || 0) && (acc.expMs || 0) > (prev.expMs || 0)) ||
      ((acc.iatMs || 0) === (prev.iatMs || 0) &&
        (acc.expMs || 0) === (prev.expMs || 0) &&
        (acc.mtimeMs || 0) > (prev.mtimeMs || 0))
    if (newer) byUid.set(acc.uid, acc)
  }

  const accounts = [...byUid.values(), ...anonymous]
  if (accounts.length === 0) {
    return { ok: false, error: lastError || '未能解密任何本地 WorkBuddy 账号凭据', accounts: [] }
  }
  return { ok: true, accounts }
}
