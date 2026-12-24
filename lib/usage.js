/**
 * 本次开启 DSH 的 WorkBuddy 模型用量统计、积分实扣/分摊计算与 30 天过往记录持久化。
 *
 * 设计要点：
 *   - 0 额外上游请求：由 pool.js 旁路解析流式/非流式响应末尾的 usage 字段；
 *   - 账号实扣总积分：启动基线余额 + 期间签到增量 - 当前对齐余额；
 *   - 模型积分归属：单付费模型 = 100% 实扣；多付费模型按「有效 token × 模型倍率」权重分摊并严格配平；
 *   - 持久化：仅在本次开启实际产生调用时，防抖 upsert 写入 ~/.dsh/workbuddy/usage-history.jsonl，自动清理 30 天前记录。
 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { readTodayCheckinCache } from './checkin.js'
import { usageHistoryFile } from './store.js'

const RETENTION_MS = 30 * 24 * 3600 * 1000
const MAX_SSE_LINE_CHARS = 65_536

export function round2(value) {
  return Math.round((Number(value) || 0) * 100) / 100
}

export function dateKeyOf(ms = Date.now()) {
  const date = new Date(ms)
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** 解析模型目录中的 credits 倍率字符串（如 "x0.11" -> 0.11；"" -> null）。 */
export function parseCreditsRate(creditsText) {
  if (typeof creditsText === 'number' && Number.isFinite(creditsText) && creditsText >= 0) return creditsText
  if (typeof creditsText !== 'string') return null
  const m = /x?\s*(\d+(?:\.\d+)?)/i.exec(creditsText.trim())
  if (!m) return null
  const num = Number(m[1])
  return Number.isFinite(num) && num >= 0 ? num : null
}

/** 归一化 OpenAI / DeepSeek / Anthropic 风格的 usage 对象。 */
export function normalizeUsage(raw) {
  if (!raw || typeof raw !== 'object') return null
  const toInt = (v) => {
    const n = Number(v)
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0
  }
  const hasPrompt = raw.prompt_tokens !== undefined || raw.input_tokens !== undefined || raw.inputTokens !== undefined
  const hasCompletion = raw.completion_tokens !== undefined || raw.output_tokens !== undefined || raw.outputTokens !== undefined
  const hasTotal = raw.total_tokens !== undefined || raw.totalTokens !== undefined
  if (!hasPrompt && !hasCompletion && !hasTotal) return null

  const cacheRead = toInt(
    raw.prompt_tokens_details?.cached_tokens ??
      raw.prompt_cache_hit_tokens ??
      raw.cache_read_input_tokens ??
      raw.cacheReadTokens ??
      raw.cacheRead,
  )
  const cacheWrite = toInt(
    raw.cache_creation_input_tokens ?? raw.cacheWriteTokens ?? raw.cacheWrite ?? raw.prompt_tokens_details?.cache_creation_tokens,
  )
  const outputTokens = toInt(raw.completion_tokens ?? raw.output_tokens ?? raw.outputTokens ?? raw.output)

  let inputTokens = 0
  if (raw.prompt_tokens !== undefined) {
    // OpenAI / DeepSeek chat completions: prompt_tokens 包含 cached_tokens
    inputTokens = Math.max(0, toInt(raw.prompt_tokens) - cacheRead)
  } else if (raw.input_tokens !== undefined) {
    // Anthropic / Responses 风格：input_tokens 通常不含 cache_read，但如果明确大于 total 则做保护
    inputTokens = toInt(raw.input_tokens)
  } else if (raw.inputTokens !== undefined) {
    inputTokens = toInt(raw.inputTokens)
  }

  const summed = inputTokens + cacheRead + cacheWrite + outputTokens
  const reportedTotal = toInt(raw.total_tokens ?? raw.totalTokens)
  const totalTokens = reportedTotal > 0 ? Math.max(reportedTotal, summed) : summed
  return { inputTokens, cacheReadTokens: cacheRead, cacheWriteTokens: cacheWrite, outputTokens, totalTokens }
}

/**
 * 轻量旁路解析器：从 SSE 文本流或完整 JSON 响应中提取最后的 usage 与实际模型名，
 * 不阻塞透传，单行超 64KB 自动丢弃避免图片/长文本占内存。
 */
