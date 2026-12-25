/**
 * Windows 官方 WorkBuddy 客户端联动：
 *   - 自动探测 WorkBuddy.exe 安装路径（零硬编码，支持 config / WORKBUDDY_EXE_PATH 覆盖）
 *   - 本地 auth-slots 无吊销槽位切换（不点退出、不注销服务端会话、保留 .migrated 防旧目录回迁）
 *   - 调用包内 scripts/wb-token.ps1 从官方客户端进程内存静默提取当前登录账号 token
 *
 * 非 Windows 平台自动降级为 unsupported，不影响核心账号池与签到功能。
 */
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { readAllOfficialDesktopAccounts } from './at-rest.js'
import { DEFAULT_BASE_URL, readStore, routeFromToken, snapshotAccounts, writeStore } from './store.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const EMBEDDED_TOKEN_SCRIPT = path.resolve(__dirname, '..', 'scripts', 'wb-token.ps1')
const SLOT_KEY_RX = /^[a-zA-Z0-9_-]{1,80}$/
const AUTH_SESSION_FILES = [
  'workbuddy-desktop.info',
  'workbuddy-desktop.info.logged-out',
  'workbuddy-desktop.info.logout-origin.json',
]

export function isOfficialBridgeSupported(platform = process.platform) {
  return platform === 'win32'
}

export function workbuddyHome() {
  const fromEnv = process.env.WORKBUDDY_HOME?.trim()
  return fromEnv !== undefined && fromEnv !== '' ? fromEnv : path.join(os.homedir(), '.workbuddy')
}

/** 构造干净的子进程环境：剥离 DSH Electron 宿主变量，避免拉起官方客户端秒退。 */
export function cleanChildEnv(baseEnv = process.env) {
  const env = { ...baseEnv }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_NO_ATTACH_CONSOLE
  delete env.NODE_OPTIONS
  return env
}

export function safeSlotKey(uid) {
  if (typeof uid !== 'string') return null
  const trimmed = uid.trim()
  return SLOT_KEY_RX.test(trimmed) ? trimmed : null
}

/** 自动探测 Windows 上 WorkBuddy.exe 的安装路径。 */
export function resolveOfficialExePath(configExePath = '') {
  if (!isOfficialBridgeSupported()) return null
  const candidates = []
  if (typeof configExePath === 'string' && configExePath.trim() !== '') candidates.push(configExePath.trim())
  if (typeof process.env.WORKBUDDY_EXE_PATH === 'string' && process.env.WORKBUDDY_EXE_PATH.trim() !== '') {
    candidates.push(process.env.WORKBUDDY_EXE_PATH.trim())
  }
  const localAppData = process.env.LOCALAPPDATA?.trim()
  const programFiles = process.env.ProgramFiles?.trim() || 'C:\\Program Files'
  const programFilesX86 = process.env['ProgramFiles(x86)']?.trim() || 'C:\\Program Files (x86)'
  if (localAppData) {
    candidates.push(path.join(localAppData, 'Programs', 'WorkBuddy', 'WorkBuddy.exe'))
    candidates.push(path.join(localAppData, 'WorkBuddy', 'WorkBuddy.exe'))
  }
  candidates.push(
    path.join(programFiles, 'WorkBuddy', 'WorkBuddy.exe'),
    path.join(programFilesX86, 'WorkBuddy', 'WorkBuddy.exe'),
    'C:\\WorkBuddy\\WorkBuddy.exe',
    'D:\\WorkBuddy\\WorkBuddy.exe',
    'E:\\WorkBuddy\\WorkBuddy.exe',
  )
  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate)) return candidate
    } catch {
      // skip inaccessible path
    }
  }
  return null
}

export function resolveTokenScriptPath() {
  const override = process.env.WORKBUDDY_TOKEN_SCRIPT?.trim()
  if (override && fs.existsSync(override)) return override
  return fs.existsSync(EMBEDDED_TOKEN_SCRIPT) ? EMBEDDED_TOKEN_SCRIPT : null
}

export function readOfficialCurrentUid(wbDir = workbuddyHome()) {
  try {
    const infoFile = path.join(wbDir, 'auth', 'workbuddy-desktop.info')
    if (!fs.existsSync(infoFile)) return null
    const parsed = JSON.parse(fs.readFileSync(infoFile, 'utf8'))
    if (!parsed?.auth) return null
    return safeSlotKey(String(parsed?.account?.uid ?? ''))
  } catch {
    return null
  }
}

export function listSavedAuthSlots(wbDir = workbuddyHome()) {
  try {
    const slotsDir = path.join(wbDir, 'auth-slots')
    if (!fs.existsSync(slotsDir)) return []
    return fs
      .readdirSync(slotsDir, { withFileTypes: true })
      .filter((ent) => ent.isDirectory() && safeSlotKey(ent.name) !== null)
      .filter((ent) => fs.existsSync(path.join(slotsDir, ent.name, 'workbuddy-desktop.info')))
      .map((ent) => ent.name)
  } catch {
    return []
  }
}

