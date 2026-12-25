/**
 * 本地一体化账号池：单路由（providers.workbuddy）+ 原生固定主号 + 失败自动兜底 + 统一冷却表。
 *
 * 将固定主号（pinnedRoute / pinOnly）、401 自动续期、按模型冷却（429/5xx）与低余额软避让
 * 直接集成在选号顺序中，无需外层二次 fetch 劫持，健康统计与实际承接账号严格一致。
 */
import http from 'node:http'

import { createResponseUsageParser } from './usage.js'

const CHAT_PATH = '/chat/completions'
export const COOLDOWN = { auth: 300_000, rate: 30_000, server: 10_000, other: 0 }
const DEFAULT_LOW_BALANCE_THRESHOLD = 5

function now() {
  return Date.now()
}

function toMember(account) {
  const remain =
    account?.lastBalance?.ok === true && typeof account.lastBalance.remain === 'number'
      ? account.lastBalance.remain
      : null
  return {
    route: account.route,
    name: account.name,
    token: account.token,
    uid: account.uid,
    product: account.product,
    enterpriseId: account.enterpriseId,
    baseURL: account.baseURL,
    hasRefreshToken: typeof account.refreshToken === 'string' && account.refreshToken.trim() !== '',
    balanceRemain: remain,
  }
}

function upstreamHeaders(member) {
  const headers = {
    authorization: `Bearer ${member.token}`,
    'content-type': 'application/json',
    accept: 'text/event-stream',
    'accept-encoding': 'identity',
  }
  if (member.uid) headers['x-user-id'] = String(member.uid)
  if (member.product) headers['x-product'] = String(member.product)
  if (member.enterpriseId) {
    headers['x-enterprise-id'] = String(member.enterpriseId)
    headers['x-tenant-id'] = String(member.enterpriseId)
  }
  return headers
}

export function retryable(status) {
  return status === 401 || status === 403 || status === 408 || status === 429 || status >= 500
}

export function cooldownFor(status) {
  if (status === 401 || status === 403) return COOLDOWN.auth
  if (status === 429) return COOLDOWN.rate
  if (status >= 500) return COOLDOWN.server
  return 0
}

/**
 * 纯函数选号排序（便于单测覆盖）：
 *   - 固定主号 + pinOnly=true：只返回固定主号（不切备用号）
 *   - 固定主号 + pinOnly=false：
 *       * 主号未冷却 → 主号排第 1，其余按「未冷却轮询 → 冷却中按恢复时间」排后备
 *       * 主号冷却中 → 先走未冷却的其他账号（避免反复撞 401/429），冷却账号按最早恢复排后
 *   - 自动轮转（pinnedRoute 为空或不在池内）：常规轮询，跳过冷却中账号
 */