export function createResponseUsageParser(contentType = '') {
  const isJson = /application\/json/i.test(String(contentType))
  let buf = ''
  let overflow = false
  let lastUsage = null
  let lastModel = ''

  function inspectObject(obj) {
    if (!obj || typeof obj !== 'object') return
    if (typeof obj.model === 'string' && obj.model.trim() !== '') lastModel = obj.model.trim()
    const u = normalizeUsage(obj.usage ?? obj.x_groq?.usage ?? obj.response?.usage)
    if (u) lastUsage = u
  }

  function processLine(line) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed === 'data: [DONE]' || trimmed === '[DONE]') return
    const payload = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed
    if (payload === '' || payload === '[DONE]' || payload[0] !== '{') return
    if (!payload.includes('"usage"') && !payload.includes('"prompt_tokens"') && !payload.includes('"total_tokens"')) return
    try {
      inspectObject(JSON.parse(payload))
    } catch {
      // ignore partial or malformed chunk
    }
  }

  return {
    push(chunk) {
      if (!chunk) return
      const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
      if (isJson) {
        if (buf.length < MAX_SSE_LINE_CHARS) buf += text
        return
      }
      for (let i = 0; i < text.length; i += 1) {
        const ch = text[i]
        if (ch === '\n') {
          if (!overflow && buf.length > 0) processLine(buf)
          buf = ''
          overflow = false
        } else if (!overflow) {
          if (buf.length >= MAX_SSE_LINE_CHARS) {
            buf = ''
            overflow = true
          } else {
            buf += ch
          }
        }
      }
    },
    finish() {
      if (isJson) {
        if (buf.trim() !== '') {
          try {
            inspectObject(JSON.parse(buf))
          } catch {
            // ignore invalid JSON
          }
        }
      } else if (!overflow && buf.trim() !== '') {
        processLine(buf)
      }
      return { usage: lastUsage, model: lastModel }
    },
  }
}

/** 计算单个模型用于分摊积分的权重（未命中输入 1.0 + 缓存读 0.1 + 输出 4.0）× 倍率。 */
function creditWeight(entry, rate) {
  const effectiveRate = rate === null ? 0.3 : rate
  if (effectiveRate <= 0) return 0
  const weightedTokens =
    (entry.inputTokens || 0) * 1.0 +
    (entry.cacheWriteTokens || 0) * 1.25 +
    (entry.cacheReadTokens || 0) * 0.1 +
    (entry.outputTokens || 0) * 4.0
  // 若上游某次没返回 usage，退化按调用次数给基础权重
  const basis = weightedTokens > 0 ? weightedTokens : (entry.calls || 0) * 1000
  return basis * effectiveRate
}

/** 将各账号实扣积分按模型权重分摊回每个模型，保证单付费模型 = 100% 实扣、多模型严格配平。 */
export function allocateModelCredits(modelRows, accountRows) {
  const byModel = new Map()
  for (const row of modelRows) {
    byModel.set(row.model, {
      ...row,
      allocatedCredits: 0,
      exact: true,
      hasCreditData: false,
    })
  }

  for (const acc of accountRows) {
    if (typeof acc.spentCredits !== 'number' || !Number.isFinite(acc.spentCredits)) continue
    const spent = Math.max(0, round2(acc.spentCredits))
    // 找出本账号实际调用过的模型切片
    const participants = []
    for (const row of modelRows) {
      const slice = row.byAccount?.[acc.route]
      if (!slice || slice.calls <= 0) continue
      const weight = creditWeight(slice, row.creditsRate)
      participants.push({ model: row.model, rate: row.creditsRate, weight })
    }
    if (participants.length === 0) continue

    const paid = participants.filter((p) => p.weight > 0)
    if (paid.length === 0) {
      for (const p of participants) {
        const target = byModel.get(p.model)
        if (target) target.hasCreditData = true
      }
      continue
    }

    if (paid.length === 1) {
      const target = byModel.get(paid[0].model)
      if (target) {
        target.allocatedCredits = round2(target.allocatedCredits + spent)
        target.hasCreditData = true
      }
      for (const p of participants) {
        if (p.weight === 0) {
          const freeTarget = byModel.get(p.model)
          if (freeTarget) freeTarget.hasCreditData = true
        }
      }
      continue
    }

    // 多个付费模型：按权重分摊并把舍入尾差归到最大权重模型，保证加总严格等于实扣
    const totalWeight = paid.reduce((sum, p) => sum + p.weight, 0)
    let distributed = 0
    let maxIdx = 0
    const shares = paid.map((p, idx) => {
      if (p.weight > paid[maxIdx].weight) maxIdx = idx
      const share = round2((spent * p.weight) / totalWeight)
      distributed = round2(distributed + share)
      return share
    })
    const remainder = round2(spent - distributed)
    if (remainder !== 0) shares[maxIdx] = round2(Math.max(0, shares[maxIdx] + remainder))

    paid.forEach((p, idx) => {
      const target = byModel.get(p.model)
      if (target) {
        target.allocatedCredits = round2(target.allocatedCredits + shares[idx])
        target.exact = false
        target.hasCreditData = true
      }
    })
    for (const p of participants) {
      if (p.weight === 0) {
        const freeTarget = byModel.get(p.model)
        if (freeTarget) freeTarget.hasCreditData = true
      }
    }
  }

  return [...byModel.values()].sort((a, b) => {
    if (b.allocatedCredits !== a.allocatedCredits) return b.allocatedCredits - a.allocatedCredits
    if (b.totalTokens !== a.totalTokens) return b.totalTokens - a.totalTokens
    return b.calls - a.calls
  })
}

