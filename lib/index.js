/**
 * dsh-workbuddy-pro —— Host 入口。
 *
 * 将「账号池接入 + 11128 守卫 + dsh-purge 破甲融合 + 原生固定主号/故障兜底 +
 * 每日签到去重 + 浏览器登录 + 可读备份与清理 + Windows 官方端无吊销切槽与静默导入」
 * 整合为单一插件，统一对外提供 /workbuddy/* 同源 HTTP 接口。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { readDesktopAuthFile } from './at-rest.js'
import { fetchLiveCatalog, loadCatalog, selectModels, setLiveCatalog } from './catalog.js'
import { appendCheckinLog, checkinAccount, readTodayCheckinCache } from './checkin.js'
import { installFetchGuard } from './guard.js'
import { createLoginManager } from './login.js'
import {
  launchOfficialWorkbuddy,
  officialStatus,
  runOfficialSilentImport,
  safeSlotKey,
  stopOfficialWorkbuddy,
  switchOfficialAuthSlot,
} from './official.js'
import { startPool } from './pool.js'
import { estimateTokens, injectPurge, injectUserTail, readPurgeText } from './purge.js'
import { refreshAccountToken } from './refresh.js'
import { createUsageTracker, parseCreditsRate } from './usage.js'
import {
  DEFAULT_BASE_URL,
  accountsFile,
  buildCurrentTokenStateMap,
  collectAccountObjects,
  deleteDeadSnapshots,
  deleteSnapshot,
  emptyStore,
  jwtExpiryMs,
  maskToken,
  normalizeAccount,
  pruneOldSnapshots,
  readAccounts,
  readAuditTail,
  readBackupCheckCache,
  readPinState,
  readSnapshotAccounts,
  readStore,
  recentSnapshots,
  settingsFile,
  snapshotAccounts,
  tokenFingerprint,
  writeBackupCheckCache,
  writePinState,
  writeStore,
} from './store.js'

export const name = 'dsh-workbuddy-pro'
export const inject = ['webServer']

const DEFAULT_NAMESPACE = 'llm-pi-ai'
const POOL_ROUTE = 'workbuddy'
const POOL_KEY_REF = 'WORKBUDDY_POOL_KEY'
const DEFAULT_POOL_PORT = 18765
const MAX_BODY_BYTES = 4 * 1024 * 1024
const AUTO_BALANCE_TTL_MS = 60_000
const AUTO_BALANCE_ACTIVITY_FLOOR_MS = 5_000
const BALANCE_STAGGER_MS = 350
const BACKUP_CHECK_TTL_MS = 300_000
const MAX_BACKUP_PROBES = 15

/** 模块作用域池与本次运行用量单例：跨插件 reload 复用，保持「本次开启 DSH」统计连续。 */
let sharedPool = null
let sharedUsage = null
let exitHookRegistered = false

// ---------------------------------------------------------------- 余额与连通性

const balanceCache = new Map()

function accountOrigin(account) {
  try {
    return new URL(account.baseURL).origin
  } catch {
    return 'https://www.workbuddy.cn'
  }
}

function toCount(value) {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : 0
}

function balanceHeaders(account) {
  const headers = {
    authorization: `Bearer ${account.token}`,
    'content-type': 'application/json',
    accept: 'application/json',
    'accept-language': 'zh',
    'x-ide-type': 'WorkBuddy',
    'x-ide-name': 'WorkBuddy',
    'x-private-data': 'true',
    'user-agent': 'WorkBuddy/5.13.2 WorkBuddy/5.13.2',
  }
  if (account.uid) headers['x-user-id'] = String(account.uid)
  if (account.product) headers['x-product'] = String(account.product)
  return headers
}

function cachedBalance(route) {
  return balanceCache.get(route)?.data ?? null
}

function upstreamHint(status, snippet) {
  if (status === 401 || status === 403) return '鉴权失败：accessToken 已失效或被服务端吊销，请重新从官方端静默导入或重新登录'
  if (status === 429) return '触发限流：该账号请求过密，稍后再试或切换账号'
  if (status === 404) return '端点不存在：确认 baseURL 是 https://copilot.tencent.com/v2'
  return `上游返回 HTTP ${status}：${snippet || '（无内容）'}`
}

async function fetchBalance(account) {
  const origin = accountOrigin(account)
  const fetchedAt = Date.now()
  const headers = balanceHeaders(account)
  try {
    if (account.enterpriseId) {
      headers['x-enterprise-id'] = String(account.enterpriseId)
      headers['x-tenant-id'] = String(account.enterpriseId)
      const response = await fetch(`${origin}/billing/meter/get-enterprise-user-usage`, {
        method: 'POST',
        headers,
        body: '{}',
        signal: AbortSignal.timeout(15000),
      })
      const text = await response.text()
      let parsed = null
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = null
      }
      const row = parsed?.data?.data ?? parsed?.data ?? parsed
      const limit = toCount(row?.limitNum)
      if (response.ok && row !== undefined && row !== null && limit > 0) {
        const used = toCount(row?.credit)
        return {
          ok: true,
          status: response.status,
          fetchedAt,
          source: 'enterprise',
          plan: '企业版',
          paid: true,
          total: limit,
          remain: Math.max(0, limit - used),
          used,
          groups: [],
          resetAt: row?.cycleResetTime ? Date.parse(row.cycleResetTime) || null : null,
        }
      }
      return { ok: false, status: response.status, fetchedAt, source: 'enterprise', message: upstreamHint(response.status, text.slice(0, 200)) }
    }

    const response = await fetch(`${origin}/billing/meter/get-user-resource-summary`, {
      method: 'POST',
      headers,
      body: '{}',
      signal: AbortSignal.timeout(15000),
    })
    const text = await response.text()
    let parsed = null
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = null
    }
    const data = parsed?.data
    if (!response.ok || parsed === null || parsed.code !== 0 || data === undefined || data === null) {
      return { ok: false, status: response.status, fetchedAt, source: 'personal', message: upstreamHint(response.status, text.slice(0, 200)) }
    }
    const groups = (Array.isArray(data.CreditGroups) ? data.CreditGroups : [])
      .map((group) => ({
        kind: String(group?.Kind ?? ''),
        name: String(group?.Name ?? group?.Kind ?? ''),
        total: toCount(group?.CycleTotalCapacity),
        remain: toCount(group?.CycleRemainCapacity),
        used: toCount(group?.CycleUsedCapacity),
      }))
      .filter((group) => group.total > 0 || group.remain > 0 || group.used > 0)
    const packages = Array.isArray(data.Packages) ? data.Packages : []
    const total = toCount(data.TotalCredits) || packages.reduce((sum, row) => sum + toCount(row?.CycleTotalCapacity), 0)
    const groupRemain = groups.reduce((sum, group) => sum + group.remain, 0)
    const remain =
      groups.length > 0
        ? total > 0
          ? Math.min(total, groupRemain)
          : groupRemain
        : packages.reduce((sum, row) => sum + toCount(row?.CycleRemainCapacity), 0)
    return {
      ok: true,
      status: response.status,
      fetchedAt,
      source: 'personal',
      plan: String(data.SubscriptionPackageName ?? ''),
      paid: data.IsPaidUser === true,
      total,
      remain,
      used: Math.max(0, total - remain),
      groups,
    }
  } catch (error) {
    return { ok: false, status: 0, fetchedAt, source: 'personal', message: `查询余额失败：${error?.message ?? error}` }
  }
}

function joinUrl(baseURL, suffix) {
  const trimmed = String(baseURL || DEFAULT_BASE_URL).replace(/\/+$/, '')
  return trimmed.endsWith('/chat/completions') ? trimmed : `${trimmed}${suffix}`
}