export function computeOrder(members, healthMap, pinConfig, cursor, stamp = now(), options = {}) {
  if (!Array.isArray(members) || members.length === 0) {
    return { order: [], nextCursor: 0, pinnedSkippedByCooldown: false }
  }
  const pinnedRoute = typeof pinConfig?.pinnedRoute === 'string' && pinConfig.pinnedRoute !== '' ? pinConfig.pinnedRoute : null
  const pinOnly = pinConfig?.pinOnly === true
  const model = typeof options?.model === 'string' && options.model !== '' ? options.model : ''
  const isFreeModel = options?.isFreeModel === true
  const lowBalanceThreshold =
    typeof options?.lowBalanceThreshold === 'number' && options.lowBalanceThreshold >= 0
      ? options.lowBalanceThreshold
      : DEFAULT_LOW_BALANCE_THRESHOLD

  const recoverAt = (route) => {
    const row = healthMap.get(route)
    const accUntil = row?.cooldownUntil ?? 0
    const modelUntil = model !== '' ? (row?.modelCooldowns?.[model] ?? 0) : 0
    return Math.max(accUntil, modelUntil)
  }
  const isCooling = (route) => recoverAt(route) > stamp
  const isLowBalance = (member) =>
    !isFreeModel &&
    lowBalanceThreshold > 0 &&
    typeof member?.balanceRemain === 'number' &&
    member.balanceRemain < lowBalanceThreshold
  const prioritizeFunded = (list) => {
    if (isFreeModel || lowBalanceThreshold <= 0 || list.length <= 1) return list
    const funded = list.filter((m) => !isLowBalance(m))
    const low = list.filter((m) => isLowBalance(m))
    return funded.length > 0 && low.length > 0 ? [...funded, ...low] : list
  }

  const pinnedMember = pinnedRoute === null ? undefined : members.find((m) => m.route === pinnedRoute)

  if (pinnedMember !== undefined) {
    if (pinOnly) {
      return { order: [pinnedMember], nextCursor: cursor, pinnedSkippedByCooldown: false }
    }
    const others = members.filter((m) => m.route !== pinnedMember.route)
    const start = others.length > 0 ? cursor % others.length : 0
    const rotatedOthers = []
    for (let i = 0; i < others.length; i += 1) {
      rotatedOthers.push(others[(start + i) % others.length])
    }
    const healthyOthers = prioritizeFunded(rotatedOthers.filter((m) => !isCooling(m.route)))
    const coolingOthers = rotatedOthers
      .filter((m) => isCooling(m.route))
      .sort((a, b) => recoverAt(a.route) - recoverAt(b.route))

    if (!isCooling(pinnedMember.route)) {
      if (isLowBalance(pinnedMember) && healthyOthers.some((m) => !isLowBalance(m))) {
        const fundedOthers = healthyOthers.filter((m) => !isLowBalance(m))
        const lowOthers = healthyOthers.filter((m) => isLowBalance(m))
        return {
          order: [...fundedOthers, pinnedMember, ...lowOthers, ...coolingOthers],
          nextCursor: others.length > 0 ? (start + 1) % others.length : 0,
          pinnedSkippedByCooldown: false,
        }
      }
      return {
        order: [pinnedMember, ...healthyOthers, ...coolingOthers],
        nextCursor: others.length > 0 ? (start + 1) % others.length : 0,
        pinnedSkippedByCooldown: false,
      }
    }
    const coolingAll = [pinnedMember, ...coolingOthers].sort((a, b) => recoverAt(a.route) - recoverAt(b.route))
    return {
      order: [...healthyOthers, ...coolingAll],
      nextCursor: others.length > 0 ? (start + 1) % others.length : 0,
      pinnedSkippedByCooldown: healthyOthers.length > 0,
    }
  }

  // 自动轮转模式
  const start = cursor % members.length
  const rotated = []
  for (let i = 0; i < members.length; i += 1) {
    rotated.push(members[(start + i) % members.length])
  }
  const healthy = prioritizeFunded(rotated.filter((m) => !isCooling(m.route)))
  const cooling = rotated
    .filter((m) => isCooling(m.route))
    .sort((a, b) => recoverAt(a.route) - recoverAt(b.route))
  return {
    order: [...healthy, ...cooling],
    nextCursor: (start + 1) % members.length,
    pinnedSkippedByCooldown: false,
  }
}