export function readUsageHistory(file = usageHistoryFile()) {
  try {
    if (!fs.existsSync(file)) return []
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
    const rows = []
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed) continue
      try {
        const parsed = JSON.parse(trimmed)
        if (parsed && typeof parsed === 'object' && typeof parsed.runId === 'string') {
          rows.push(parsed)
        }
      } catch {
        // ignore broken line
      }
    }
    return rows
  } catch {
    return []
  }
}

export function writeUsageHistory(rows, file = usageHistoryFile(), nowMs = Date.now()) {
  const cutoff = nowMs - RETENTION_MS
  const dedup = new Map()
  for (const row of rows) {
    if (!row || typeof row.runId !== 'string') continue
    const ts = Number(row.lastUsedAt || row.startedAt) || 0
    if (ts > 0 && ts < cutoff) continue
    dedup.set(row.runId, row)
  }
  const kept = [...dedup.values()].sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0))
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const text = kept.map((row) => JSON.stringify(row)).join('\n') + (kept.length > 0 ? '\n' : '')
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 })
  try {
    fs.renameSync(tmp, file)
  } catch {
    try {
      fs.rmSync(tmp, { force: true })
    } catch {
      // ignore
    }
    fs.writeFileSync(file, text, { encoding: 'utf8', mode: 0o600 })
  }
  return kept
}