async function testAccount(account, catalog) {
  const models = selectModels(catalog.models, account.modelFilter)
  const modelId = models[0]?.id ?? 'glm-5.3-flash'
  const headers = {
    authorization: `Bearer ${account.token}`,
    'content-type': 'application/json',
    accept: 'text/event-stream',
    'x-request-id': `dsh-wb-${Date.now().toString(16)}`,
  }
  if (account.uid) headers['x-user-id'] = String(account.uid)
  if (account.product) headers['x-product'] = String(account.product)
  if (account.enterpriseId) headers['x-enterprise-id'] = String(account.enterpriseId)
  const started = Date.now()
  try {
    const response = await fetch(joinUrl(account.baseURL, '/chat/completions'), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: modelId,
        stream: true,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'ping' }],
      }),
      signal: AbortSignal.timeout(25000),
    })
    const text = await response.text().catch(() => '')
    const ms = Date.now() - started
    const snippet = text.replace(/\s+/g, ' ').slice(0, 400)
    return {
      ok: response.ok,
      status: response.status,
      ms,
      model: modelId,
      snippet,
      message: response.ok ? `连接正常（${modelId}，${ms}ms）` : upstreamHint(response.status, snippet),
    }
  } catch (error) {
    return { ok: false, status: 0, ms: Date.now() - started, model: modelId, snippet: '', message: `连接失败：${error?.message ?? error}` }
  }
}

// ---------------------------------------------------------------- HTTP 工具

function json(response, status, body) {
  const payload = JSON.stringify(body)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  })
  response.end(payload)
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    request.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('请求体过大'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}

function sameOrigin(request) {
  const site = request.headers['sec-fetch-site']
  if (typeof site === 'string' && site === 'cross-site') return false
  const origin = request.headers.origin
  const host = request.headers.host
  if (typeof origin === 'string' && origin !== '' && typeof host === 'string' && host !== '') {
    try {
      return new URL(origin).host === host
    } catch {
      return false
    }
  }
  return true
}

// ---------------------------------------------------------------- 插件主入口