function copyDirFiles(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true })
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (!ent.isFile()) continue
    fs.copyFileSync(path.join(srcDir, ent.name), path.join(dstDir, ent.name))
  }
}

/**
 * 切换官方客户端本地 auth 槽位（纯本地文件操作，不触发服务端 logout 吊销）：
 *   1. 若当前 auth/ 已登录某 uid，完整备份到 auth-slots/<currentUid>/；
 *   2. 保留 workbuddy-desktop.info.migrated，阻止官方端把旧目录凭据迁回；
 *   3. 若目标 uid 已有存档且 !fresh，恢复该槽位；否则清空当前登录文件以便干净登录新号。
 */
export function switchOfficialAuthSlot({ workbuddyDir = workbuddyHome(), targetUid = null, fresh = false } = {}) {
  const authDir = path.join(workbuddyDir, 'auth')
  const slotsDir = path.join(workbuddyDir, 'auth-slots')
  fs.mkdirSync(authDir, { recursive: true })
  fs.mkdirSync(slotsDir, { recursive: true })

  const previousUid = readOfficialCurrentUid(workbuddyDir)
  if (previousUid !== null) {
    copyDirFiles(authDir, path.join(slotsDir, previousUid))
  }

  const migratedFile = path.join(authDir, 'workbuddy-desktop.info.migrated')
  if (!fs.existsSync(migratedFile)) {
    fs.writeFileSync(
      migratedFile,
      JSON.stringify({ version: 1, result: 'already-migrated', migratedAt: new Date().toISOString() }),
      'utf8',
    )
  }

  const cleanTarget = safeSlotKey(targetUid)
  if (cleanTarget !== null && !fresh && previousUid === cleanTarget) {
    return { mode: 'already-active', previousUid, targetUid: cleanTarget }
  }

  const targetSlotDir = cleanTarget !== null ? path.join(slotsDir, cleanTarget) : null
  const hasSavedTarget =
    targetSlotDir !== null && !fresh && fs.existsSync(path.join(targetSlotDir, 'workbuddy-desktop.info'))

  for (const name of AUTH_SESSION_FILES) {
    const file = path.join(authDir, name)
    if (fs.existsSync(file)) {
      fs.rmSync(file, { force: true })
    }
  }

  if (hasSavedTarget) {
    copyDirFiles(targetSlotDir, authDir)
    return { mode: 'restored', previousUid, targetUid: cleanTarget }
  }
  return { mode: 'clean-login', previousUid, targetUid: cleanTarget }
}

function execFileAsync(command, args, options = {}) {
  return new Promise((resolve) => {
    execFile(command, args, { windowsHide: true, maxBuffer: 4 * 1024 * 1024, ...options }, (error, stdout, stderr) => {
      resolve({
        ok: error === null,
        code: error ? (typeof error.code === 'number' ? error.code : error.code || 1) : 0,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? ''),
        error,
      })
    })
  })
}

export async function isOfficialWorkbuddyRunning() {
  if (!isOfficialBridgeSupported()) return false
  const res = await execFileAsync('tasklist', ['/FI', 'IMAGENAME eq WorkBuddy-app.exe', '/NH'], { timeout: 5000 })
  return /WorkBuddy-app\.exe/i.test(res.stdout)
}

export async function stopOfficialWorkbuddy() {
  if (!isOfficialBridgeSupported()) return false
  const wasRunning = await isOfficialWorkbuddyRunning()
  if (!wasRunning) return false
  await execFileAsync('taskkill', ['/IM', 'WorkBuddy-app.exe', '/F'], { timeout: 8000 })
  await execFileAsync('taskkill', ['/IM', 'WorkBuddy.exe', '/F'], { timeout: 5000 })
  for (let attempt = 0; attempt < 15; attempt += 1) {
    if (!(await isOfficialWorkbuddyRunning())) break
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  return true
}

export function launchOfficialWorkbuddy(configExePath = '') {
  if (!isOfficialBridgeSupported()) {
    throw new Error('官方客户端联动目前仅支持 Windows')
  }
  const exePath = resolveOfficialExePath(configExePath)
  if (!exePath) {
    throw new Error('未自动找到官方 WorkBuddy.exe，可通过环境变量 WORKBUDDY_EXE_PATH 或插件配置 workbuddyExePath 指定路径')
  }
  const child = spawn(exePath, [], {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
    env: cleanChildEnv(),
  })
  child.unref()
  return exePath
}

function extractTrailingJson(text) {
  const trimmed = String(text ?? '').trim()
  if (trimmed === '') return null
  try {
    return JSON.parse(trimmed)
  } catch {
    // scan backward from trailing '[' or '{'
  }
  for (let index = trimmed.length - 1; index >= 0; index -= 1) {
    const ch = trimmed[index]
    if (ch !== '{' && ch !== '[') continue
    try {
      return JSON.parse(trimmed.slice(index))
    } catch {
      // continue scanning
    }
  }
  return null
}

async function runPowerShellScript(scriptPath, scriptArgs) {
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, ...scriptArgs]
  const options = { timeout: 45_000, env: cleanChildEnv() }
  const first = await execFileAsync('pwsh', args, options)
  if (first.error?.code === 'ENOENT') {
    return execFileAsync('powershell.exe', args, options)
  }
  return first
}

