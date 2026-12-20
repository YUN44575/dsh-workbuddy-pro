/**
 * WorkBuddy 浏览器登录流：申请登录链接 → 轮询 accessToken → 拉取账号信息并落盘。
 */
import { createHash } from 'node:crypto'

import { DEFAULT_BASE_URL, readStore, snapshotAccounts, writeStore } from './store.js'

const WB_AUTH_ORIGIN = 'https://www.workbuddy.cn'
const WB_AUTH_PREFIX = '/v2/plugin'
const LOGIN_UA = 'WorkBuddy/5.13.2 WorkBuddy/5.13.2'
const WB_LOGIN_PENDING_CODE = 11217
const WB_LOGIN_TIMEOUT_MS = 300_000
const WB_LOGIN_POLL_MIN_MS = 1_000
const WB_LOGIN_REQUEST_TIMEOUT_MS = 20_000

function loginApiHeaders() {
  return {
    accept: 'application/json, text/plain, */*',
    'x-domain': 'www.workbuddy.cn',
    'user-agent': LOGIN_UA,
  }
}

function loginNoAuthHeaders() {
  return {
    ...loginApiHeaders(),
    'content-type': 'application/json',
    'x-no-authorization': 'true',
    'x-no-user-id': 'true',
    'x-no-enterprise-id': 'true',
    'x-no-department-info': 'true',
  }
}

function loginBearerHeaders(token) {
  return {
    ...loginApiHeaders(),
    authorization: `Bearer ${token}`,
    'x-no-user-id': 'true',
    'x-no-enterprise-id': 'true',
    'x-no-department-info': 'true',
  }
}

async function requestLoginJson(url, init) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(WB_LOGIN_REQUEST_TIMEOUT_MS) })
  const text = await response.text().catch(() => '')
  let body = null
  try {
    body = text === '' ? null : JSON.parse(text)
  } catch {
    body = null
  }
  return { status: response.status, body, text }
}

function loginErrorText(result) {
  if (result === null || result === undefined) return '没有响应'
  const body = result.body
  if (body !== null && typeof body === 'object') {
    const code = body.code !== undefined ? `code=${body.code}` : ''
    const msg = typeof body.msg === 'string' && body.msg !== '' ? body.msg.slice(0, 160) : ''
    if (code !== '' || msg !== '') return `HTTP ${result.status}${code !== '' ? ` ${code}` : ''}${msg !== '' ? ` ${msg}` : ''}`
  }
  return `HTTP ${result.status}`
}

function isWorkbuddyLoginUrl(value) {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:') return false
    return url.hostname === 'workbuddy.cn' || url.hostname.endsWith('.workbuddy.cn')
  } catch {
    return false
  }
}

function readJwtUid(token) {
  try {
    const part = token.split('.')[1]
    if (typeof part !== 'string' || part === '') return null
    const payload = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))
    const value = payload?.sub ?? payload?.uid ?? payload?.userId
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
  } catch {
    return null
  }
}

function accountField(account, keys) {
  for (const key of keys) {
    const value = account?.[key]
    if (typeof value === 'string' && value.trim() !== '') return value.trim()
  }
  return null
}

/** 合并登录得到的账号：已有 uid 就更新 token 并保留原 id/route。 */
export function saveLoginAccount(accountInfo, token) {
  const uid = accountField(accountInfo, ['uid', 'userId', 'user_id'])
  if (uid === null) throw new Error('登录账号缺少 uid')

  const store = readStore()
  const name = accountField(accountInfo, ['nickname', 'name', 'displayName', 'display_name', 'email', 'username'])
  const enterpriseId =
    accountField(accountInfo, ['enterpriseId', 'enterprise_id', 'tenantId']) ?? accountField(accountInfo?.enterprise, ['id'])
  const type = accountField(accountInfo, ['type', 'accountType', 'product'])
  let record = store.accounts.find((item) => item !== null && typeof item === 'object' && String(item.uid ?? '') === uid)
  const created = record === undefined

  if (record === undefined) {
    const digest = createHash('sha256').update(`${token}|${uid}`).digest('hex').slice(0, 8)
    record = {
      id: digest,
      route: `wb-${digest}`,
      credentialRef: `WORKBUDDY_WB_${digest.toUpperCase()}_API_KEY`,
      name: name ?? `WorkBuddy ${store.accounts.length + 1}`,
      token,
      uid,
      enterpriseId,
      product: type ?? (enterpriseId === null ? 'personal' : 'enterprise'),
      baseURL: DEFAULT_BASE_URL,
      modelFilter: null,
      createdAt: Date.now(),
      lastTest: null,
    }
    store.accounts.push(record)
  } else {
    const digest = createHash('sha256').update(`${token}|${uid}`).digest('hex').slice(0, 8)
    record.token = token
    record.lastTest = null
    record.lastBalance = null
    if (name !== null) record.name = name
    if (enterpriseId !== null) record.enterpriseId = enterpriseId
    record.product =
      type ??
      (typeof record.product === 'string' && record.product !== ''
        ? record.product
        : enterpriseId === null
          ? 'personal'
          : 'enterprise')
    if (typeof record.id !== 'string' || record.id === '') record.id = digest
    if (typeof record.route !== 'string' || record.route === '') record.route = `wb-${record.id}`
    if (typeof record.credentialRef !== 'string' || record.credentialRef === '') {
      record.credentialRef = `WORKBUDDY_WB_${record.id.toUpperCase()}_API_KEY`
    }
    if (typeof record.baseURL !== 'string' || record.baseURL === '') record.baseURL = DEFAULT_BASE_URL
  }

  snapshotAccounts('before-login')
  writeStore(store)
  return { record, created }
}

