/**
 * WorkBuddy 每日签到：本地今日缓存去重 + 单账号顺序错峰请求 + JSONL 日志。
 */
import fs from 'node:fs'
import path from 'node:path'

import { checkinLogFile } from './store.js'

const CHECKIN_ORIGIN = 'https://www.workbuddy.cn'
const CHECKIN_STATUS_PATH = '/v2/billing/meter/checkin-activity-status'
const CHECKIN_CLAIM_PATH = '/v2/billing/meter/daily-checkin'
const CHECKIN_UA = 'WorkBuddy/5.13.2 WorkBuddy/5.13.2'
const STATUS_TIMEOUT_MS = 10_000
const CLAIM_TIMEOUT_MS = 20_000

function round2(value) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.round(number * 100) / 100 : null
}

function toCount(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

export function formatTime(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export function todayDateKey(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * 从本地 checkin-log.jsonl 读取「今天」各 uid 的最新签到状态（纯本地，不发上游请求）。
 */
export function readTodayCheckinCache(today = todayDateKey()) {
  const byUid = new Map()
  try {
    const file = checkinLogFile()
    if (!fs.existsSync(file)) return byUid
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
    for (const line of lines) {
      if (!line.trim()) continue
      let row
      try {
        row = JSON.parse(line)
      } catch {
        continue
      }
      if (!row || typeof row !== 'object') continue
      const uid = typeof row.uid === 'string' ? row.uid.trim() : ''
      const time = typeof row.time === 'string' ? row.time : ''
      if (uid === '' || !time.startsWith(today)) continue
      const action = typeof row.action === 'string' ? row.action : ''
      const statusOk = action === 'claimed' || action === 'already' || action === 'inactive'
      const prev = byUid.get(uid)
      const parsedAt = Date.parse(time.replace(' ', 'T')) || Date.now()
      const claimedAt = action === 'claimed' ? parsedAt : (prev?.claimedAt ?? null)
      byUid.set(uid, {
        ok: statusOk,
        needsLogin: row.needsLogin === true,
        active: action !== 'inactive',
        todayCheckedIn: row.todayCheckedIn === true || action === 'claimed' || action === 'already',
        credit: round2(row.credit),
        totalCredits: round2(row.totalCredits),
        streakDays: toCount(row.streakDays),
        message: statusOk ? '' : typeof row.message === 'string' ? row.message : '',
        checkedAt: parsedAt,
        claimedAt,
        cached: true,
      })
    }
  } catch {
    // ignore read failure
  }
  return byUid
}

function checkinHeaders(account) {
  const headers = {
    accept: 'application/json',
    'content-type': 'application/json',
    authorization: `Bearer ${account.token}`,
    'x-domain': 'www.workbuddy.cn',
    'user-agent': CHECKIN_UA,
  }
  if (account.uid !== null && account.uid !== undefined && String(account.uid) !== '') headers['x-user-id'] = String(account.uid)
  if (account.enterpriseId !== null && account.enterpriseId !== undefined && String(account.enterpriseId) !== '') {
    headers['x-enterprise-id'] = String(account.enterpriseId)
    headers['x-tenant-id'] = String(account.enterpriseId)
  }
  return headers
}

async function checkinRequest(account, pathname, timeoutMs) {
  const response = await fetch(`${CHECKIN_ORIGIN}${pathname}`, {
    method: 'POST',
    headers: checkinHeaders(account),
    body: '{}',
    signal: AbortSignal.timeout(timeoutMs),
  })
  const text = await response.text().catch(() => '')
  let body = null
  try {
    body = JSON.parse(text)
  } catch {
    body = null
  }
  return { status: response.status, body }
}

function failureDetail(status, body, text) {
  const code = body && body.code !== undefined ? ` code=${body.code}` : ''
  const message =
    body && typeof body.msg === 'string' && body.msg !== ''
      ? ` msg=${body.msg.slice(0, 160)}`
      : text
        ? ` ${String(text).slice(0, 160)}`
        : ''
  return `HTTP ${status}${code}${message}`
}

export async function queryCheckin(account) {
  const checkedAt = Date.now()
  if (
    typeof account?.token !== 'string' ||
    account.token === '' ||
    account.uid === null ||
    account.uid === undefined ||
    String(account.uid) === ''
  ) {
    return { ok: false, needsLogin: false, message: '缺少访问凭据（token 或 uid）', checkedAt }
  }
  try {
    const result = await checkinRequest(account, CHECKIN_STATUS_PATH, STATUS_TIMEOUT_MS)
    if (result.status === 401 || result.status === 403) {
      return { ok: false, needsLogin: true, message: `HTTP ${result.status} 鉴权失败，需要重新登录该账号`, checkedAt }
    }
    const body = result.body
    const data = body?.data
    if (result.status !== 200 || body === null || body.code !== 0 || data === null || typeof data !== 'object') {
      return { ok: false, needsLogin: false, message: `查询签到状态失败：${failureDetail(result.status, body, '')}`, checkedAt }
    }
    return {
      ok: true,
      needsLogin: false,
      active: data.active !== false,
      todayCheckedIn: data.today_checked_in === true,
      credit: round2(data.today_credit),
      totalCredits: round2(data.total_credits),
      streakDays: toCount(data.streak_days),
      message: '',
      checkedAt,
    }
  } catch (error) {
    return { ok: false, needsLogin: false, message: `查询签到状态失败：${error?.message ?? error}`, checkedAt }
  }
}

export async function checkinAccount(account) {
  const result = {
    time: formatTime(new Date()),
    uid: account.uid !== null && account.uid !== undefined ? String(account.uid) : '',
    name: typeof account.name === 'string' ? account.name : '',
    action: 'error',
    ok: false,
    needsLogin: false,
    todayCheckedIn: null,
    credit: null,
    totalCredits: null,
    streakDays: null,
    message: '',
  }
  if (
    typeof account.token !== 'string' ||
    account.token === '' ||
    account.uid === null ||
    account.uid === undefined ||
    String(account.uid) === ''
  ) {
    result.message = '缺少访问凭据（token 或 uid）'
    return result
  }
  try {
    const status = await checkinRequest(account, CHECKIN_STATUS_PATH, STATUS_TIMEOUT_MS)
    if (status.status === 401 || status.status === 403) {
      result.needsLogin = true
      result.message = `HTTP ${status.status} 鉴权失败，需要重新登录该账号`
      return result
    }
    const body = status.body
    const data = body?.data
    if (status.status !== 200 || body === null || body.code !== 0 || data === null || typeof data !== 'object') {
      result.message = `查询签到状态失败：${failureDetail(status.status, body, '')}`
      return result
    }
    result.todayCheckedIn = data.today_checked_in === true
    result.credit = round2(data.today_credit)
    result.totalCredits = round2(data.total_credits)
    result.streakDays = toCount(data.streak_days)

    if (data.active === false) {
      result.action = 'inactive'
      result.ok = true
      result.message = '签到活动当前未开启'
      return result
    }
    if (data.today_checked_in === true) {
      result.action = 'already'
      result.ok = true
      result.message = `今日已签到（连续 ${result.streakDays ?? 0} 天）`
      return result
    }

    const claim = await checkinRequest(account, CHECKIN_CLAIM_PATH, CLAIM_TIMEOUT_MS)
    if (claim.status === 401 || claim.status === 403) {
      result.needsLogin = true
      result.message = `领取时 HTTP ${claim.status} 鉴权失败，需要重新登录该账号`
      return result
    }
    if (claim.status !== 200 || claim.body === null || claim.body.code !== 0) {
      result.message = `领取失败：${failureDetail(claim.status, claim.body, '')}`
      return result
    }

    const after = await checkinRequest(account, CHECKIN_STATUS_PATH, STATUS_TIMEOUT_MS)
    if (
      after.status === 200 &&
      after.body !== null &&
      after.body.code === 0 &&
      after.body.data !== null &&
      typeof after.body.data === 'object'
    ) {
      const fresh = after.body.data
      result.todayCheckedIn = fresh.today_checked_in === true
      result.totalCredits = round2(fresh.total_credits)
      result.streakDays = toCount(fresh.streak_days)
      if (fresh.today_credit !== null && fresh.today_credit !== undefined) result.credit = round2(fresh.today_credit)
    }
    if (result.todayCheckedIn === true) {
      result.action = 'claimed'
      result.ok = true
      result.message = `签到成功，今日 +${result.credit} 积分（连续 ${result.streakDays} 天）`
    } else {
      result.action = 'claim-unconfirmed'
      result.message = '领取接口返回成功，但复查状态仍未显示今日已签到，请人工确认'
    }
  } catch (error) {
    result.message = `异常：${error?.message ?? error}`
  }
  return result
}

export function appendCheckinLog(result) {
  try {
    fs.mkdirSync(path.dirname(checkinLogFile()), { recursive: true })
    fs.appendFileSync(checkinLogFile(), `${JSON.stringify(result)}\n`, { encoding: 'utf8' })
  } catch {
    // ignore log failure
  }
}