export function startPool(options) {
  const logger = options.logger ?? console
  const getAccounts = options.getAccounts
  const getPinConfig = typeof options.getPinConfig === 'function' ? options.getPinConfig : () => ({ pinnedRoute: null, pinOnly: false })
  let onBeforeRequest = typeof options.onBeforeRequest === 'function' ? options.onBeforeRequest : null
  let onUsage = typeof options.onUsage === 'function' ? options.onUsage : null
  let onAuthFailed = typeof options.onAuthFailed === 'function' ? options.onAuthFailed : null
  let isFreeModelFn = typeof options.isFreeModel === 'function' ? options.isFreeModel : () => false

  let members = []
  const health = new Map()
  let cursor = 0
  let fallback = { count: 0, at: 0, lastStatus: 0, altRoute: null, altName: '' }

  function refresh() {
    members = (getAccounts() || []).map(toMember).filter((member) => member.token)
    const alive = new Set(members.map((member) => member.route))
    for (const route of [...health.keys()]) if (!alive.has(route)) health.delete(route)
  }

  function clearCooldown(route) {
    if (typeof route === 'string' && route !== '') {
      const row = health.get(route)
      if (row) {
        row.cooldownUntil = 0
        row.modelCooldowns = {}
        row.fail = 0
      }
      return
    }
    for (const row of health.values()) {
      row.cooldownUntil = 0
      row.modelCooldowns = {}
      row.fail = 0
    }
  }

  function record(route, status, model = '') {
    const row = health.get(route) ?? { fail: 0, lastStatus: 0, cooldownUntil: 0, modelCooldowns: {}, hits: 0, lastUsedAt: 0 }
    if (!row.modelCooldowns || typeof row.modelCooldowns !== 'object') row.modelCooldowns = {}
    row.hits += 1
    row.lastStatus = status
    row.lastUsedAt = now()
    if (retryable(status)) {
      row.fail += 1
      const cd = cooldownFor(status)
      if (status === 401 || status === 403 || !model) {
        row.cooldownUntil = now() + cd
      } else if (cd > 0) {
        row.modelCooldowns[model] = now() + cd
      }
    } else if (status >= 200 && status < 300) {
      row.fail = 0
      row.cooldownUntil = 0
      if (model && row.modelCooldowns[model] !== undefined) delete row.modelCooldowns[model]
    }
    health.set(route, row)
  }

  function readBody(request) {
    return new Promise((resolve, reject) => {
      const chunks = []
      request.on('data', (chunk) => chunks.push(chunk))
      request.on('end', () => resolve(Buffer.concat(chunks)))
      request.on('error', reject)
    })
  }

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    if (url.pathname.endsWith('/health')) {
      const payload = JSON.stringify({
        ok: true,
        members: members.length,
        health: Object.fromEntries(health),
        fallback,
      })
      response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      response.end(payload)
      return
    }
    if (!url.pathname.endsWith(CHAT_PATH) || request.method !== 'POST') {
      response.writeHead(404, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: 'not found' }))
      return
    }

    const rawBody = await readBody(request)
    const bodyText = rawBody.toString('utf8')
    let model = ''
    try {
      model = String(JSON.parse(bodyText)?.model ?? '')
    } catch {
      // pass through to upstream
    }

    refresh()
    const pinConfig = getPinConfig() || { pinnedRoute: null, pinOnly: false }
    let freeModel = false
    try {
      freeModel = isFreeModelFn(model) === true
    } catch {
      freeModel = false
    }
    const plan = computeOrder(members, health, pinConfig, cursor, now(), { model, isFreeModel: freeModel })
    cursor = plan.nextCursor
    const order = plan.order
    if (order.length === 0) {
      response.writeHead(409, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: '账号池为空：先在 WorkBuddy 账号管理页导入账号' }))
      return
    }

    const pinnedRoute = typeof pinConfig.pinnedRoute === 'string' && pinConfig.pinnedRoute !== '' ? pinConfig.pinnedRoute : null
    let pinnedFailedStatus = 0
    let lastFailure = null
    const attemptedStatuses = []

    for (const member of order) {
      const target = `${member.baseURL.replace(/\/+$/, '')}${CHAT_PATH}`
      try {
        try {
          onBeforeRequest?.(member, model)
        } catch {
          // ignore observer error
        }
        let upstream = await fetch(target, {
          method: 'POST',
          headers: upstreamHeaders(member),
          body: bodyText,
          signal: AbortSignal.timeout(600_000),
        })
        if (upstream.status === 401 && typeof onAuthFailed === 'function') {
          await upstream.text().catch(() => '')
          let refreshed = null
          try {
            refreshed = await onAuthFailed(member)
          } catch {
            refreshed = null
          }
          if (refreshed && typeof refreshed.token === 'string' && refreshed.token !== '' && refreshed.token !== member.token) {
            member.token = refreshed.token
            upstream = await fetch(target, {
              method: 'POST',
              headers: upstreamHeaders(member),
              body: bodyText,
              signal: AbortSignal.timeout(600_000),
            })
          } else {
            record(member.route, 401, model)
            attemptedStatuses.push(401)
            lastFailure = { status: 401, text: 'unauthorized', member }
            if (pinnedRoute !== null && member.route === pinnedRoute) {
              pinnedFailedStatus = 401
            }
            logger.warn?.(`workbuddy pool: ${member.name} 返回 401，${order.length > 1 ? '换下一个账号' : '无备用账号'}`)
            continue
          }
        }
        record(member.route, upstream.status, model)
        if (retryable(upstream.status) && upstream.status !== 200) {
          const text = await upstream.text().catch(() => '')
          attemptedStatuses.push(upstream.status)
          lastFailure = { status: upstream.status, text: text.slice(0, 300), member }
          if (pinnedRoute !== null && member.route === pinnedRoute) {
            pinnedFailedStatus = upstream.status
          }
          logger.warn?.(`workbuddy pool: ${member.name} 返回 ${upstream.status}，${order.length > 1 ? '换下一个账号' : '无备用账号'}`)
          continue
        }
        if (pinnedRoute !== null && member.route !== pinnedRoute && (pinnedFailedStatus !== 0 || plan.pinnedSkippedByCooldown)) {
          const reasonStatus = pinnedFailedStatus || health.get(pinnedRoute)?.lastStatus || 0
          fallback = {
            count: fallback.count + 1,
            at: now(),
            lastStatus: reasonStatus,
            altRoute: member.route,
            altName: member.name,
          }
        }
        logger.info?.(`workbuddy pool: ${member.name} 承接 ${model || 'unknown'}`)
        const contentType = upstream.headers.get('content-type') ?? 'text/event-stream'
        const parser = createResponseUsageParser(contentType)
        response.writeHead(upstream.status, {
          'content-type': contentType,
          'cache-control': 'no-store',
          'x-workbuddy-account': encodeURIComponent(member.name),
        })
        if (upstream.body === null) {
          response.end()
          if (upstream.status >= 200 && upstream.status < 300) {
            try {
              onUsage?.({ route: member.route, uid: member.uid, name: member.name, model, usage: null, at: now() })
            } catch {
              // ignore observer error
            }
          }
          return
        }
        const reader = upstream.body.getReader()
        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (value) {
              const buf = Buffer.from(value)
              response.write(buf)
              try {
                parser.push(buf)
              } catch {
                // never break stream on usage parse failure
              }
            }
          }
        } catch (error) {
          logger.warn?.(`workbuddy pool: 上游流中断（${error?.message ?? error}）`)
        }
        response.end()
        if (upstream.status >= 200 && upstream.status < 300) {
          try {
            const parsed = parser.finish()
            onUsage?.({
              route: member.route,
              uid: member.uid,
              name: member.name,
              model: model || parsed.model || 'unknown',
              usage: parsed.usage,
              at: now(),
            })
          } catch {
            // ignore observer error
          }
        }
        return
      } catch (error) {
        attemptedStatuses.push(0)
        lastFailure = { status: 0, text: String(error?.message ?? error), member }
        record(member.route, 0)
        if (pinnedRoute !== null && member.route === pinnedRoute) {
          pinnedFailedStatus = 0
        }
        logger.warn?.(`workbuddy pool: ${member.name} 连接失败（${error?.message ?? error}），换下一个账号`)
      }
    }

    const allAuthFailed = attemptedStatuses.length > 0 && attemptedStatuses.every((s) => s === 401 || s === 403)
    if (allAuthFailed) {
      response.writeHead(401, { 'content-type': 'application/json' })
      response.end(
        JSON.stringify({
          error: pinConfig.pinOnly
            ? '固定账号返回 401/403（已开启“只盯此号”，登录态已失效，请重新导入或登录）'
            : '账号池里所有账号均返回 401/403，登录态已失效，请重新导入或登录',
          detail: lastFailure?.text ?? '',
          status: lastFailure?.status ?? 401,
        }),
      )
      return
    }

    response.writeHead(502, { 'content-type': 'application/json' })
    response.end(
      JSON.stringify({
        error: pinConfig.pinOnly ? '固定账号请求失败（已开启“只盯此号”，未切备用号）' : '账号池里所有账号都失败了',
        detail: lastFailure?.text ?? '',
        status: lastFailure?.status ?? 0,
      }),
    )
  })

  return new Promise((resolve, reject) => {
    const wanted = Number(options.port) || 0
    const view = (port, reused) => ({
      url: `http://127.0.0.1:${port}/v2`,
      port,
      reused,
      refresh,
      clearCooldown,
      setObservers: (observers = {}) => {
        if ('onBeforeRequest' in observers) {
          onBeforeRequest = typeof observers.onBeforeRequest === 'function' ? observers.onBeforeRequest : null
        }
        if ('onUsage' in observers) {
          onUsage = typeof observers.onUsage === 'function' ? observers.onUsage : null
        }
        if ('onAuthFailed' in observers) {
          onAuthFailed = typeof observers.onAuthFailed === 'function' ? observers.onAuthFailed : null
        }
        if ('isFreeModel' in observers) {
          isFreeModelFn = typeof observers.isFreeModel === 'function' ? observers.isFreeModel : () => false
        }
      },
      fallbackInfo: () => ({ ...fallback }),
      healthOf: (route) => {
        const row = health.get(route)
        if (!row) return null
        const stamp = now()
        const cooling = row.cooldownUntil > stamp
        const activeModelCooldowns = {}
        if (row.modelCooldowns && typeof row.modelCooldowns === 'object') {
          for (const [m, until] of Object.entries(row.modelCooldowns)) {
            if (until > stamp) activeModelCooldowns[m] = until
          }
        }
        return {
          hits: row.hits,
          fail: row.fail,
          lastStatus: row.lastStatus,
          lastAt: row.lastUsedAt || null,
          cooling,
          cooldownUntil: cooling ? row.cooldownUntil : null,
          modelCooldowns: activeModelCooldowns,
        }
      },
      stats: () => ({
        port,
        reused,
        fallback: { ...fallback },
        members: members.map((member) => ({
          route: member.route,
          name: member.name,
          hits: health.get(member.route)?.hits ?? 0,
          fail: health.get(member.route)?.fail ?? 0,
          lastStatus: health.get(member.route)?.lastStatus ?? 0,
          cooling: (health.get(member.route)?.cooldownUntil ?? 0) > now(),
        })),
      }),
      dispose: () =>
        new Promise((done) => {
          if (reused) return done()
          server.close(() => done())
          try {
            server.closeAllConnections?.()
          } catch {
            // ignore on older Node
          }
        }),
    })

    server.once('error', async (error) => {
      if (error?.code === 'EADDRINUSE' && wanted !== 0) {
        try {
          const probe = await fetch(`http://127.0.0.1:${wanted}/v2/health`, { signal: AbortSignal.timeout(1500) })
          const info = await probe.json()
          if (probe.ok && info?.ok === true) {
            logger.info?.(`workbuddy pool: 复用已在运行的池 http://127.0.0.1:${wanted}/v2`)
            resolve({ ...view(wanted, true), stats: () => ({ port: wanted, reused: true, members: info.members ?? [] }) })
            return
          }
        } catch {
          // port occupied by another process
        }
      }
      reject(error)
    })

    server.listen(wanted, '127.0.0.1', () => {
      const port = server.address().port
      refresh()
      logger.info?.(`workbuddy pool: 监听 http://127.0.0.1:${port}/v2（${members.length} 个账号）`)
      resolve(view(port, false))
    })
  })
}
