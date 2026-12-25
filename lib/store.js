/**
 * 账号池持久化、固定账号配置、可读备份快照与审计日志。
 *
 * 与原有 ~/.dsh/workbuddy/ 目录完全兼容：
 *   - accounts.json          账号池主文件（0600）
 *   - account-manager.json   固定主号与 pinOnly 开关
 *   - settings.json          破甲开关等本地设置
 *   - checkin-log.jsonl      每日签到日志
 *   - accounts-audit.log     备份与变更审计日志
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const DEFAULT_BASE_URL = 'https://copilot.tencent.com/v2'

export function dshHome() {
  const fromEnv = process.env.DSH_HOME?.trim()
  return fromEnv !== undefined && fromEnv !== '' ? fromEnv : path.join(os.homedir(), '.dsh')
}

export function workbuddyDataDir() {
  return path.join(dshHome(), 'workbuddy')
}

export function accountsFile() {
  return path.join(workbuddyDataDir(), 'accounts.json')
}

export function pinFile() {
  return path.join(workbuddyDataDir(), 'account-manager.json')
}

export function settingsFile() {
  return path.join(workbuddyDataDir(), 'settings.json')
}

export function checkinLogFile() {
  return path.join(workbuddyDataDir(), 'checkin-log.jsonl')
}

export function accountsAuditLogFile() {
  return path.join(workbuddyDataDir(), 'accounts-audit.log')
}

export function usageHistoryFile() {
  return path.join(workbuddyDataDir(), 'usage-history.jsonl')
}

export function backupCheckCacheFile() {
  return path.join(workbuddyDataDir(), 'backup-check-cache.json')
}

export function catalogCacheFile() {
  return path.join(workbuddyDataDir(), 'catalog-cache.json')
}

export function tokenFingerprint(token) {
  if (typeof token !== 'string') return ''
  const trimmed = token.trim()
  if (trimmed === '') return ''
  return createHash('sha256').update(trimmed).digest('hex').slice(0, 16)
}

export function jwtExpiryMs(token) {
  if (typeof token !== 'string') return null
  const parts = token.trim().split('.')
  if (parts.length !== 3) return null
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
    const exp = Number(payload?.exp)
    return Number.isFinite(exp) && exp > 0 ? exp * 1000 : null
  } catch {
    return null
  }
}

const BACKUP_CHECK_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
const BACKUP_CHECK_MAX_ENTRIES = 200

export function readBackupCheckCache() {
  try {
    const parsed = JSON.parse(fs.readFileSync(backupCheckCacheFile(), 'utf8'))
    const tokens = {}
    if (parsed?.tokens && typeof parsed.tokens === 'object') {
      for (const [fp, entry] of Object.entries(parsed.tokens)) {
        if (!entry || typeof entry !== 'object') continue
        if (entry.status !== 'alive' && entry.status !== 'dead') continue
        tokens[fp] = {
          status: entry.status,
          httpStatus: Number(entry.httpStatus) || (entry.status === 'alive' ? 200 : 401),
          checkedAt: Number(entry.checkedAt) || 0,
        }
      }
    }
    return {
      version: 1,
      updatedAt: Number(parsed?.updatedAt) || 0,
      tokens,
    }
  } catch {
    return { version: 1, updatedAt: 0, tokens: {} }
  }
}

export function writeBackupCheckCache(cache, nowMs = Date.now()) {
  const cutoff = nowMs - BACKUP_CHECK_MAX_AGE_MS
  const entries = Object.entries(cache?.tokens && typeof cache.tokens === 'object' ? cache.tokens : {})
    .filter(([, entry]) => {
      if (!entry || typeof entry !== 'object') return false
      if (entry.status !== 'alive' && entry.status !== 'dead') return false
      const checkedAt = Number(entry.checkedAt) || 0
      return checkedAt === 0 || checkedAt >= cutoff
    })
    .map(([fp, entry]) => [
      fp,
      {
        status: entry.status,
        httpStatus: Number(entry.httpStatus) || (entry.status === 'alive' ? 200 : 401),
        checkedAt: Number(entry.checkedAt) || 0,
      },
    ])
    .sort((a, b) => b[1].checkedAt - a[1].checkedAt)
    .slice(0, BACKUP_CHECK_MAX_ENTRIES)

  const payload = {
    version: 1,
    updatedAt: nowMs,
    tokens: Object.fromEntries(entries),
  }
  atomicWriteJson(backupCheckCacheFile(), payload)
  return payload
}

export function isValidSnapshotName(name) {
  return (
    typeof name === 'string' &&
    path.basename(name) === name &&
    /^accounts\.json\.bak-[A-Za-z0-9._-]+$/.test(name)
  )
}

export function readSnapshotAccounts(fullPath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.accounts)) {
      return { valid: false, accounts: [] }
    }
    return {
      valid: true,
      accounts: parsed.accounts.filter((item) => item && typeof item === 'object'),
    }
  } catch {
    return { valid: false, accounts: [] }
  }
}

function isAuthRejected(result) {
  return result !== null && result !== undefined && result.ok === false && (result.status === 401 || result.status === 403)
}

export function buildCurrentTokenStateMap(currentAccounts = [], balanceLookup = null) {
  const map = new Map()
  for (const acc of Array.isArray(currentAccounts) ? currentAccounts : []) {
    if (!acc || typeof acc !== 'object') continue
    const fp = tokenFingerprint(acc.token)
    if (!fp) continue
    const bal = (typeof balanceLookup === 'function' ? balanceLookup(acc.route) : null) ?? acc.lastBalance ?? null
    const test = acc.lastTest ?? null
    if (isAuthRejected(bal) || isAuthRejected(test)) {
      map.set(fp, {
        status: 'dead',
        httpStatus: Number(bal?.status || test?.status) || 401,
        checkedAt: Number(bal?.fetchedAt || test?.at) || 0,
      })
    } else if (bal?.ok === true || test?.ok === true) {
      map.set(fp, {
        status: 'alive',
        httpStatus: Number(bal?.status || test?.status) || 200,
        checkedAt: Number(bal?.fetchedAt || test?.at) || 0,
      })
    }
  }
  return map
}

export function classifySnapshot(
  fullPath,
  { currentAccounts = [], currentTokenStates = null, checkCache = null, nowMs = Date.now() } = {},
) {
  const { valid, accounts } = readSnapshotAccounts(fullPath)
  if (!valid) {
    return { status: 'dead', reason: 'corrupt', total: 0, alive: 0, dead: 0, unknown: 0, sameAsCurrent: false }
  }
  if (accounts.length === 0) {
    return { status: 'dead', reason: 'empty', total: 0, alive: 0, dead: 0, unknown: 0, sameAsCurrent: false }
  }

  const tokenStates = currentTokenStates ?? buildCurrentTokenStateMap(currentAccounts)
  const cacheTokens = checkCache?.tokens && typeof checkCache.tokens === 'object' ? checkCache.tokens : {}
  const currentSet = [...new Set((Array.isArray(currentAccounts) ? currentAccounts : []).map((a) => tokenFingerprint(a?.token)).filter(Boolean))].sort()
  const snapFps = []

  let alive = 0
  let dead = 0
  let unknown = 0

  for (const acc of accounts) {
    const fp = tokenFingerprint(acc?.token)
    if (fp) snapFps.push(fp)

    let state = 'unknown'
    if (!fp) {
      state = 'dead'
    } else {
      const exp = jwtExpiryMs(acc.token)
      if (exp !== null && exp <= nowMs) {
        state = 'dead'
      } else {
        const curState = tokenStates.get(fp)?.status
        if (curState === 'alive' || curState === 'dead') {
          state = curState
        } else if (cacheTokens[fp]?.status === 'dead') {
          state = 'dead'
        } else if (cacheTokens[fp]?.status === 'alive') {
          state = 'alive'
        } else if (isAuthRejected(acc?.lastBalance) || isAuthRejected(acc?.lastTest)) {
          state = 'dead'
        }
      }
    }

    if (state === 'alive') alive += 1
    else if (state === 'dead') dead += 1
    else unknown += 1
  }

  const total = accounts.length
  const status = dead === total ? 'dead' : alive === total ? 'alive' : alive > 0 ? 'partial' : 'unknown'
  const snapSet = [...new Set(snapFps)].sort()
  const sameAsCurrent =
    currentSet.length > 0 &&
    snapSet.length === currentSet.length &&
    snapSet.every((fp, index) => fp === currentSet[index])

  return { status, reason: null, total, alive, dead, unknown, sameAsCurrent }
}

export function emptyStore() {
  return { version: 1, updatedAt: 0, accounts: [] }
}

export function atomicWriteJson(file, payload) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const text = JSON.stringify(payload, null, 2)
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 })
  try {
    fs.renameSync(tmp, file)
  } catch {
    try {
      fs.rmSync(tmp, { force: true })
    } catch {
      // ignore temp cleanup failure
    }
    fs.writeFileSync(file, text, { encoding: 'utf8', mode: 0o600 })
  }
}

export function readStore() {
  try {
    const raw = fs.readFileSync(accountsFile(), 'utf8')
    const parsed = JSON.parse(raw)
    if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.accounts)) return emptyStore()
    return {
      version: Number(parsed.version) || 1,
      updatedAt: Number(parsed.updatedAt) || 0,
      accounts: parsed.accounts.filter((item) => item && typeof item === 'object'),
    }
  } catch {
    return emptyStore()
  }
}

export function writeStore(store) {
  atomicWriteJson(accountsFile(), { ...store, version: 1, updatedAt: Date.now() })
}

export function readAccounts() {
  return readStore().accounts.filter((account) => typeof account.route === 'string' && account.route !== '')
}

export function readPinState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(pinFile(), 'utf8'))
    return {
      pinnedRoute: typeof parsed?.pinnedRoute === 'string' && parsed.pinnedRoute !== '' ? parsed.pinnedRoute : null,
      pinOnly: parsed?.pinOnly === true,
    }
  } catch {
    return { pinnedRoute: null, pinOnly: false }
  }
}

export function writePinState(route, pinOnly) {
  atomicWriteJson(pinFile(), {
    version: 1,
    pinnedRoute: route,
    pinOnly: pinOnly === true,
    updatedAt: Date.now(),
  })
}

// ---------------------------------------------------------------- 账号解析与归一化

function firstString(...candidates) {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim() !== '') return candidate.trim()
  }
  return undefined
}

function looksEncrypted(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    (value.wbEncrypted !== undefined || value.$wbEncrypted !== undefined || typeof value.envelope === 'string')
  )
}

export function extractJsonBlocks(text) {
  const blocks = []
  let depth = 0
  let start = -1
  let inString = false
  let escaped = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') {
      inString = true
      continue
    }
    if (char === '{' || char === '[') {
      if (depth === 0) start = index
      depth += 1
      continue
    }
    if (char === '}' || char === ']') {
      if (depth === 0) continue
      depth -= 1
      if (depth === 0 && start >= 0) {
        blocks.push(text.slice(start, index + 1))
        start = -1
      }
    }
  }
  return blocks
}

export function collectAccountObjects(text) {
  const candidates = []
  const visit = (value) => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item)
      return
    }
    if (value === null || typeof value !== 'object') return
    for (const key of ['accounts', 'allAccounts', 'items', 'list', 'data']) {
      const nested = value[key]
      if (Array.isArray(nested) && nested.length > 0 && nested.every((item) => item !== null && typeof item === 'object')) {
        for (const item of nested) visit(item)
        return
      }
    }
    candidates.push(value)
  }
  for (const block of extractJsonBlocks(text)) {
    try {
      visit(JSON.parse(block))
    } catch {
      // ignore invalid JSON fragment
    }
  }
  return candidates
}

export function routeFromToken(token, uid) {
  const digest = createHash('sha256').update(`${token}|${uid ?? ''}`).digest('hex').slice(0, 8)
  return { route: `wb-${digest}`, claim: `WORKBUDDY_WB_${digest.toUpperCase()}_API_KEY`, id: digest }
}

export function normalizeAccount(source, index = 0) {
  if (source === null || typeof source !== 'object') return { ok: false, reason: '不是一个 JSON 对象' }
  const auth = source.auth !== null && typeof source.auth === 'object' ? source.auth : {}
  const accountInfo = source.account !== null && typeof source.account === 'object' ? source.account : {}

  const rawToken =
    source.accessToken ??
    source.access_token ??
    source.token ??
    source.apiKey ??
    source.api_key ??
    source.key ??
    auth.accessToken ??
    auth.access_token ??
    auth.token
  if (looksEncrypted(rawToken)) {
    return {
      ok: false,
      reason: '这个文件里的 token 是加密的（$wbEncrypted），请使用「从官方端导入」或粘贴明文 accessToken / API Key',
    }
  }
  const token = firstString(rawToken, typeof rawToken === 'string' ? rawToken : undefined)
  if (token === undefined) return { ok: false, reason: '没有找到 accessToken / token / apiKey 字段' }
  if (token.length < 16) return { ok: false, reason: 'token 太短，看起来不像有效凭据' }

  const rawRefresh = source.refreshToken ?? source.refresh_token ?? auth.refreshToken ?? auth.refresh_token
  const refreshToken = typeof rawRefresh === 'string' && rawRefresh.trim().length >= 16 ? rawRefresh.trim() : null

  const uid = firstString(source.uid, source.userId, source.user_id, source.userUid, accountInfo.uid, accountInfo.userId)
  const enterpriseId = firstString(source.enterpriseId, source.tenantId, accountInfo.enterpriseId)
  const declaredProduct = firstString(source.product, source.accountType, source.type, accountInfo.type)
  const isApiKey = token.startsWith('ck_')
  const product = declaredProduct ?? (isApiKey ? 'SaaS' : 'personal')
  const label = firstString(
    source.name,
    source.nickname,
    source.displayName,
    source.remark,
    typeof accountInfo.nickname === 'string' ? accountInfo.nickname : undefined,
    accountInfo.email,
    source.email,
  )
  const name = label ?? `WorkBuddy ${index + 1}`
  const baseURL = firstString(source.baseURL, source.baseUrl, source.endpoint, source.apiBase) ?? DEFAULT_BASE_URL
  const modelFilter = Array.isArray(source.models)
    ? source.models.map((item) => (typeof item === 'string' ? item : item?.id)).filter((id) => typeof id === 'string' && id !== '')
    : undefined

  const { route, claim, id } = routeFromToken(token, uid)
  return {
    ok: true,
    account: {
      id,
      route,
      credentialRef: claim,
      name,
      token,
      refreshToken,
      uid: uid ?? null,
      enterpriseId: enterpriseId ?? null,
      product,
      baseURL,
      modelFilter: modelFilter ?? null,
      createdAt: Date.now(),
      lastTest: null,
    },
  }
}

export function maskToken(token) {
  if (typeof token !== 'string') return ''
  if (token.length <= 12) return `${token.slice(0, 3)}***`
  return `${token.slice(0, 6)}…${token.slice(-4)}`
}

// ---------------------------------------------------------------- 可读备份快照与审计日志

export function snapshotAccounts(reason = 'manual') {
  try {
    const file = accountsFile()
    if (!fs.existsSync(file)) return null
    let parsed = null
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
      return null
    }
    const count = Array.isArray(parsed?.accounts) ? parsed.accounts.length : 0
    const stamp = Date.now()
    const target = `${file}.bak-auto-${stamp}`
    fs.copyFileSync(file, target)
    try {
      const ts = new Date(stamp)
      fs.utimesSync(target, ts, ts)
    } catch {
      // ignore mtime update failure
    }
    try {
      fs.appendFileSync(
        accountsAuditLogFile(),
        `${JSON.stringify({ at: stamp, reason, accounts: count, names: (parsed?.accounts ?? []).map((a) => a?.name) })}\n`,
        'utf8',
      )
    } catch {
      // ignore audit write failure
    }
    return target
  } catch {
    return null
  }
}

function formatShortTime(ms) {
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function readAuditReasonMap() {
  const byStamp = new Map()
  try {
    const file = accountsAuditLogFile()
    if (!fs.existsSync(file)) return byStamp
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue
      try {
        const row = JSON.parse(line)
        if (typeof row?.at === 'number' && typeof row?.reason === 'string') {
          byStamp.set(String(row.at), row.reason)
        }
      } catch {
        // ignore broken line
      }
    }
  } catch {
    // ignore read error
  }
  return byStamp
}

function describeSnapshotReason(name, auditReasons) {
  const autoMatch = /^accounts\.json\.bak-auto-(\d+)$/.exec(name)
  if (autoMatch) {
    const reason = auditReasons.get(autoMatch[1])
    if (reason === 'before-official-import') return '官方端导入前'
    if (reason === 'before-restore') return '恢复备份前'
    if (reason === 'before-import') return '手动导入前'
    if (reason === 'before-remove') return '删除账号前'
    if (reason === 'before-login') return '网页登录前'
    if (reason === 'manual') return '手动备份'
    return '自动备份'
  }
  if (/^accounts\.json\.bak-login-/.test(name)) return '网页登录前'
  if (/^accounts\.json\.bak-before-silent-import-/.test(name)) return '静默导入前'
  if (/^accounts\.json\.bak-silent-latest$/.test(name)) return '脚本静默导入前'
  if (/^accounts\.json\.bak-before-token-refresh-/.test(name)) return '刷新令牌前'
  return '历史备份'
}

function summarizeSnapshotFile(fullPath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'))
    const list = Array.isArray(parsed?.accounts) ? parsed.accounts : []
    const names = list
      .map((item) => (typeof item?.name === 'string' && item.name.trim() !== '' ? item.name.trim() : item?.route || ''))
      .filter(Boolean)
    return { count: list.length, names }
  } catch {
    return { count: null, names: [] }
  }
}

function snapshotTimestamp(name, stat) {
  const m = /^accounts\.json\.bak-(?:auto|login)-(\d+)$/.exec(name)
  if (m) {
    const num = Number(m[1])
    if (Number.isFinite(num) && num > 1_000_000_000_000) return num
  }
  return stat.mtimeMs
}

export function recentSnapshots(limit = 8, options = {}) {
  try {
    const dir = path.dirname(accountsFile())
    if (!fs.existsSync(dir)) return []
    const auditReasons = readAuditReasonMap()
    const currentAccounts = Array.isArray(options?.currentAccounts) ? options.currentAccounts : []
    const currentTokenStates = options?.currentTokenStates ?? (currentAccounts.length > 0 ? buildCurrentTokenStateMap(currentAccounts) : null)
    const checkCache = options?.checkCache ?? null
    const nowMs = typeof options?.nowMs === 'number' ? options.nowMs : Date.now()
    const items = fs
      .readdirSync(dir)
      .filter((name) => name.startsWith('accounts.json.bak-'))
      .map((name) => {
        const full = path.join(dir, name)
        const stat = fs.statSync(full)
        const at = snapshotTimestamp(name, stat)
        const reasonLabel = describeSnapshotReason(name, auditReasons)
        const timeLabel = formatShortTime(at)
        const summary = summarizeSnapshotFile(full)
        const health = classifySnapshot(full, { currentAccounts, currentTokenStates, checkCache, nowMs })
        const who =
          summary.count === null
            ? '内容未知'
            : summary.count === 0
              ? '空池（0 个号）'
              : `${summary.count} 个号（${summary.names.slice(0, 3).join('、')}${summary.names.length > 3 ? '…' : ''}）`
        return {
          name,
          path: full,
          at,
          size: stat.size,
          timeLabel,
          reasonLabel,
          count: summary.count,
          names: summary.names,
          label: `${timeLabel} · ${reasonLabel} · ${who}`,
          status: health.status,
          aliveCount: health.alive,
          deadCount: health.dead,
          unknownCount: health.unknown,
          sameAsCurrent: health.sameAsCurrent,
        }
      })
      .sort((a, b) => b.at - a.at)
    return limit > 0 && Number.isFinite(limit) ? items.slice(0, limit) : items
  } catch {
    return []
  }
}

export function deleteSnapshot(name) {
  if (!isValidSnapshotName(name)) {
    return { ok: false, status: 400, error: '无效的备份文件名' }
  }
  const target = path.join(path.dirname(accountsFile()), name)
  if (!fs.existsSync(target)) {
    return { ok: false, status: 404, error: '备份文件不存在' }
  }
  try {
    fs.rmSync(target, { force: true })
    return { ok: true, removed: 1, name }
  } catch (error) {
    return { ok: false, status: 500, error: String(error?.message ?? error) }
  }
}

export function deleteDeadSnapshots(options = {}) {
  const all = recentSnapshots(Infinity, options)
  const removedNames = []
  for (const snap of all) {
    if (snap.status !== 'dead') continue
    try {
      fs.rmSync(snap.path, { force: true })
      removedNames.push(snap.name)
    } catch {
      // continue on individual failure
    }
  }
  return { removed: removedNames.length, removedNames, remaining: all.length - removedNames.length }
}

export function pruneOldSnapshots(keep = 5) {
  const dir = path.dirname(accountsFile())
  if (!fs.existsSync(dir)) return { removed: 0, kept: 0 }
  const all = fs
    .readdirSync(dir)
    .filter((name) => name.startsWith('accounts.json.bak-'))
    .map((name) => {
      const full = path.join(dir, name)
      const stat = fs.statSync(full)
      return { name, full, at: snapshotTimestamp(name, stat) }
    })
    .sort((a, b) => b.at - a.at)
  let removed = 0
  for (const item of all.slice(keep)) {
    try {
      fs.rmSync(item.full, { force: true })
      removed += 1
    } catch {
      // continue on individual failure
    }
  }
  return { removed, kept: Math.min(all.length, keep) }
}

export function readAuditTail(limit = 6) {
  try {
    const raw = fs.readFileSync(accountsAuditLogFile(), 'utf8').trim().split(/\r?\n/)
    return raw
      .filter(Boolean)
      .slice(-limit)
      .map((line) => {
        try {
          return JSON.parse(line)
        } catch {
          return null
        }
      })
      .filter(Boolean)
  } catch {
    return []
  }
}