async function fetchLoginAccount(session) {
  const headers = loginBearerHeaders(session.token)
  const primary = await requestLoginJson(
    `${WB_AUTH_ORIGIN}${WB_AUTH_PREFIX}/login/account?state=${encodeURIComponent(session.state)}`,
    { headers },
  )
  if (primary.status === 200 && primary.body !== null && primary.body.code === 0) {
    const data = primary.body.data
    const candidate =
      data !== null && typeof data === 'object' && data.account !== null && typeof data.account === 'object'
        ? data.account
        : data
    if (accountField(candidate, ['uid', 'userId', 'user_id']) !== null) return candidate
  }
  const list = await requestLoginJson(`${WB_AUTH_ORIGIN}${WB_AUTH_PREFIX}/accounts`, { headers })
  if (list.status === 200 && list.body !== null && list.body.code === 0) {
    const data = list.body.data ?? {}
    const all = []
    for (const group of [data.accounts, data.allAccounts]) {
      if (!Array.isArray(group)) continue
      for (const item of group) if (item !== null && typeof item === 'object' && !all.includes(item)) all.push(item)
    }
    const uid = readJwtUid(session.token)
    const candidate =
      (uid === null ? undefined : all.find((item) => String(item.uid ?? '') === uid)) ??
      all.find((item) => item.lastLogin === true) ??
      (all.length === 1 ? all[0] : undefined)
    if (candidate !== undefined && accountField(candidate, ['uid', 'userId', 'user_id']) !== null) return candidate
  }
  const primaryFailed = !(primary.status === 200 && primary.body?.code === 0)
  throw new Error(`读取登录账号信息失败：${loginErrorText(primaryFailed ? primary : list)}`)
}

export function createLoginManager({ onSaved } = {}) {
  let loginSession = null
  let loginPollPromise = null

  async function start() {
    const result = await requestLoginJson(
      `${WB_AUTH_ORIGIN}${WB_AUTH_PREFIX}/auth/state?platform=workbuddy`,
      { method: 'POST', headers: loginNoAuthHeaders(), body: '{}' },
    )
    const state = typeof result.body?.data?.state === 'string' ? result.body.data.state.trim() : ''
    let authUrl = typeof result.body?.data?.authUrl === 'string' ? result.body.data.authUrl : ''
    if (result.status !== 200 || result.body === null || result.body.code !== 0) {
      throw new Error(`启动登录失败：${loginErrorText(result)}`)
    }
    if (state === '' || !isWorkbuddyLoginUrl(authUrl)) {
      throw new Error('WorkBuddy 返回的登录地址无效')
    }
    const url = new URL(authUrl)
    url.searchParams.set('force_login', '1')
    authUrl = url.toString()
    loginSession = {
      state,
      authUrl,
      startedAt: Date.now(),
      lastPollAt: 0,
      lastResult: null,
      token: null,
      accountFailures: 0,
    }
    return { authUrl }
  }

  async function pollOnce() {
    const session = loginSession
    if (session === null) return { status: 'idle' }
    const now = Date.now()
    if (now - session.startedAt > WB_LOGIN_TIMEOUT_MS) {
      loginSession = null
      return { status: 'expired' }
    }
    if (now - session.lastPollAt < WB_LOGIN_POLL_MIN_MS && session.lastResult !== null) return session.lastResult
    session.lastPollAt = now

    if (session.token === null) {
      let tokenResult
      try {
        tokenResult = await requestLoginJson(
          `${WB_AUTH_ORIGIN}${WB_AUTH_PREFIX}/auth/token?state=${encodeURIComponent(session.state)}`,
          { headers: loginNoAuthHeaders() },
        )
      } catch (error) {
        if (loginSession !== session) return { status: 'idle' }
        session.lastResult = { status: 'waiting', authUrl: session.authUrl, message: `等待登录（${error?.message ?? error}）` }
        return session.lastResult
      }
      if (loginSession !== session) return { status: 'idle' }
      if (
        tokenResult.status === 200 &&
        tokenResult.body !== null &&
        tokenResult.body.code === 0 &&
        typeof tokenResult.body.data?.accessToken === 'string' &&
        tokenResult.body.data.accessToken !== ''
      ) {
        session.token = tokenResult.body.data.accessToken
      } else if (tokenResult.body !== null && tokenResult.body.code === WB_LOGIN_PENDING_CODE) {
        session.lastResult = { status: 'waiting', authUrl: session.authUrl }
        return session.lastResult
      } else {
        loginSession = null
        return { status: 'failed', message: `登录失败：${loginErrorText(tokenResult)}` }
      }
    }

    try {
      const account = await fetchLoginAccount(session)
      if (loginSession !== session) return { status: 'idle' }
      const saved = saveLoginAccount(account, session.token)
      const hookResult = (await onSaved?.(saved)) || {}
      loginSession = null
      return {
        status: 'success',
        account: {
          name: saved.record.name,
          uid: saved.record.uid,
          route: saved.record.route,
          created: saved.created,
        },
        pinned: hookResult.pinned !== false,
        pinError: hookResult.pinError ?? null,
      }
    } catch (error) {
      if (loginSession !== session) return { status: 'idle' }
      session.accountFailures += 1
      if (session.accountFailures >= 15) {
        loginSession = null
        return { status: 'failed', message: String(error?.message ?? error) }
      }
      session.lastResult = {
        status: 'waiting',
        authUrl: session.authUrl,
        message: `正在确认账号信息：${error?.message ?? error}`,
      }
      return session.lastResult
    }
  }

  function poll() {
    if (loginSession === null) return Promise.resolve({ status: 'idle' })
    if (loginPollPromise !== null) return loginPollPromise
    loginPollPromise = pollOnce().finally(() => {
      loginPollPromise = null
    })
    return loginPollPromise
  }

  function cancel() {
    loginSession = null
  }

  return { start, poll, cancel }
}