export function mergeDesktopAccountsIntoStore(desktopAccounts = []) {
  const store = readStore()
  const nowMs = Date.now()
  const list = [...store.accounts]
  const imported = []

  for (const src of desktopAccounts) {
    if (!src?.accessToken) continue
    const uid = src.uid ? String(src.uid) : null
    const existingIdx =
      uid !== null ? list.findIndex((item) => item?.uid && String(item.uid) === uid) : -1
    if (existingIdx >= 0) {
      const existing = list[existingIdx]
      const tokenChanged = existing.token !== src.accessToken
      list[existingIdx] = {
        ...existing,
        name: src.name || existing.name || 'WorkBuddy',
        token: src.accessToken,
        refreshToken: src.refreshToken || existing.refreshToken || null,
        product: src.product || existing.product || 'personal',
        enterpriseId: src.enterpriseId ?? existing.enterpriseId ?? null,
        lastTest: tokenChanged ? null : existing.lastTest ?? null,
      }
      imported.push({ uid, name: list[existingIdx].name, route: list[existingIdx].route, updated: true })
    } else {
      const { route, claim, id } = routeFromToken(src.accessToken, uid)
      const entry = {
        id,
        route,
        credentialRef: claim,
        name: src.name || 'WorkBuddy',
        token: src.accessToken,
        refreshToken: src.refreshToken || null,
        uid,
        enterpriseId: src.enterpriseId ?? null,
        product: src.product || 'personal',
        baseURL: DEFAULT_BASE_URL,
        modelFilter: null,
        createdAt: nowMs,
        lastTest: null,
      }
      list.push(entry)
      imported.push({ uid, name: entry.name, route: entry.route, updated: false })
    }
  }

  store.accounts = list
  writeStore(store)
  return imported
}

function hasLocalOfficialAuthFiles(wbDir = workbuddyHome()) {
  try {
    if (fs.existsSync(path.join(wbDir, 'auth', 'workbuddy-desktop.info'))) return true
    return listSavedAuthSlots(wbDir).length > 0
  } catch {
    return false
  }
}

export async function runOfficialSilentImport(configExePath = '') {
  // Path 1: Offline AES-256-GCM decryption from auth/ & auth-slots/ (no running app required)
  const offline = await readAllOfficialDesktopAccounts({ workbuddyDir: workbuddyHome(), configExePath })
  if (offline.ok && offline.accounts.length > 0) {
    snapshotAccounts('before-official-import')
    const imported = mergeDesktopAccountsIntoStore(offline.accounts)
    return { ok: true, method: 'offline-decrypt', imported }
  }

  // Path 2: Windows memory-scan fallback if offline decrypt failed and official client is running
  if (isOfficialBridgeSupported()) {
    const scriptPath = resolveTokenScriptPath()
    if (scriptPath && (await isOfficialWorkbuddyRunning())) {
      snapshotAccounts('before-official-import')
      const res = await runPowerShellScript(scriptPath, ['-Import', '-NoVerify', '-CurrentOnly', '-Json'])
      const parsed = extractTrailingJson(res.stdout)
      if (!res.ok) {
        const detail = (res.stderr || res.stdout || res.error?.message || '').trim().slice(0, 260)
        return { ok: false, error: detail || `静默导入失败（退出码 ${res.code}）` }
      }
      const items = Array.isArray(parsed) ? parsed : parsed !== null && typeof parsed === 'object' ? [parsed] : []
      return { ok: true, method: 'memory-scan', imported: items }
    }
  }

  return {
    ok: false,
    error: offline.error || '未能读取本机官方客户端登录态，请先打开官方端登录或检查安装路径。',
  }
}

export function officialStatus(configExePath = '') {
  const supported = isOfficialBridgeSupported()
  const exePath = supported ? resolveOfficialExePath(configExePath) : null
  const scriptPath = supported ? resolveTokenScriptPath() : null
  return {
    supported,
    exeExists: exePath !== null,
    exePath,
    scriptExists: scriptPath !== null,
    canOfflineImport: hasLocalOfficialAuthFiles(),
    currentUid: readOfficialCurrentUid(),
    savedSlots: listSavedAuthSlots(),
  }
}