export function apply(ctx, config = {}) {
  const logger = ctx.logger ?? console
  const namespace =
    typeof config.settingsNamespace === 'string' && config.settingsNamespace !== '' ? config.settingsNamespace : DEFAULT_NAMESPACE
  const poolPort = Number(config.poolPort) || DEFAULT_POOL_PORT
  const configExePath = typeof config.workbuddyExePath === 'string' ? config.workbuddyExePath : ''

  // 固定主号状态
  const initialPin = readPinState()
  let pinnedRoute = initialPin.pinnedRoute
  let pinOnly = initialPin.pinOnly === true

  // 破甲层与备份设置（持久化在 ~/.dsh/workbuddy/settings.json）
  const jailbreak = {
    enabled: config.jailbreak !== false,
    mode: typeof config.jailbreakMode === 'string' ? config.jailbreakMode : 'auto',
    userTail: config.jailbreakUserTail !== false,
    lastAdded: 0,
    lastAt: 0,
  }
  const backupSettings = {
    autoDeleteDead: false,
  }
  try {
    const stored = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'))
    if (typeof stored?.jailbreak === 'boolean') jailbreak.enabled = stored.jailbreak
    if (typeof stored?.jailbreakMode === 'string') jailbreak.mode = stored.jailbreakMode
    if (typeof stored?.jailbreakUserTail === 'boolean') jailbreak.userTail = stored.jailbreakUserTail
    if (typeof stored?.autoDeleteDeadBackups === 'boolean') backupSettings.autoDeleteDead = stored.autoDeleteDeadBackups
  } catch {
    // use defaults
  }
  function persistSettings() {
    try {
      const file = settingsFile()
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(
        file,
        JSON.stringify(
          {
            jailbreak: jailbreak.enabled,
            jailbreakMode: jailbreak.mode,
            jailbreakUserTail: jailbreak.userTail,
            autoDeleteDeadBackups: backupSettings.autoDeleteDead,
          },
          null,
          2,
        ),
        { encoding: 'utf8', mode: 0o600 },
      )
    } catch (error) {
      logger.warn?.(`workbuddy: 保存设置失败（${error?.message ?? error}）`)
    }
  }

  // 进程内唯一一层 fetch 守卫：只改写发往 WorkBuddy 网关的 chat/completions 请求
  const guard = installFetchGuard(logger, {
    injectSystem: (system) => injectPurge(system, { enabled: jailbreak.enabled, mode: jailbreak.mode, purgeText: readPurgeText() }).system,
    onInjected: (addedChars) => {
      jailbreak.lastAdded = addedChars
      jailbreak.lastAt = Date.now()
    },
    injectUserTail: (text) => injectUserTail(text, jailbreak.enabled && jailbreak.userTail !== false),
    onInjectError: (error) => logger.warn?.(`workbuddy: 破甲注入跳过（${error?.message ?? error}）`),
  })
  ctx.effect(() => () => guard.dispose(), 'workbuddy: fetch guard')

  const services = { settings: undefined, credentials: undefined }
  let applying = null
  const baselineInFlight = new Set()
  let balanceSyncInFlight = null
  const syncMeta = { lastAutoAt: 0, lastManualAt: 0, lastSyncedAt: 0, ttlMs: AUTO_BALANCE_TTL_MS }
  const backupCheckMeta = { lastCheckedAt: 0, inFlight: null }
  const refreshInFlight = new Map()
  const refreshFailedAt = new Map()
  const REFRESH_FAIL_COOLDOWN_MS = 60_000
  let liveCatalogInFlight = null
  let liveCatalogLastAt = 0
  const LIVE_CATALOG_REFRESH_INTERVAL_MS = 30 * 60 * 1000

  if (sharedUsage === null) {
    sharedUsage = createUsageTracker({ getCatalog: () => loadCatalog(), logger })
  }
  if (!exitHookRegistered) {
    exitHookRegistered = true
    process.once('beforeExit', () => {
      try {
        sharedUsage?.flushNow?.()
      } catch {
        // ignore flush errors on exit
      }
    })
  }
  ctx.effect(() => () => sharedUsage?.flushNow?.(), 'workbuddy: flush usage')

  function ensureBaselineBeforeChat(member) {
    if (!member?.route || sharedUsage.hasBaseline(member.route) || baselineInFlight.has(member.route)) return
    const account = readStore().accounts.find((item) => item.route === member.route)
    if (!account || !account.token) return
    if (account.lastBalance?.ok === true) {
      sharedUsage.recordBalance(account, account.lastBalance, 'cached')
    }
    baselineInFlight.add(member.route)
    fetchBalance(account)
      .then((balance) => {
        if (balance?.ok === true) {
          balanceCache.set(account.route, { at: Date.now(), data: balance })
          sharedUsage.recordBalance(account, balance, 'live')
          const latestStore = readStore()
          const target = latestStore.accounts.find((item) => item.route === account.route)
          if (target) {
            target.lastBalance = balance
            writeStore(latestStore)
          }
        }
      })
      .catch(() => {
        // non-blocking baseline probe; ignore errors
      })
      .finally(() => {
        baselineInFlight.delete(member.route)
      })
  }

  function handlePoolUsage(event) {
    sharedUsage.recordCall(event)
  }

  function isFreeModelId(modelId) {
    if (!modelId) return false
    const found = currentCatalog().models.find((m) => m.id === modelId)
    return found ? parseCreditsRate(found.credits) === 0 : false
  }

  async function tryRefreshAccount(member, { force = false } = {}) {
    const route = member?.route
    if (!route) return null
    if (!force && Date.now() - (refreshFailedAt.get(route) ?? 0) < REFRESH_FAIL_COOLDOWN_MS) {
      return null
    }
    if (refreshInFlight.has(route)) return refreshInFlight.get(route)
    const p = (async () => {
      const store = readStore()
      const account = store.accounts.find((item) => item.route === route)
      if (!account || typeof account.refreshToken !== 'string' || account.refreshToken.trim() === '') {
        return null
      }
      const res = await refreshAccountToken(account)
      if (!res.ok) {
        refreshFailedAt.set(route, Date.now())
        logger.warn?.(`workbuddy: 自动续期失败（${account.name || route}）：${res.message}`)
        return null
      }
      refreshFailedAt.delete(route)
      account.token = res.accessToken
      account.refreshToken = res.refreshToken
      account.lastTest = null
      writeStore(store)
      balanceCache.delete(route)
      sharedPool?.clearCooldown?.(route)
      sharedPool?.refresh?.()
      logger.info?.(`workbuddy: 已自动续期令牌（${account.name || route}）`)
      return { token: res.accessToken }
    })().finally(() => {
      refreshInFlight.delete(route)
    })
    refreshInFlight.set(route, p)
    return p
  }

  function maybeRefreshLiveCatalog(accounts = null) {
    if (liveCatalogInFlight !== null) return
    if (Date.now() - liveCatalogLastAt < LIVE_CATALOG_REFRESH_INTERVAL_MS) return
    const list = Array.isArray(accounts) ? accounts : readStore().accounts
    const candidate = list.find(
      (acc) =>
        acc &&
        typeof acc.token === 'string' &&
        acc.token !== '' &&
        !(acc.lastBalance?.ok === false && (acc.lastBalance.status === 401 || acc.lastBalance.status === 403)),
    )
    if (!candidate) return
    liveCatalogLastAt = Date.now()
    liveCatalogInFlight = fetchLiveCatalog(candidate)
      .then((res) => {
        if (res.ok && Array.isArray(res.models) && res.models.length > 0) {
          setLiveCatalog(res.models)
          applyPool(currentCatalog()).catch(() => {})
        }
      })
      .catch(() => {})
      .finally(() => {
        liveCatalogInFlight = null
      })
  }

  async function syncBalances({ auto = false, route = null, id = null } = {}) {
    if (balanceSyncInFlight !== null && auto === true) {
      await balanceSyncInFlight
      return { ok: true, skipped: true, deduped: true, refreshed: 0, results: [] }
    }
    const run = async () => {
      const store = readStore()
      const requested =
        route === null && id === null
          ? store.accounts
          : store.accounts.filter((item) => (route !== null && item.route === route) || (id !== null && item.id === id))
      if (requested.length === 0) {
        return { ok: false, notFound: true, skipped: false, refreshed: 0, results: [] }
      }

      const nowMs = Date.now()
      const targets = auto
        ? requested.filter((account) => {
            if (typeof account.token !== 'string' || account.token === '') return false
            if (sharedPool?.healthOf?.(account.route)?.cooling === true) return false
            const prev = balanceCache.get(account.route)?.data ?? account.lastBalance
            if (prev?.ok === false && (prev.status === 401 || prev.status === 403)) return false
            const lastAt = Math.max(balanceCache.get(account.route)?.at ?? 0, Number(account.lastBalance?.fetchedAt) || 0)
            const lastAct = sharedUsage.lastActivityAt(account.route)
            if (lastAt === 0) return true
            if (!sharedUsage.hasBaseline(account.route)) return true
            if (lastAct > lastAt && nowMs - lastAt >= AUTO_BALANCE_ACTIVITY_FLOOR_MS) return true
            return nowMs - lastAt >= AUTO_BALANCE_TTL_MS
          })
        : requested

      if (targets.length === 0) {
        for (const account of requested) {
          if (account.lastBalance?.ok === true) {
            sharedUsage.recordBalance(account, account.lastBalance, 'cached')
          }
        }
        return { ok: true, skipped: true, refreshed: 0, results: [] }
      }

      const results = []
      for (let idx = 0; idx < targets.length; idx += 1) {
        if (idx > 0) {
          await new Promise((resolve) => setTimeout(resolve, BALANCE_STAGGER_MS))
        }
        const account = targets[idx]
        const balance = await fetchBalance(account)
        account.lastBalance = balance
        balanceCache.set(account.route, { at: Date.now(), data: balance })
        if (balance.ok === true) {
          sharedUsage.recordBalance(account, balance, 'live')
        }
        results.push({ route: account.route, name: account.name, ok: balance.ok, balance })
      }
      writeStore(store)
      const finishedAt = Date.now()
      syncMeta.lastSyncedAt = finishedAt
      if (auto) syncMeta.lastAutoAt = finishedAt
      else syncMeta.lastManualAt = finishedAt
      sharedUsage.flushNow()
      maybeRefreshLiveCatalog(store.accounts)
      return { ok: results.every((item) => item.ok), skipped: false, refreshed: results.length, results }
    }

    const promise = run().finally(() => {
      if (balanceSyncInFlight === promise) balanceSyncInFlight = null
    })
    balanceSyncInFlight = promise
    return promise
  }

  async function checkBackups({ auto = false, force = false, deleteDead = null } = {}) {
    if (backupCheckMeta.inFlight !== null && auto === true) {
      await backupCheckMeta.inFlight
      return { ok: true, skipped: true, deduped: true, probed: 0, aliveTokens: 0, deadTokens: 0, inconclusive: 0, autoDeleted: 0 }
    }
    const run = async () => {
      const nowMs = Date.now()
      const store = readStore()
      const currentAccounts = store.accounts
      const currentTokenStates = buildCurrentTokenStateMap(currentAccounts, cachedBalance)
      const checkCache = readBackupCheckCache()
      const shouldDeleteDead =
        deleteDead === true || (deleteDead !== false && backupSettings.autoDeleteDead === true)

      const allSnaps = recentSnapshots(Infinity, { currentAccounts, currentTokenStates, checkCache, nowMs })
      const candidates = new Map()
      for (const snap of allSnaps) {
        const { valid, accounts: snapAccounts } = readSnapshotAccounts(snap.path)
        if (!valid || snapAccounts.length === 0) continue
        for (const acc of snapAccounts) {
          const fp = tokenFingerprint(acc?.token)
          if (!fp || candidates.has(fp)) continue
          const exp = jwtExpiryMs(acc.token)
          if (exp !== null && exp <= nowMs) continue

          const curState = currentTokenStates.get(fp)
          if (curState?.status === 'dead') continue
          if (curState?.status === 'alive' && !force && nowMs - (curState.checkedAt || 0) < AUTO_BALANCE_TTL_MS) continue

          const cached = checkCache.tokens[fp]
          if (cached?.status === 'dead') continue
          if (cached?.status === 'alive' && !force && nowMs - (cached.checkedAt || 0) < BACKUP_CHECK_TTL_MS) continue

          if (!force) {
            const balRej = acc?.lastBalance?.ok === false && (acc.lastBalance.status === 401 || acc.lastBalance.status === 403)
            const testRej = acc?.lastTest?.ok === false && (acc.lastTest.status === 401 || acc.lastTest.status === 403)
            if (balRej || testRej) continue
          }
          candidates.set(fp, acc)
        }
      }

      if (auto === true && candidates.size === 0 && nowMs - backupCheckMeta.lastCheckedAt < BACKUP_CHECK_TTL_MS) {
        let autoDeleted = 0
        if (shouldDeleteDead && allSnaps.some((s) => s.status === 'dead')) {
          autoDeleted = deleteDeadSnapshots({ currentAccounts, currentTokenStates, checkCache, nowMs }).removed
        }
        return { ok: true, skipped: true, probed: 0, aliveTokens: 0, deadTokens: 0, inconclusive: 0, autoDeleted }
      }

      const toProbe = [...candidates.entries()].slice(0, MAX_BACKUP_PROBES)
      let probed = 0
      let aliveTokens = 0
      let deadTokens = 0
      let inconclusive = 0

      for (let idx = 0; idx < toProbe.length; idx += 1) {
        if (idx > 0) {
          await new Promise((resolve) => setTimeout(resolve, BALANCE_STAGGER_MS))
        }
        const [fp, acc] = toProbe[idx]
        probed += 1
        const balance = await fetchBalance(acc)
        if (balance?.ok === true) {
          checkCache.tokens[fp] = { status: 'alive', httpStatus: balance.status || 200, checkedAt: Date.now() }
          aliveTokens += 1
        } else if (balance?.status === 401 || balance?.status === 403) {
          checkCache.tokens[fp] = { status: 'dead', httpStatus: balance.status, checkedAt: Date.now() }
          deadTokens += 1
        } else {
          inconclusive += 1
        }
      }

      const finishedAt = Date.now()
      writeBackupCheckCache(checkCache, finishedAt)
      backupCheckMeta.lastCheckedAt = finishedAt

      let autoDeleted = 0
      if (shouldDeleteDead) {
        autoDeleted = deleteDeadSnapshots({ currentAccounts, currentTokenStates, checkCache, nowMs: finishedAt }).removed
      }

      return { ok: true, skipped: false, probed, aliveTokens, deadTokens, inconclusive, autoDeleted }
    }

    const promise = run().finally(() => {
      if (backupCheckMeta.inFlight === promise) backupCheckMeta.inFlight = null
    })
    backupCheckMeta.inFlight = promise
    return promise
  }

  function resolveNamespace() {
    const settings = services.settings
    if (settings === undefined) return undefined
    let rows = []
    try {
      rows = settings.describe?.({ redactSecrets: true }) ?? []
    } catch {
      rows = []
    }
    const hasProviders = (row) => {
      try {
        return JSON.stringify(row?.schema ?? {}).includes('"providers"')
      } catch {
        return false
      }
    }
    const preferred = rows.find((row) => row?.ns === namespace && hasProviders(row))
    if (preferred !== undefined) return preferred.ns
    return rows.find((row) => hasProviders(row))?.ns
  }

  function currentCatalog() {
    return loadCatalog()
  }

  function unionModels(catalog) {
    const map = new Map()
    for (const account of readStore().accounts) {
      for (const model of selectModels(catalog.models, account.modelFilter)) {
        if (!map.has(model.id)) map.set(model.id, model)
      }
    }
    return [...map.values()]
  }

  function configuredProviders(ns) {
    try {
      const rows = services.settings?.describe?.({ redactSecrets: true }) ?? []
      const row = rows.find((item) => item.ns === ns)
      return row?.value?.providers ?? {}
    } catch {
      return {}
    }
  }

  function buildPoolProfile(url, models) {
    return {
      displayName: 'WorkBuddy',
      api: 'openai-completions',
      baseURL: url,
      apiKeyEnv: POOL_KEY_REF,
      compat: {
        supportsStore: false,
        supportsDeveloperRole: false,
        maxTokensField: 'max_tokens',
      },
      defaultContextWindow: 262144,
      defaultMaxTokens: 32768,
      timeoutMs: 600000,
      streamIdleTimeoutMs: 300000,
      models: models.map((model) => ({
        id: model.id,
        name: model.name,
        ...(model.ctx > 0 ? { contextWindow: model.ctx } : {}),
        ...(model.out > 0 ? { maxTokens: model.out } : {}),
        input: model.img === true ? ['text', 'image'] : ['text'],
      })),
    }
  }

  async function ensurePool() {
    if (sharedPool !== null) {
      try {
        sharedPool.refresh?.()
        sharedPool.setObservers?.({
          onBeforeRequest: ensureBaselineBeforeChat,
          onUsage: handlePoolUsage,
          onAuthFailed: tryRefreshAccount,
          isFreeModel: isFreeModelId,
        })
        return sharedPool
      } catch {
        sharedPool = null
      }
    }
    sharedPool = await startPool({
      getAccounts: () => readStore().accounts,
      getPinConfig: () => ({ pinnedRoute, pinOnly }),
      onBeforeRequest: ensureBaselineBeforeChat,
      onUsage: handlePoolUsage,
      onAuthFailed: tryRefreshAccount,
      isFreeModel: isFreeModelId,
      logger,
      port: poolPort,
    })
    return sharedPool
  }

  async function applyPool(catalog) {
    if (applying !== null) return applying
    applying = doApplyPool(catalog).finally(() => {
      applying = null
    })
    return applying
  }

  async function doApplyPool(catalog) {
    const settings = services.settings
    const credentials = services.credentials
    if (settings === undefined || credentials === undefined) {
      throw new Error('DSH 的 settings / credentials 服务还没就绪，稍后再试')
    }
    const ns = resolveNamespace()
    if (ns === undefined) throw new Error(`没有找到带 providers 的 settings 命名空间（期望 ${namespace}）`)

    const store = readStore()
    const providers = configuredProviders(ns)
    const existing = Object.keys(providers)
    // 仅清理属于 WorkBuddy 的旧独立路由（wb-*），不动其他插件注册的 provider
    const staleRoutes = existing.filter((route) => route !== POOL_ROUTE && /^wb-[a-f0-9]+$/i.test(route))

    if (store.accounts.length === 0) {
      const ops = []
      if (existing.includes(POOL_ROUTE)) ops.push({ op: 'unset', path: ['providers', POOL_ROUTE] })
      for (const route of staleRoutes) ops.push({ op: 'unset', path: ['providers', route] })
      if (ops.length > 0) await settings.mutate(ns, ops)
      return { namespace: ns, accounts: 0, models: 0, url: null, cleaned: ops.length, unchanged: ops.length === 0 }
    }

    const models = unionModels(catalog)
    if (models.length === 0) throw new Error('模型目录为空，无法建立提供商')

    const active = await ensurePool()

    const current = providers[POOL_ROUTE]
    const sameBaseURL = current?.baseURL === active.url
    const sameModels =
      Array.isArray(current?.models) &&
      current.models.length === models.length &&
      current.models.every((model, index) => model?.id === models[index]?.id)
    const sameKey = current?.apiKeyEnv === POOL_KEY_REF
    if (sameBaseURL && sameModels && sameKey && staleRoutes.length === 0) {
      return { namespace: ns, accounts: store.accounts.length, models: models.length, url: active.url, cleaned: 0, unchanged: true }
    }

    await credentials.set(POOL_KEY_REF, 'workbuddy-pool')
    const ops = [{ op: 'set', path: ['providers', POOL_ROUTE], value: buildPoolProfile(active.url, models) }]
    for (const route of staleRoutes) ops.push({ op: 'unset', path: ['providers', route] })
    await settings.mutate(ns, ops)

    return { namespace: ns, accounts: store.accounts.length, models: models.length, url: active.url, cleaned: staleRoutes.length, unchanged: false }
  }

  ctx.inject(['settings', 'credentials'], (child) => {
    services.settings = child.settings
    services.credentials = child.credentials
    Promise.resolve()
      .then(() => applyPool(currentCatalog()))
      .catch((error) => logger.warn?.(`workbuddy: 初始化账号池失败（${error?.message ?? error}）`))
  })

  async function removeCredential(account) {
    const credentials = services.credentials
    if (credentials !== undefined && account?.credentialRef) {
      try {
        await credentials.unset(account.credentialRef)
      } catch {
        // credential may not exist
      }
    }
  }

  function effectivePin(accounts) {
    if (pinnedRoute === null) return { route: null, stale: false }
    const present = accounts.some((account) => account.route === pinnedRoute)
    return { route: pinnedRoute, stale: !present }
  }

  /**
   * 构造统一页面状态（纯本地读取，不向任何上游发探测请求）。
   */
  async function buildState(checkinOverrides) {
    const catalog = currentCatalog()
    const store = readStore()
    const accounts = store.accounts
    const pin = effectivePin(accounts)
    const todayCache = readTodayCheckinCache()
    const poolDetail = sharedPool?.stats?.() ?? null
    const poolMemberMap = new Map(
      (Array.isArray(poolDetail?.members) ? poolDetail.members : []).map((member) => [member.route, member]),
    )
    const checkCache = readBackupCheckCache()
    const currentTokenStates = buildCurrentTokenStateMap(accounts, cachedBalance)
    const allBackups = recentSnapshots(Infinity, { currentAccounts: accounts, currentTokenStates, checkCache })
    const backupSummary = {
      total: allBackups.length,
      alive: allBackups.filter((b) => b.status === 'alive').length,
      partial: allBackups.filter((b) => b.status === 'partial').length,
      dead: allBackups.filter((b) => b.status === 'dead').length,
      unknown: allBackups.filter((b) => b.status === 'unknown').length,
      autoDeleteDead: backupSettings.autoDeleteDead === true,
      lastCheckedAt: backupCheckMeta.lastCheckedAt || null,
    }

    return {
      ok: true,
      updatedAt: Date.now(),
      namespace: resolveNamespace() ?? null,
      serviceReady: services.settings !== undefined && services.credentials !== undefined,
      storePath: accountsFile(),
      defaultBaseURL: DEFAULT_BASE_URL,
      pin: { route: pin.route, stale: pin.stale, only: pinOnly === true },
      pinOnly: pinOnly === true,
      fallback: sharedPool?.fallbackInfo?.() ?? { count: 0, at: 0, lastStatus: 0, altRoute: null, altName: '' },
      pool: {
        route: POOL_ROUTE,
        displayName: 'WorkBuddy',
        url: sharedPool?.url ?? null,
        port: sharedPool?.port ?? null,
        alive: sharedPool !== null,
        accounts: accounts.length,
        models: unionModels(catalog).length,
        detail: poolDetail,
      },
      guard: guard.stats(),
      jailbreak: {
        enabled: jailbreak.enabled,
        mode: jailbreak.mode,
        userTail: jailbreak.userTail,
        purgeChars: readPurgeText().length,
        lastAddedChars: jailbreak.lastAdded,
        lastAddedTokens: estimateTokens(jailbreak.lastAdded),
        lastAt: jailbreak.lastAt || null,
      },
      catalog: { source: catalog.source, path: catalog.path ?? null, count: catalog.models.length, models: catalog.models },
      backups: allBackups.slice(0, 20),
      backupSummary,
      auditTail: readAuditTail(6),
      official: officialStatus(configExePath),
      usage: sharedUsage.buildView({ ...syncMeta }),
      accounts: accounts.map((account) => {
        const models = selectModels(catalog.models, account.modelFilter)
        const uid = account.uid !== null && account.uid !== undefined ? String(account.uid) : null
        const checkin = checkinOverrides?.has(account.route)
          ? checkinOverrides.get(account.route)
          : uid !== null && todayCache.has(uid)
            ? todayCache.get(uid)
            : null
        const member = poolMemberMap.get(account.route) ?? null
        return {
          id: account.id ?? null,
          route: account.route,
          uid,
          name: typeof account.name === 'string' ? account.name : '',
          product: account.product ?? null,
          baseURL: account.baseURL ?? DEFAULT_BASE_URL,
          token: maskToken(account.token),
          hasRefreshToken: typeof account.refreshToken === 'string' && account.refreshToken.trim() !== '',
          usable: typeof account.token === 'string' && account.token !== '',
          cooling: member ? member.cooling === true : sharedPool !== null ? false : null,
          hits: member ? member.hits : 0,
          fail: member ? member.fail : 0,
          modelCount: models.length,
          friendlyCount: models.filter((model) => model.friendly === true).length,
          models: models.map((model) => ({
            id: model.id,
            name: model.name,
            credits: model.credits ?? '',
            friendly: model.friendly === true,
            thinkingOnly: model.onlyReasoning === true && model.canDisable !== true,
          })),
          createdAt: account.createdAt ?? null,
          lastTest: account.lastTest ?? null,
          balance: cachedBalance(account.route) ?? account.lastBalance ?? null,
          checkin,
        }
      }),
    }
  }

  // 浏览器登录管理器
  const loginManager = createLoginManager({
    onSaved: async (saved) => {
      let pinError = null
      try {
        writePinState(saved.record.route, pinOnly)
        pinnedRoute = saved.record.route
      } catch (error) {
        pinError = String(error?.message ?? error)
      }
      balanceCache.delete(saved.record.route)
      sharedPool?.refresh?.()
      sharedPool?.clearCooldown?.(saved.record.route)
      try {
        await applyPool(currentCatalog())
      } catch (error) {
        logger.warn?.(`workbuddy: 登录后重挂账号池失败（${error?.message ?? error}）`)
      }
      return { pinned: pinError === null, pinError }
    },
  })

  // ---------------------------------------------------------------- HTTP 路由注册

  const routes = []
  const register = (routePath, handler) => {
    const spec = {
      kind: 'exact',
      path: routePath,
      handler: async (request, response) => {
        if (!sameOrigin(request)) {
          json(response, 403, { ok: false, error: 'cross-site request refused' })
          return
        }
        try {
          await handler(request, response)
        } catch (error) {
          logger.warn?.(`workbuddy: ${routePath} failed: ${error?.stack ?? error}`)
          if (!response.headersSent) json(response, 500, { ok: false, error: String(error?.message ?? error) })
          else response.end()
        }
      },
    }
    routes.push(ctx.effect(() => ctx.webServer.register(spec)))
  }

  register('/workbuddy/state', async (request, response) => {
    if (request.method !== 'GET') {
      json(response, 405, { ok: false, error: 'GET only' })
      return
    }
    try {
      const store = readStore()
      if (store.accounts.length > 0 && services.settings !== undefined) {
        const ns = resolveNamespace()
        const current = ns === undefined ? undefined : configuredProviders(ns)[POOL_ROUTE]
        const alive = sharedPool !== null && typeof sharedPool.url === 'string'
        if (!alive || current === undefined || current.baseURL !== sharedPool.url) {
          const applied = await applyPool(currentCatalog())
          logger.info?.(`workbuddy: 自检发现不一致，已重挂账号池（${applied.url ?? '无'}）`)
        }
      }
    } catch (error) {
      logger.warn?.(`workbuddy: 自检修复失败（${error?.message ?? error}）`)
    }
    json(response, 200, await buildState())
  })

  register('/workbuddy/catalog', (request, response) => {
    const catalog = currentCatalog()
    json(response, 200, { ok: true, source: catalog.source, path: catalog.path ?? null, count: catalog.models.length, models: catalog.models })
  })

  register('/workbuddy/pin', async (request, response) => {
    if (request.method !== 'POST') {
      json(response, 405, { ok: false, error: 'POST only' })
      return
    }
    let body
    try {
      body = JSON.parse((await readBody(request)) || '{}')
    } catch {
      json(response, 400, { ok: false, error: '请求体不是 JSON' })
      return
    }
    const route = body?.route === null || body?.route === undefined ? null : body.route
    if (route !== null && typeof route !== 'string') {
      json(response, 400, { ok: false, error: 'route 必须是字符串或 null' })
      return
    }
    const wantPinOnly = typeof body?.pinOnly === 'boolean' ? body.pinOnly : null
    if (route !== null) {
      const account = readAccounts().find((item) => item.route === route)
      if (account === undefined) {
        json(response, 404, { ok: false, error: '账号不在当前账号池中' })
        return
      }
      if (typeof account.token !== 'string' || account.token === '') {
        json(response, 400, { ok: false, error: '该账号缺少可用的访问令牌' })
        return
      }
    }
    const nextPinOnly = route === null ? false : wantPinOnly === null ? pinOnly : wantPinOnly
    writePinState(route, nextPinOnly)
    pinnedRoute = route
    pinOnly = nextPinOnly
    json(response, 200, { ok: true, state: await buildState() })
  })

  register('/workbuddy/jailbreak', async (request, response) => {
    if (request.method !== 'POST') {
      json(response, 405, { ok: false, error: 'POST only' })
      return
    }
    const body = JSON.parse((await readBody(request)) || '{}')
    if (typeof body.enabled === 'boolean') jailbreak.enabled = body.enabled
    if (typeof body.mode === 'string' && ['auto', 'always', 'shell'].includes(body.mode)) jailbreak.mode = body.mode
    if (typeof body.userTail === 'boolean') jailbreak.userTail = body.userTail
    persistSettings()
    json(response, 200, { ok: true, state: await buildState() })
  })

  register('/workbuddy/import', async (request, response) => {
    if (request.method !== 'POST') {
      json(response, 405, { ok: false, error: 'POST only' })
      return
    }
    let payload = {}
    try {
      payload = JSON.parse((await readBody(request)) || '{}')
    } catch {
      json(response, 400, { ok: false, error: '请求体不是 JSON' })
      return
    }
    const text = typeof payload.text === 'string' ? payload.text : ''
    if (text.trim() === '') {
      json(response, 400, { ok: false, error: '没有收到账号 JSON' })
      return
    }
    const replace = payload.replace === true
    const alsoTest = payload.test === true
    const catalog = currentCatalog()
    const candidates = collectAccountObjects(text)
    if (candidates.length === 0) {
      json(response, 400, { ok: false, error: '没解析出任何 JSON 对象，检查粘贴内容' })
      return
    }
    snapshotAccounts('before-import')
    const store = replace ? emptyStore() : readStore()
    const byRoute = new Map(store.accounts.map((account) => [account.route, account]))
    const results = []
    for (const [index, candidate] of candidates.entries()) {
      const normalized = normalizeAccount(candidate, index)
      if (!normalized.ok) {
        results.push({ ok: false, name: `#${index + 1}`, error: normalized.reason })
        continue
      }
      // 若同 uid 已存在，复用原 route/id 避免身份漂移
      const existingByUid =
        normalized.account.uid !== null
          ? [...byRoute.values()].find((item) => item.uid && String(item.uid) === String(normalized.account.uid))
          : undefined
      const routeKey = existingByUid?.route ?? normalized.account.route
      const account = {
        ...normalized.account,
        id: existingByUid?.id ?? normalized.account.id,
        route: routeKey,
        credentialRef: existingByUid?.credentialRef ?? normalized.account.credentialRef,
        refreshToken:
          normalized.account.refreshToken ||
          (existingByUid?.token === normalized.account.token ? existingByUid?.refreshToken || null : null),
        createdAt: existingByUid?.createdAt ?? byRoute.get(routeKey)?.createdAt ?? Date.now(),
      }
      byRoute.set(routeKey, account)
      store.accounts = [...byRoute.values()]
      writeStore(store)
      sharedPool?.refresh?.()
      sharedPool?.clearCooldown?.(routeKey)
      try {
        if (alsoTest) account.lastTest = { ...(await testAccount(account, catalog)), at: Date.now() }
        account.lastBalance = await fetchBalance(account)
        balanceCache.set(account.route, { at: Date.now(), data: account.lastBalance })
        if (account.lastBalance?.ok === true) sharedUsage.recordBalance(account, account.lastBalance, 'live')
        store.accounts = [...byRoute.values()]
        writeStore(store)
        const applied = await applyPool(catalog)
        results.push({
          ok: true,
          name: account.name,
          route: account.route,
          models: applied.models,
          accounts: applied.accounts,
          namespace: applied.namespace,
          lastTest: account.lastTest,
          balance: account.lastBalance,
        })
      } catch (error) {
        results.push({ ok: false, name: account.name, route: account.route, error: String(error?.message ?? error) })
      }
    }
    store.accounts = [...byRoute.values()]
    writeStore(store)
    json(response, 200, { ok: results.some((item) => item.ok), results, state: await buildState() })
  })

  register('/workbuddy/apply', async (request, response) => {
    if (request.method !== 'POST') {
      json(response, 405, { ok: false, error: 'POST only' })
      return
    }
    const catalog = currentCatalog()
    const store = readStore()
    try {
      const applied = await applyPool(catalog)
      json(response, 200, {
        ok: true,
        results: [
          {
            ok: true,
            name: `池内 ${applied.accounts} 个账号`,
            route: POOL_ROUTE,
            models: applied.models,
            namespace: applied.namespace,
            url: applied.url,
            cleaned: applied.cleaned,
          },
        ],
        state: await buildState(),
      })
    } catch (error) {
      json(response, 500, { ok: false, error: String(error?.message ?? error), store: store.accounts.length })
    }
  })

  register('/workbuddy/test', async (request, response) => {
    if (request.method !== 'POST') {
      json(response, 405, { ok: false, error: 'POST only' })
      return
    }
    const body = JSON.parse((await readBody(request)) || '{}')
    const store = readStore()
    const account = store.accounts.find((item) => item.route === body.route || item.id === body.id)
    if (account === undefined) {
      json(response, 404, { ok: false, error: '没有这个账号' })
      return
    }
    const result = await testAccount(account, currentCatalog())
    account.lastTest = { ...result, at: Date.now() }
    writeStore(store)
    if (result.ok) sharedPool?.clearCooldown?.(account.route)
    json(response, 200, { ok: result.ok, result, state: await buildState() })
  })

  register('/workbuddy/balance', async (request, response) => {
    if (request.method !== 'POST') {
      json(response, 405, { ok: false, error: 'POST only' })
      return
    }
    let body = {}
    try {
      body = JSON.parse((await readBody(request)) || '{}')
    } catch {
      body = {}
    }
    const auto = body?.auto === true
    const route = typeof body?.route === 'string' && body.route !== '' ? body.route : null
    const id = typeof body?.id === 'string' && body.id !== '' ? body.id : null
    const outcome = await syncBalances({ auto, route, id })
    if (outcome.notFound) {
      if (auto) {
        json(response, 200, { ok: true, skipped: true, refreshed: 0, results: [], state: await buildState() })
        return
      }
      json(response, 404, { ok: false, error: '没有这个账号' })
      return
    }
    json(response, 200, {
      ok: outcome.ok,
      skipped: outcome.skipped === true,
      refreshed: outcome.refreshed,
      results: outcome.results,
      state: await buildState(),
    })
  })

  register('/workbuddy/remove', async (request, response) => {
    if (request.method !== 'POST') {
      json(response, 405, { ok: false, error: 'POST only' })
      return
    }
    const body = JSON.parse((await readBody(request)) || '{}')
    const store = readStore()
    const account = store.accounts.find((item) => item.route === body.route || item.id === body.id)
    if (account === undefined) {
      json(response, 404, { ok: false, error: '没有这个账号' })
      return
    }
    snapshotAccounts('before-remove')
    await removeCredential(account)
    balanceCache.delete(account.route)
    store.accounts = store.accounts.filter((item) => item !== account)
    writeStore(store)
    if (pinnedRoute === account.route) {
      pinnedRoute = null
      pinOnly = false
      writePinState(null, false)
    }
    sharedPool?.refresh?.()
    let applied = null
    let applyError = null
    try {
      applied = await applyPool(currentCatalog())
    } catch (error) {
      applyError = String(error?.message ?? error)
    }
    json(response, 200, {
      ok: true,
      removed: account.route,
      accounts: applied?.accounts ?? store.accounts.length,
      models: applied?.models ?? null,
      applyError,
      state: await buildState(),
    })
  })

  register('/workbuddy/checkin', async (request, response) => {
    if (request.method !== 'POST') {
      json(response, 405, { ok: false, error: 'POST only' })
      return
    }
    let body = {}
    try {
      body = JSON.parse((await readBody(request)) || '{}')
    } catch {
      body = {}
    }
    const force = body?.force === true
    const accounts = readAccounts()
    if (accounts.length === 0) {
      json(response, 200, { ok: false, error: '账号池为空', results: [], state: await buildState() })
      return
    }
    const todayCache = force ? new Map() : readTodayCheckinCache()
    const results = []
    const overrides = new Map()
    let remoteCalls = 0
    for (const account of accounts) {
      const uid = account.uid !== null && account.uid !== undefined ? String(account.uid) : ''
      const cached = uid !== '' ? todayCache.get(uid) : undefined
      if (!force && cached && cached.ok === true && cached.todayCheckedIn === true) {
        results.push({
          route: account.route,
          name: typeof account.name === 'string' ? account.name : '',
          action: 'already',
          ok: true,
          needsLogin: false,
          todayCheckedIn: true,
          credit: cached.credit,
          totalCredits: cached.totalCredits,
          streakDays: cached.streakDays,
          message: `今日已签到（本地缓存跳过重复请求，连续 ${cached.streakDays ?? 0} 天）`,
        })
        overrides.set(account.route, cached)
        continue
      }
      if (remoteCalls > 0) {
        await new Promise((resolve) => setTimeout(resolve, 800))
      }
      remoteCalls += 1
      const full = await checkinAccount(account)
      appendCheckinLog(full)
      if (full.action === 'claimed' && typeof full.credit === 'number' && full.credit > 0) {
        sharedUsage.recordCheckin(account.route, full.credit)
      }
      results.push({
        route: account.route,
        name: full.name,
        action: full.action,
        ok: full.ok,
        needsLogin: full.needsLogin,
        todayCheckedIn: full.todayCheckedIn,
        credit: full.credit,
        totalCredits: full.totalCredits,
        streakDays: full.streakDays,
        message: full.message,
      })
      const statusOk = full.action === 'claimed' || full.action === 'already' || full.action === 'inactive'
      overrides.set(account.route, {
        ok: statusOk,
        needsLogin: full.needsLogin,
        active: full.action !== 'inactive',
        todayCheckedIn: full.todayCheckedIn === true,
        credit: full.credit,
        totalCredits: full.totalCredits,
        streakDays: full.streakDays,
        message: statusOk ? '' : full.message,
        checkedAt: Date.now(),
      })
    }
    json(response, 200, {
      ok: results.every((item) => item.ok),
      results,
      state: await buildState(overrides),
    })
  })

  register('/workbuddy/login/start', async (request, response) => {
    if (request.method !== 'POST') {
      json(response, 405, { ok: false, error: 'POST only' })
      return
    }
    try {
      const { authUrl } = await loginManager.start()
      json(response, 200, { ok: true, authUrl })
    } catch (error) {
      json(response, 502, { ok: false, error: String(error?.message ?? error) })
    }
  })

  register('/workbuddy/login/status', async (request, response) => {
    if (request.method !== 'GET') {
      json(response, 405, { ok: false, error: 'GET only' })
      return
    }
    json(response, 200, await loginManager.poll())
  })

  register('/workbuddy/login/cancel', (request, response) => {
    if (request.method !== 'POST') {
      json(response, 405, { ok: false, error: 'POST only' })
      return
    }
    loginManager.cancel()
    json(response, 200, { ok: true })
  })

  register('/workbuddy/official/import', async (request, response) => {
    if (request.method !== 'POST') {
      json(response, 405, { ok: false, error: 'POST only' })
      return
    }
    const result = await runOfficialSilentImport(configExePath)
    if (!result.ok) {
      json(response, 200, { ok: false, error: result.error, state: await buildState() })
      return
    }
    // 清理被刷新账号的余额缓存与冷却状态，并确保 provider 已挂载
    const importedUids = new Set(result.imported.map((item) => String(item?.uid ?? '')).filter(Boolean))
    for (const acc of readAccounts()) {
      if (acc.uid && importedUids.has(String(acc.uid))) {
        balanceCache.delete(acc.route)
        refreshFailedAt.delete(acc.route)
        sharedPool?.clearCooldown?.(acc.route)
      }
    }
    sharedPool?.refresh?.()
    try {
      await applyPool(currentCatalog())
    } catch (error) {
      logger.warn?.(`workbuddy: 静默导入后重挂账号池失败（${error?.message ?? error}）`)
    }
    maybeRefreshLiveCatalog()
    json(response, 200, { ok: true, method: result.method || 'offline-decrypt', imported: result.imported, state: await buildState() })
  })

  register('/workbuddy/refresh', async (request, response) => {
    if (request.method !== 'POST') {
      json(response, 405, { ok: false, error: 'POST only' })
      return
    }
    let body = {}
    try {
      body = JSON.parse((await readBody(request)) || '{}')
    } catch {
      body = {}
    }
    const store = readStore()
    const account = store.accounts.find((item) => item.route === body.route || item.id === body.id)
    if (!account) {
      json(response, 404, { ok: false, error: '没有这个账号' })
      return
    }
    if (!account.refreshToken) {
      json(response, 400, { ok: false, error: '该账号没有 refreshToken，请使用「从官方端导入」补齐' })
      return
    }
    const refreshed = await tryRefreshAccount(account, { force: true })
    if (!refreshed) {
      json(response, 200, { ok: false, error: '令牌续期失败（refreshToken 可能已失效，请在官方端重登后再导入）', state: await buildState() })
      return
    }
    json(response, 200, { ok: true, route: account.route, name: account.name, state: await buildState() })
  })

  register('/workbuddy/official/launch', async (request, response) => {
    if (request.method !== 'POST') {
      json(response, 405, { ok: false, error: 'POST only' })
      return
    }
    let body = {}
    try {
      body = JSON.parse((await readBody(request)) || '{}')
    } catch {
      body = {}
    }
    const fresh = body?.fresh === true
    let targetUid = safeSlotKey(typeof body?.uid === 'string' ? body.uid : null)
    if (targetUid === null && typeof body?.route === 'string' && body.route !== '') {
      const matched = readAccounts().find((item) => item.route === body.route)
      targetUid = safeSlotKey(matched?.uid ? String(matched.uid) : null)
    }
    const hadRunning = await stopOfficialWorkbuddy()
    const switched = switchOfficialAuthSlot({ targetUid, fresh })
    launchOfficialWorkbuddy(configExePath)
    json(response, 200, { ok: true, hadRunning, ...switched, state: await buildState() })
  })

  register('/workbuddy/official/close', async (request, response) => {
    if (request.method !== 'POST') {
      json(response, 405, { ok: false, error: 'POST only' })
      return
    }
    const closed = await stopOfficialWorkbuddy()
    json(response, 200, { ok: true, closed, state: await buildState() })
  })

  register('/workbuddy/accounts/backup', async (request, response) => {
    if (request.method !== 'POST' && request.method !== 'GET') {
      json(response, 405, { ok: false, error: 'GET or POST only' })
      return
    }
    const backup = snapshotAccounts('manual')
    json(response, 200, { ok: backup !== null, backup, backups: recentSnapshots(6), state: await buildState() })
  })

  register('/workbuddy/accounts/restore', async (request, response) => {
    if (request.method !== 'POST') {
      json(response, 405, { ok: false, error: 'POST only' })
      return
    }
    let body
    try {
      body = JSON.parse((await readBody(request)) || '{}')
    } catch {
      json(response, 400, { ok: false, error: '请求体不是 JSON' })
      return
    }
    const wanted = typeof body?.name === 'string' ? path.basename(body.name) : ''
    if (wanted === '' || !/^accounts\.json\.bak-/.test(wanted)) {
      json(response, 400, { ok: false, error: '需要一个 accounts.json.bak-* 备份文件名' })
      return
    }
    const source = path.join(path.dirname(accountsFile()), wanted)
    if (!fs.existsSync(source)) {
      json(response, 404, { ok: false, error: '备份文件不存在' })
      return
    }
    let parsed
    try {
      parsed = JSON.parse(fs.readFileSync(source, 'utf8'))
    } catch {
      json(response, 422, { ok: false, error: '备份文件不是合法 JSON' })
      return
    }
    if (!Array.isArray(parsed?.accounts)) {
      json(response, 422, { ok: false, error: '备份里没有 accounts 数组' })
      return
    }
    const safety = snapshotAccounts('before-restore')
    writeStore(parsed)
    balanceCache.clear()
    sharedPool?.refresh?.()
    sharedPool?.clearCooldown?.()
    try {
      await applyPool(currentCatalog())
    } catch (error) {
      logger.warn?.(`workbuddy: 恢复备份后重挂账号池失败（${error?.message ?? error}）`)
    }
    json(response, 200, { ok: true, restored: wanted, accounts: parsed.accounts.length, safety, state: await buildState() })
  })

  register('/workbuddy/accounts/backups/prune', async (request, response) => {
    if (request.method !== 'POST') {
      json(response, 405, { ok: false, error: 'POST only' })
      return
    }
    const { removed, kept } = pruneOldSnapshots(5)
    json(response, 200, { ok: true, removed, kept, state: await buildState() })
  })

  register('/workbuddy/accounts/backups/check', async (request, response) => {
    if (request.method !== 'POST') {
      json(response, 405, { ok: false, error: 'POST only' })
      return
    }
    let body = {}
    try {
      body = JSON.parse((await readBody(request)) || '{}')
    } catch {
      body = {}
    }
    const auto = body?.auto === true
    const force = body?.force === true
    const deleteDead = typeof body?.deleteDead === 'boolean' ? body.deleteDead : null
    const outcome = await checkBackups({ auto, force, deleteDead })
    json(response, 200, { ...outcome, state: await buildState() })
  })

  register('/workbuddy/accounts/backups/delete', async (request, response) => {
    if (request.method !== 'POST') {
      json(response, 405, { ok: false, error: 'POST only' })
      return
    }
    let body = {}
    try {
      body = JSON.parse((await readBody(request)) || '{}')
    } catch {
      json(response, 400, { ok: false, error: '请求体不是 JSON' })
      return
    }
    if (body?.mode === 'dead') {
      const currentAccounts = readStore().accounts
      const currentTokenStates = buildCurrentTokenStateMap(currentAccounts, cachedBalance)
      const checkCache = readBackupCheckCache()
      const res = deleteDeadSnapshots({ currentAccounts, currentTokenStates, checkCache })
      json(response, 200, { ok: true, ...res, state: await buildState() })
      return
    }
    const res = deleteSnapshot(body?.name)
    if (!res.ok) {
      json(response, res.status || 400, { ok: false, error: res.error })
      return
    }
    json(response, 200, { ok: true, removed: res.removed, name: res.name, state: await buildState() })
  })

  register('/workbuddy/accounts/backups/settings', async (request, response) => {
    if (request.method !== 'POST') {
      json(response, 405, { ok: false, error: 'POST only' })
      return
    }
    let body = {}
    try {
      body = JSON.parse((await readBody(request)) || '{}')
    } catch {
      json(response, 400, { ok: false, error: '请求体不是 JSON' })
      return
    }
    if (typeof body?.autoDeleteDead !== 'boolean') {
      json(response, 400, { ok: false, error: 'autoDeleteDead 必须是布尔值' })
      return
    }
    backupSettings.autoDeleteDead = body.autoDeleteDead
    persistSettings()
    json(response, 200, { ok: true, autoDeleteDead: backupSettings.autoDeleteDead, state: await buildState() })
  })

  register('/workbuddy/accounts/audit', async (request, response) => {
    if (request.method !== 'GET') {
      json(response, 405, { ok: false, error: 'GET only' })
      return
    }
    json(response, 200, { ok: true, entries: readAuditTail(40), backups: recentSnapshots(12) })
  })

  register('/workbuddy/local', async (request, response) => {
    const file = path.join(
      process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'),
      'CodeBuddyExtension',
      'Data',
      'Public',
      'auth',
      'workbuddy-desktop.info',
    )
    if (!fs.existsSync(file)) {
      json(response, 404, { ok: false, error: `没找到本机 WorkBuddy 登录信息：${file}` })
      return
    }
    let accountObj = null
    const decrypted = await readDesktopAuthFile(file, { configExePath })
    if (decrypted.ok) {
      const normalized = normalizeAccount(
        {
          accessToken: decrypted.account.accessToken,
          refreshToken: decrypted.account.refreshToken,
          uid: decrypted.account.uid,
          enterpriseId: decrypted.account.enterpriseId,
          product: decrypted.account.product,
          name: decrypted.account.name,
        },
        0,
      )
      if (normalized.ok) accountObj = normalized.account
    }
    if (!accountObj) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      const normalized = normalizeAccount(parsed, 0)
      if (!normalized.ok) {
        json(response, 200, { ok: false, file, error: decrypted.error || normalized.reason })
        return
      }
      accountObj = normalized.account
    }
    snapshotAccounts('before-import')
    const store = readStore()
    store.accounts = [...store.accounts.filter((item) => item.route !== accountObj.route && !(accountObj.uid && item.uid === accountObj.uid)), accountObj]
    writeStore(store)
    const applied = await applyPool(currentCatalog())
    json(response, 200, {
      ok: true,
      file,
      account: accountObj.name,
      models: applied.models,
      accounts: applied.accounts,
      state: await buildState(),
    })
  })

  // 兜底启动重试
  queueMicrotask(async () => {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      if (services.settings === undefined || services.credentials === undefined) {
        await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)))
        continue
      }
      try {
        const applied = await applyPool(currentCatalog())
        if (applied.accounts > 0) {
          logger.info?.(`workbuddy: 账号池已就绪（${applied.accounts} 个账号 · ${applied.models} 个模型 · ${applied.url}）`)
        } else if (applied.cleaned > 0) {
          logger.info?.('workbuddy: 已清理无账号的旧 provider 路由')
        }
        return
      } catch (error) {
        logger.warn?.(`workbuddy: 初始化账号池失败（${error?.message ?? error}），稍后重试`)
        await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)))
      }
    }
  })

  ctx.effect(() => () => {
    for (const dispose of routes) {
      try {
        dispose?.()
      } catch {
        // ignore dispose errors
      }
    }
  }, 'workbuddy: routes')
}