/** 按自然日合并多条启动记录。 */
export function aggregateByDay(runs) {
  const byDay = new Map()
  for (const run of runs) {
    if (!run || (run.calls || 0) <= 0) continue
    const day = typeof run.dateKey === 'string' && run.dateKey !== '' ? run.dateKey : dateKeyOf(run.startedAt || Date.now())
    let bucket = byDay.get(day)
    if (!bucket) {
      bucket = {
        dateKey: day,
        runCount: 0,
        hasBackfill: false,
        calls: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        spentCredits: 0,
        hasCreditData: false,
        unstatedCalls: 0,
        modelsMap: new Map(),
      }
      byDay.set(day, bucket)
    }
    const isBackfill = run.source === 'dsh-session-backfill' || String(run.runId || '').startsWith('backfill-')
    if (isBackfill) bucket.hasBackfill = true
    else bucket.runCount += 1
    bucket.calls += run.calls || 0
    bucket.inputTokens += run.inputTokens || 0
    bucket.cacheReadTokens += run.cacheReadTokens || 0
    bucket.cacheWriteTokens += run.cacheWriteTokens || 0
    bucket.outputTokens += run.outputTokens || 0
    bucket.totalTokens += run.totalTokens || 0
    const runModels = Array.isArray(run.models) ? run.models : []
    if (typeof run.spentCredits === 'number' && Number.isFinite(run.spentCredits) && run.hasCreditData !== false) {
      bucket.spentCredits = round2(bucket.spentCredits + run.spentCredits)
      bucket.hasCreditData = true
    } else if (runModels.length > 0) {
      const paidUnstated = runModels.reduce((sum, m) => sum + (m.creditsRate === 0 ? 0 : (m.calls || 0)), 0)
      if (paidUnstated > 0) {
        bucket.unstatedCalls += paidUnstated
      } else {
        // 全是 x0.00 免费模型，已知消耗为 0
        bucket.hasCreditData = true
      }
    } else {
      bucket.unstatedCalls += run.calls || 0
    }
    for (const m of runModels) {
      const prev = bucket.modelsMap.get(m.model) ?? {
        model: m.model,
        name: m.name || m.model,
        creditsText: m.creditsText || '',
        creditsRate: m.creditsRate ?? null,
        calls: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        allocatedCredits: 0,
        hasCreditData: false,
        unstatedCalls: 0,
        exact: true,
      }
      prev.calls += m.calls || 0
      prev.inputTokens += m.inputTokens || 0
      prev.cacheReadTokens += m.cacheReadTokens || 0
      prev.cacheWriteTokens += m.cacheWriteTokens || 0
      prev.outputTokens += m.outputTokens || 0
      prev.totalTokens += m.totalTokens || 0
      if (m.creditsRate === 0) {
        prev.hasCreditData = true
      } else if (m.hasCreditData) {
        prev.allocatedCredits = round2(prev.allocatedCredits + (m.allocatedCredits || 0))
        prev.hasCreditData = true
      } else {
        prev.unstatedCalls += m.calls || 0
      }
      if (m.exact === false) prev.exact = false
      bucket.modelsMap.set(m.model, prev)
    }
  }
  return [...byDay.values()]
    .map((b) => ({
      dateKey: b.dateKey,
      runCount: b.runCount,
      hasBackfill: b.hasBackfill,
      calls: b.calls,
      inputTokens: b.inputTokens,
      cacheReadTokens: b.cacheReadTokens,
      cacheWriteTokens: b.cacheWriteTokens,
      outputTokens: b.outputTokens,
      totalTokens: b.totalTokens,
      spentCredits: b.hasCreditData ? round2(b.spentCredits) : null,
      hasCreditData: b.hasCreditData,
      unstatedCalls: b.unstatedCalls,
      models: [...b.modelsMap.values()].sort((x, y) => {
        if (y.allocatedCredits !== x.allocatedCredits) return y.allocatedCredits - x.allocatedCredits
        return y.calls - x.calls
      }),
    }))
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey))
}

/**
 * 创建单次 DSH 启动周期的用量跟踪器。
 */
export function createUsageTracker(options = {}) {
  const getCatalog = typeof options.getCatalog === 'function' ? options.getCatalog : () => ({ models: [] })
  const historyFile = typeof options.historyFile === 'string' ? options.historyFile : null
  const logger = options.logger ?? console

  const startedAt = Number(options.startedAt) || Date.now()
  const runId = `${startedAt}-${process.pid}-${randomBytes(3).toString('hex')}`
  let lastUsedAt = null
  let totalCalls = 0
  const models = new Map()
  const accounts = new Map()
  let flushTimer = null
  let dirty = false

  function resolveFile() {
    return historyFile || usageHistoryFile()
  }

  function lookupModelMeta(modelId) {
    const list = getCatalog()?.models ?? []
    const found = list.find((item) => item?.id === modelId)
    return {
      name: found?.name || modelId || 'unknown',
      creditsText: typeof found?.credits === 'string' ? found.credits : '',
      creditsRate: parseCreditsRate(found?.credits),
    }
  }

  function ensureAccount(route, info = {}) {
    let row = accounts.get(route)
    if (!row) {
      row = {
        route,
        uid: info.uid ? String(info.uid) : null,
        name: typeof info.name === 'string' && info.name !== '' ? info.name : route,
        baselineRemain: null,
        baselineAt: null,
        baselineSource: null, // 'live' | 'cached'
        latestRemain: null,
        latestAt: null,
        checkinAdded: 0,
        externalCheckinDetected: false,
        calls: 0,
        totalTokens: 0,
        lastActivityAt: 0,
      }
      accounts.set(route, row)
    } else {
      if (info.uid) row.uid = String(info.uid)
      if (typeof info.name === 'string' && info.name !== '') row.name = info.name
    }
    return row
  }

  function scheduleFlush() {
    dirty = true
    if (flushTimer !== null) return
    flushTimer = setTimeout(() => {
      flushTimer = null
      flushNow()
    }, 2000)
    flushTimer.unref?.()
  }

  function recordCall({ route, uid, name, model, usage, at = Date.now() }) {
    const modelId = typeof model === 'string' && model.trim() !== '' ? model.trim() : 'unknown'
    const meta = lookupModelMeta(modelId)
    const u = usage ?? { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, totalTokens: 0 }

    totalCalls += 1
    lastUsedAt = Math.max(lastUsedAt || 0, at)

    let m = models.get(modelId)
    if (!m) {
      m = {
        model: modelId,
        name: meta.name,
        creditsText: meta.creditsText,
        creditsRate: meta.creditsRate,
        calls: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        lastUsedAt: at,
        byAccount: {},
      }
      models.set(modelId, m)
    }
    m.calls += 1
    m.inputTokens += u.inputTokens || 0
    m.cacheReadTokens += u.cacheReadTokens || 0
    m.cacheWriteTokens += u.cacheWriteTokens || 0
    m.outputTokens += u.outputTokens || 0
    m.totalTokens += u.totalTokens || 0
    m.lastUsedAt = Math.max(m.lastUsedAt || 0, at)

    if (typeof route === 'string' && route !== '') {
      const acc = ensureAccount(route, { uid, name })
      acc.calls += 1
      acc.totalTokens += u.totalTokens || 0
      acc.lastActivityAt = Math.max(acc.lastActivityAt || 0, at)

      const slice = m.byAccount[route] ?? {
        calls: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
      }
      slice.calls += 1
      slice.inputTokens += u.inputTokens || 0
      slice.cacheReadTokens += u.cacheReadTokens || 0
      slice.cacheWriteTokens += u.cacheWriteTokens || 0
      slice.outputTokens += u.outputTokens || 0
      slice.totalTokens += u.totalTokens || 0
      m.byAccount[route] = slice
    }

    scheduleFlush()
  }

  /**
   * 写入余额观测（source: 'live' | 'cached'）。
   * - 若尚未记录基线，写入基线；
   * - 若此前基线只是 cached 兜底，且本次是未发生调用前拿到的 live 余额，允许升级为更准的 live 基线。
   */
  function recordBalance(account, balance, source = 'live') {
    if (!account?.route || !balance || balance.ok !== true || typeof balance.remain !== 'number' || !Number.isFinite(balance.remain)) {
      return
    }
    const at = Number(balance.fetchedAt) || Date.now()
    const row = ensureAccount(account.route, { uid: account.uid, name: account.name })

    if (row.baselineRemain === null) {
      row.baselineRemain = balance.remain
      row.baselineAt = at
      row.baselineSource = source
    } else if (row.baselineSource === 'cached' && source === 'live' && row.calls === 0) {
      row.baselineRemain = balance.remain
      row.baselineAt = at
      row.baselineSource = 'live'
    }

    if (source === 'live' || row.latestRemain === null || at >= (row.latestAt || 0)) {
      row.latestRemain = balance.remain
      row.latestAt = at
    }

    if (totalCalls > 0) scheduleFlush()
  }

  function recordCheckin(route, credit) {
    const amount = Number(credit)
    if (!route || !Number.isFinite(amount) || amount <= 0) return
    const row = accounts.get(route)
    if (!row || row.baselineRemain === null) return
    row.checkinAdded = round2(row.checkinAdded + amount)
    if (totalCalls > 0) scheduleFlush()
  }

  function hasBaseline(route) {
    const row = accounts.get(route)
    return Boolean(row && row.baselineRemain !== null && row.baselineSource === 'live')
  }

  function lastActivityAt(route) {
    return accounts.get(route)?.lastActivityAt ?? 0
  }

  /** 若外部计划任务（如 wb-checkin.ps1）在基线之后完成了签到，自动识别避免负消耗。 */
  function detectExternalCheckinBonus(row) {
    if (row.checkinAdded > 0 || !row.uid || !row.baselineAt) return row.checkinAdded
    try {
      const today = readTodayCheckinCache()
      const hit = today.get(String(row.uid))
      if (hit && hit.ok === true && hit.todayCheckedIn === true && typeof hit.credit === 'number' && hit.credit > 0) {
        if (typeof hit.claimedAt === 'number' && hit.claimedAt > row.baselineAt) {
          return hit.credit
        }
      }
    } catch {
      // ignore checkin log read error
    }
    return 0
  }

  function buildCurrentSnapshot() {
    const accountRows = [...accounts.values()].map((row) => {
      const checkinBonus = Math.max(row.checkinAdded, detectExternalCheckinBonus(row))
      const hasBalances = row.baselineRemain !== null && row.latestRemain !== null
      let spentCredits = null
      let balanceIncreased = false
      if (hasBalances) {
        const rawDelta = row.baselineRemain + checkinBonus - row.latestRemain
        if (rawDelta < -0.01) {
          spentCredits = 0
          balanceIncreased = true
        } else {
          spentCredits = Math.max(0, round2(rawDelta))
        }
      }
      const pendingSync = row.calls > 0 && (row.latestAt === null || row.lastActivityAt > row.latestAt)
      return {
        route: row.route,
        uid: row.uid,
        name: row.name,
        calls: row.calls,
        totalTokens: row.totalTokens,
        baselineRemain: row.baselineRemain !== null ? round2(row.baselineRemain) : null,
        baselineAt: row.baselineAt,
        latestRemain: row.latestRemain !== null ? round2(row.latestRemain) : null,
        latestAt: row.latestAt,
        checkinBonus,
        spentCredits,
        balanceIncreased,
        pendingSync,
      }
    })

    const rawModels = [...models.values()]
    const allocatedModels = allocateModelCredits(rawModels, accountRows).map((m) => ({
      model: m.model,
      name: m.name,
      creditsText: m.creditsText,
      creditsRate: m.creditsRate,
      calls: m.calls,
      inputTokens: m.inputTokens,
      cacheReadTokens: m.cacheReadTokens,
      cacheWriteTokens: m.cacheWriteTokens,
      outputTokens: m.outputTokens,
      totalTokens: m.totalTokens,
      lastUsedAt: m.lastUsedAt,
      allocatedCredits: m.hasCreditData ? round2(m.allocatedCredits) : null,
      exact: m.exact,
      hasCreditData: m.hasCreditData,
    }))

    const inputTokens = allocatedModels.reduce((s, m) => s + m.inputTokens, 0)
    const cacheReadTokens = allocatedModels.reduce((s, m) => s + m.cacheReadTokens, 0)
    const cacheWriteTokens = allocatedModels.reduce((s, m) => s + m.cacheWriteTokens, 0)
    const outputTokens = allocatedModels.reduce((s, m) => s + m.outputTokens, 0)
    const totalTokens = allocatedModels.reduce((s, m) => s + m.totalTokens, 0)
    const activeAccounts = accountRows.filter((a) => a.calls > 0)
    const anyCreditData = activeAccounts.some((a) => typeof a.spentCredits === 'number')
    const spentCredits = anyCreditData
      ? round2(activeAccounts.reduce((s, a) => s + (typeof a.spentCredits === 'number' ? a.spentCredits : 0), 0))
      : null
    const pendingSync = activeAccounts.some((a) => a.pendingSync)

    return {
      runId,
      startedAt,
      lastUsedAt,
      dateKey: dateKeyOf(startedAt),
      calls: totalCalls,
      inputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      outputTokens,
      totalTokens,
      spentCredits,
      hasCreditData: anyCreditData,
      pendingSync,
      models: allocatedModels,
      accounts: activeAccounts,
    }
  }

  function flushNow() {
    if (!dirty || totalCalls <= 0) return false
    dirty = false
    try {
      const current = buildCurrentSnapshot()
      const existing = readUsageHistory(resolveFile())
      const next = [...existing.filter((row) => row.runId !== runId), current]
      writeUsageHistory(next, resolveFile())
      return true
    } catch (error) {
      logger?.warn?.(`workbuddy: 写入用量历史失败（${error?.message ?? error}）`)
      return false
    }
  }

  function buildView(syncMeta = null) {
    const current = buildCurrentSnapshot()
    const historyRaw = readUsageHistory(resolveFile())
    const pastRuns = historyRaw
      .filter((row) => row.runId !== runId && (row.calls || 0) > 0)
      .sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0))
      .slice(0, 30)
    const allForDays = current.calls > 0 ? [current, ...pastRuns] : pastRuns
    const days = aggregateByDay(allForDays)
    return {
      current,
      history: {
        days,
        runs: pastRuns,
      },
      sync: syncMeta,
    }
  }

  function dispose() {
    if (flushTimer !== null) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
    flushNow()
  }

  return {
    runId,
    startedAt,
    recordCall,
    recordBalance,
    recordCheckin,
    hasBaseline,
    lastActivityAt,
    buildCurrentSnapshot,
    buildView,
    flushNow,
    dispose,
  }
}
