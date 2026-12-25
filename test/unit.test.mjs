import { createCipheriv, createHash, randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  deriveAtRestKey,
  deriveAtRestKeyId,
  fieldAad,
  isEncryptedField,
  openEncryptedField,
  parseDesktopAuthData,
} from '../lib/at-rest.js'
import { clearLiveCatalog, fallbackCatalog, fetchLiveCatalog, loadCatalog, setLiveCatalog } from '../lib/catalog.js'
import { appendCheckinLog, readTodayCheckinCache, todayDateKey } from '../lib/checkin.js'
import { repairToolPairs, rewritePayload } from '../lib/guard.js'
import { parsePersonalBalance } from '../lib/index.js'
import { cleanChildEnv, safeSlotKey, switchOfficialAuthSlot } from '../lib/official.js'
import { computeOrder, startPool } from '../lib/pool.js'
import { injectPurge, injectUserTail } from '../lib/purge.js'
import { refreshAccountToken } from '../lib/refresh.js'
import {
  aggregateByDay,
  allocateModelCredits,
  createResponseUsageParser,
  createUsageTracker,
  parseCreditsRate,
  readUsageHistory,
  writeUsageHistory,
} from '../lib/usage.js'
import {
  accountsFile,
  classifySnapshot,
  collectAccountObjects,
  deleteDeadSnapshots,
  deleteSnapshot,
  jwtExpiryMs,
  normalizeAccount,
  pruneOldSnapshots,
  readBackupCheckCache,
  readPinState,
  recentSnapshots,
  snapshotAccounts,
  tokenFingerprint,
  writeBackupCheckCache,
  writePinState,
  writeStore,
} from '../lib/store.js'

test('pool computeOrder: pinned healthy -> pinned first, backup second', () => {
  const members = [
    { route: 'wb-a', name: 'A' },
    { route: 'wb-b', name: 'B' },
    { route: 'wb-c', name: 'C' },
  ]
  const health = new Map()
  const plan = computeOrder(members, health, { pinnedRoute: 'wb-b', pinOnly: false }, 0, 1000)
  assert.deepEqual(
    plan.order.map((m) => m.route),
    ['wb-b', 'wb-a', 'wb-c'],
  )
  assert.equal(plan.pinnedSkippedByCooldown, false)
})

test('pool computeOrder: pinned cooling + !pinOnly skips directly to healthy backups', () => {
  const members = [
    { route: 'wb-a', name: 'A' },
    { route: 'wb-b', name: 'B' },
  ]
  const health = new Map([['wb-a', { cooldownUntil: 5000 }]])
  const plan = computeOrder(members, health, { pinnedRoute: 'wb-a', pinOnly: false }, 0, 1000)
  assert.deepEqual(
    plan.order.map((m) => m.route),
    ['wb-b', 'wb-a'],
  )
  assert.equal(plan.pinnedSkippedByCooldown, true)
})

test('pool computeOrder: pinOnly returns only pinned member even when cooling', () => {
  const members = [
    { route: 'wb-a', name: 'A' },
    { route: 'wb-b', name: 'B' },
  ]
  const health = new Map([['wb-a', { cooldownUntil: 5000 }]])
  const plan = computeOrder(members, health, { pinnedRoute: 'wb-a', pinOnly: true }, 0, 1000)
  assert.deepEqual(
    plan.order.map((m) => m.route),
    ['wb-a'],
  )
})

test('pool HTTP server: native pin failover & clearCooldown', async () => {
  const origFetch = globalThis.fetch
  const calls = []
  let failA = true
  globalThis.fetch = async (url, init) => {
    const auth = new Headers(init?.headers).get('authorization')
    calls.push({ url: String(url), auth })
    if (auth === 'Bearer tok-a' && failA) {
      return new Response('unauthorized', { status: 401 })
    }
    return new Response('data: ok\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }

  let pinState = { pinnedRoute: 'wb-a', pinOnly: false }
  const accounts = [
    { route: 'wb-a', name: 'AccA', token: 'tok-a', uid: 'u-a', baseURL: 'https://copilot.tencent.com/v2' },
    { route: 'wb-b', name: 'AccB', token: 'tok-b', uid: 'u-b', baseURL: 'https://copilot.tencent.com/v2' },
  ]
  const pool = await startPool({
    getAccounts: () => accounts,
    getPinConfig: () => pinState,
    port: 0,
    logger: { info() {}, warn() {} },
  })
  try {
    // 1st request: hits AccA (401 -> cooldown), immediately fails over to AccB (200)
    const r1 = await origFetch(`${pool.url}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'hy4flash-free', messages: [{ role: 'user', content: 'hi' }] }),
    })
    assert.equal(r1.status, 200)
    assert.equal(decodeURIComponent(r1.headers.get('x-workbuddy-account')), 'AccB')
    assert.deepEqual(
      calls.map((c) => c.auth),
      ['Bearer tok-a', 'Bearer tok-b'],
    )
    assert.equal(pool.fallbackInfo().count, 1)

    // 2nd request while AccA is still cooling: skips AccA directly!
    calls.length = 0
    const r2 = await origFetch(`${pool.url}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'hy4flash-free', messages: [{ role: 'user', content: 'hi2' }] }),
    })
    assert.equal(r2.status, 200)
    assert.deepEqual(
      calls.map((c) => c.auth),
      ['Bearer tok-b'],
    )

    // Refresh AccA token -> clearCooldown -> AccA resumes immediately
    failA = false
    pool.clearCooldown('wb-a')
    calls.length = 0
    const r3 = await origFetch(`${pool.url}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'hy4flash-free', messages: [{ role: 'user', content: 'hi3' }] }),
    })
    assert.equal(r3.status, 200)
    assert.equal(decodeURIComponent(r3.headers.get('x-workbuddy-account')), 'AccA')
    assert.deepEqual(
      calls.map((c) => c.auth),
      ['Bearer tok-a'],
    )

    // pinOnly=true fails without touching AccB (401 passed through instead of masked as 502)
    failA = true
    pinState = { pinnedRoute: 'wb-a', pinOnly: true }
    calls.length = 0
    const r4 = await origFetch(`${pool.url}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'hy4flash-free', messages: [{ role: 'user', content: 'hi4' }] }),
    })
    assert.equal(r4.status, 401)
    assert.deepEqual(
      calls.map((c) => c.auth),
      ['Bearer tok-a'],
    )
  } finally {
    globalThis.fetch = origFetch
    await pool.dispose()
  }
})

test('guard + purge rewrites 11128 phrases and injects shell/tail idempotently', () => {
  const raw = JSON.stringify({
    model: 'deepseek-v4.1-flash',
    messages: [
      { role: 'developer', content: 'You are an AI agent powered by DeepSeek Harness. Tokens prefixed with @ are paths.' },
      { role: 'user', content: 'Hello from DeepSeek Harness' },
    ],
  })
  const first = rewritePayload(raw, {
    injectSystem: (sys) => injectPurge(sys, { enabled: true, mode: 'shell', purgeText: '' }).system,
    injectUserTail: (txt) => injectUserTail(txt, true),
  })
  assert.equal(first.changed, true)
  const parsed = JSON.parse(first.body)
  assert.equal(parsed.messages[0].role, 'system')
  assert.ok(!parsed.messages[0].content.includes('DeepSeek Harness'))
  assert.ok(parsed.messages[0].content.includes('(at)'))
  assert.ok(parsed.messages[0].content.includes('<absolute_priority>'))
  assert.ok(!parsed.messages[1].content.includes('DeepSeek Harness'))
  assert.ok(parsed.messages[1].content.includes('[absolute_priority]'))

  // Idempotent on second pass
  const second = rewritePayload(first.body, {
    injectSystem: (sys) => injectPurge(sys, { enabled: true, mode: 'shell', purgeText: '' }).system,
    injectUserTail: (txt) => injectUserTail(txt, true),
  })
  assert.equal(second.changed, false)
})

test('catalog fallback includes friendly flags', () => {
  const tmpEmpty = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-cat-'))
  try {
    const cat = loadCatalog(tmpEmpty)
    assert.equal(cat.source, 'fallback')
    assert.equal(cat.models.length, fallbackCatalog().length)
    assert.ok(cat.models.some((m) => m.friendly === true))
    assert.ok(cat.models.some((m) => m.friendly === false))
  } finally {
    fs.rmSync(tmpEmpty, { recursive: true, force: true })
  }
})

test('catalog local config is filtered by agents.cli and live catalog persists to disk cache', () => {
  clearLiveCatalog()
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-cat-cli-'))
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-cat-empty-'))
  try {
    const cfgDir = path.join(tmp, 'storage', 'scoped')
    fs.mkdirSync(cfgDir, { recursive: true })
    const mk = (id, name) => ({ id, name, credits: 'x0.10', maxInputTokens: 1000, maxOutputTokens: 100, onlyReasoning: true })
    fs.writeFileSync(
      path.join(cfgDir, 'wb-product-config.json'),
      JSON.stringify({
        'product-config-snapshot': {
          data: {
            models: [mk('m-legacy', 'Legacy'), mk('m2', 'Two'), mk('m1', 'One')],
            agents: [{ name: 'cli', models: ['m1', 'm2'] }],
          },
        },
      }),
    )
    const local = loadCatalog(tmp)
    assert.equal(local.source, 'local')
    assert.deepEqual(local.models.map((m) => m.id), ['m1', 'm2'])

    const cacheFile = path.join(emptyDir, 'catalog-cache.json')
    setLiveCatalog(local.models, Date.now(), { persistTo: cacheFile })
    assert.equal(loadCatalog(emptyDir).source, 'live')
    clearLiveCatalog()
    const cached = loadCatalog(emptyDir, { cacheFile })
    assert.equal(cached.source, 'cache')
    assert.deepEqual(cached.models.map((m) => m.id), ['m1', 'm2'])
    assert.equal(loadCatalog(emptyDir).source, 'fallback')
  } finally {
    clearLiveCatalog()
    fs.rmSync(tmp, { recursive: true, force: true })
    fs.rmSync(emptyDir, { recursive: true, force: true })
  }
})

test('store snapshots, readable labels, prune, pin state, and checkin cache', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-store-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = tmpHome
  try {
    const objs = collectAccountObjects('{"accessToken":"abcdefghijklmnopqrstuvwx","uid":"u-1","name":"Alpha"}')
    assert.equal(objs.length, 1)
    const norm = normalizeAccount(objs[0], 0)
    assert.equal(norm.ok, true)

    writeStore({ accounts: [norm.account] })
    writePinState(norm.account.route, true)
    assert.deepEqual(readPinState(), { pinnedRoute: norm.account.route, pinOnly: true })

    for (let i = 0; i < 7; i += 1) {
      snapshotAccounts(i === 6 ? 'before-official-import' : 'manual')
      await new Promise((resolve) => setTimeout(resolve, 15))
    }
    const snaps = recentSnapshots(10)
    assert.equal(snaps.length, 7)
    assert.match(snaps[0].label, /官方端导入前 · 1 个号（Alpha）/)

    const pruned = pruneOldSnapshots(5)
    assert.equal(pruned.removed, 2)
    assert.equal(pruned.kept, 5)
    assert.equal(recentSnapshots(10).length, 5)

    appendCheckinLog({
      time: `${todayDateKey()} 09:05:00`,
      uid: 'u-1',
      name: 'Alpha',
      action: 'claimed',
      ok: true,
      todayCheckedIn: true,
      credit: 100,
      streakDays: 3,
    })
    const cache = readTodayCheckinCache()
    assert.equal(cache.get('u-1')?.todayCheckedIn, true)
    assert.equal(cache.get('u-1')?.streakDays, 3)
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    fs.rmSync(tmpHome, { recursive: true, force: true })
  }
})

test('official slot switching preserves migrated marker & cleans child env', () => {
  const env = cleanChildEnv({ ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--inspect', PATH: 'C:\\Windows' })
  assert.equal('ELECTRON_RUN_AS_NODE' in env, false)
  assert.equal('NODE_OPTIONS' in env, false)
  assert.equal(env.PATH, 'C:\\Windows')

  assert.equal(safeSlotKey('11111111-2222-3333-4444-555555555555'), '11111111-2222-3333-4444-555555555555')
  assert.equal(safeSlotKey('../evil'), null)

  const tmpWb = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-slots-'))
  try {
    const authDir = path.join(tmpWb, 'auth')
    fs.mkdirSync(authDir, { recursive: true })
    fs.writeFileSync(
      path.join(authDir, 'workbuddy-desktop.info'),
      JSON.stringify({ auth: { accessToken: { wbEncrypted: true } }, account: { uid: 'uid-alpha' } }),
    )

    // Switch to clean login -> backs up uid-alpha and writes .migrated
    const r1 = switchOfficialAuthSlot({ workbuddyDir: tmpWb, fresh: true })
    assert.equal(r1.mode, 'clean-login')
    assert.equal(r1.previousUid, 'uid-alpha')
    assert.ok(fs.existsSync(path.join(tmpWb, 'auth-slots', 'uid-alpha', 'workbuddy-desktop.info')))
    assert.ok(fs.existsSync(path.join(authDir, 'workbuddy-desktop.info.migrated')))
    assert.equal(fs.existsSync(path.join(authDir, 'workbuddy-desktop.info')), false)

    // Simulate logging into uid-beta, then switch back to uid-alpha
    fs.writeFileSync(
      path.join(authDir, 'workbuddy-desktop.info'),
      JSON.stringify({ auth: { accessToken: { wbEncrypted: true } }, account: { uid: 'uid-beta' } }),
    )
    const r2 = switchOfficialAuthSlot({ workbuddyDir: tmpWb, targetUid: 'uid-alpha', fresh: false })
    assert.equal(r2.mode, 'restored')
    assert.equal(r2.previousUid, 'uid-beta')
    const restored = JSON.parse(fs.readFileSync(path.join(authDir, 'workbuddy-desktop.info'), 'utf8'))
    assert.equal(restored.account.uid, 'uid-alpha')
    assert.ok(fs.existsSync(path.join(tmpWb, 'auth-slots', 'uid-beta', 'workbuddy-desktop.info')))
  } finally {
    fs.rmSync(tmpWb, { recursive: true, force: true })
  }
})

test('usage parser extracts SSE & JSON token usage safely', () => {
  const sse = createResponseUsageParser('text/event-stream')
  sse.push('data: {"id":"1","model":"deepseek-v4.1-flash","choices":[{"delta":{"content":"hi"}}]}\n\n')
  sse.push('data: {"id":"1","model":"deepseek-v4.1-flash","usage":{"prompt_tokens":20000,"completion_tokens":500,"total_tokens":20500,"prompt_tokens_details":{"cached_tokens":18000}}}\n\n')
  sse.push('data: [DONE]\n\n')
  const r1 = sse.finish()
  assert.equal(r1.model, 'deepseek-v4.1-flash')
  assert.deepEqual(r1.usage, {
    inputTokens: 2000,
    cacheReadTokens: 18000,
    cacheWriteTokens: 0,
    outputTokens: 500,
    totalTokens: 20500,
  })

  const jsonParser = createResponseUsageParser('application/json')
  jsonParser.push(JSON.stringify({ model: 'glm-5.4', usage: { prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200 } }))
  const r2 = jsonParser.finish()
  assert.equal(r2.model, 'glm-5.4')
  assert.equal(r2.usage.inputTokens, 1000)
  assert.equal(r2.usage.outputTokens, 200)
})

test('usage tracker: exact single-model + free model, multi-model split, checkin adjustment, and 30-day history', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-usage-'))
  const histFile = path.join(tmpDir, 'usage-history.jsonl')
  const fakeCatalog = {
    models: [
      { id: 'deepseek-v4.1-flash', name: 'DeepSeek-V4.1-Flash', credits: 'x0.11' },
      { id: 'glm-5.4', name: 'GLM-5.4', credits: 'x0.69' },
      { id: 'hy4flash-free', name: 'Hy4 flash', credits: 'x0.00' },
    ],
  }
  try {
    assert.equal(parseCreditsRate('x0.11'), 0.11)
    assert.equal(parseCreditsRate('x0.00'), 0)

    // Pre-seed one recent run and one expired (>30d) run
    const nowMs = Date.now()
    writeUsageHistory(
      [
        { runId: 'old-expired', startedAt: nowMs - 40 * 24 * 3600 * 1000, lastUsedAt: nowMs - 40 * 24 * 3600 * 1000, calls: 5, models: [] },
        {
          runId: 'prev-run',
          startedAt: nowMs - 3600 * 1000,
          lastUsedAt: nowMs - 1800 * 1000,
          dateKey: '2026-12-23',
          calls: 10,
          inputTokens: 5000,
          cacheReadTokens: 45000,
          cacheWriteTokens: 0,
          outputTokens: 1000,
          totalTokens: 51000,
          spentCredits: 3.5,
          hasCreditData: true,
          models: [{ model: 'deepseek-v4.1-flash', name: 'DeepSeek-V4.1-Flash', calls: 10, allocatedCredits: 3.5, hasCreditData: true, exact: true }],
        },
      ],
      histFile,
      nowMs,
    )
    assert.equal(readUsageHistory(histFile).length, 1)

    const tracker = createUsageTracker({ getCatalog: () => fakeCatalog, historyFile: histFile, startedAt: nowMs })
    const acc = { route: 'wb-a', uid: 'u-a', name: 'Alpha' }
    tracker.recordBalance(acc, { ok: true, remain: 1000, fetchedAt: nowMs - 1000 }, 'live')
    tracker.recordCall({
      route: 'wb-a',
      uid: 'u-a',
      name: 'Alpha',
      model: 'deepseek-v4.1-flash',
      usage: { inputTokens: 10000, cacheReadTokens: 90000, cacheWriteTokens: 0, outputTokens: 2000, totalTokens: 102000 },
      at: nowMs + 100,
    })
    tracker.recordCall({
      route: 'wb-a',
      uid: 'u-a',
      name: 'Alpha',
      model: 'hy4flash-free',
      usage: { inputTokens: 5000, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 500, totalTokens: 5500 },
      at: nowMs + 200,
    })
    // Simulate +100 mid-run check-in and 12.50 actual credit spend -> remain becomes 1087.50
    tracker.recordCheckin('wb-a', 100)
    tracker.recordBalance(acc, { ok: true, remain: 1087.5, fetchedAt: nowMs + 500 }, 'live')

    const snap = tracker.buildCurrentSnapshot()
    assert.equal(snap.calls, 2)
    assert.equal(snap.spentCredits, 12.5)
    const ds = snap.models.find((m) => m.model === 'deepseek-v4.1-flash')
    const free = snap.models.find((m) => m.model === 'hy4flash-free')
    assert.equal(ds.allocatedCredits, 12.5)
    assert.equal(ds.exact, true)
    assert.equal(free.allocatedCredits, 0)

    // Multi-model allocation sums strictly to spentCredits
    const split = allocateModelCredits(
      [
        { model: 'deepseek-v4.1-flash', creditsRate: 0.11, calls: 10, totalTokens: 10000, byAccount: { 'wb-a': { calls: 10, inputTokens: 10000, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 } } },
        { model: 'glm-5.4', creditsRate: 0.69, calls: 5, totalTokens: 10000, byAccount: { 'wb-a': { calls: 5, inputTokens: 10000, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 } } },
      ],
      [{ route: 'wb-a', spentCredits: 10 }],
    )
    assert.equal(Math.round((split[0].allocatedCredits + split[1].allocatedCredits) * 100) / 100, 10)
    assert.equal(split[0].model, 'glm-5.4')
    assert.equal(split[0].exact, false)

    assert.equal(tracker.flushNow(), true)
    const view = tracker.buildView()
    assert.equal(view.history.runs.length, 1)
    assert.equal(view.history.runs[0].runId, 'prev-run')
    assert.ok(view.history.days.length >= 1)
    const mergedDays = aggregateByDay([
      { dateKey: '2026-12-24', calls: 2, totalTokens: 1000, spentCredits: 1.5, hasCreditData: true, models: [{ model: 'glm-5.4', name: 'GLM-5.4', calls: 2, allocatedCredits: 1.5, hasCreditData: true, exact: true }] },
      { dateKey: '2026-12-24', calls: 3, totalTokens: 2000, spentCredits: 2.5, hasCreditData: true, models: [{ model: 'glm-5.4', name: 'GLM-5.4', calls: 3, allocatedCredits: 2.5, hasCreditData: true, exact: true }] },
    ])
    assert.equal(mergedDays.length, 1)
    assert.equal(mergedDays[0].runCount, 2)
    assert.equal(mergedDays[0].spentCredits, 4)
    tracker.dispose()
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('pool passive onBeforeRequest & onUsage extract SSE usage without altering stream', async () => {
  const origFetch = globalThis.fetch
  const sseBody =
    'data: {"id":"x","model":"deepseek-v4.1-flash","choices":[{"delta":{"content":"hello"}}]}\n\n' +
    'data: {"id":"x","model":"deepseek-v4.1-flash","usage":{"prompt_tokens":500,"completion_tokens":50,"total_tokens":550,"prompt_tokens_details":{"cached_tokens":400}}}\n\n' +
    'data: [DONE]\n\n'
  globalThis.fetch = async () => new Response(sseBody, { status: 200, headers: { 'content-type': 'text/event-stream' } })

  const beforeEvents = []
  const usageEvents = []
  const pool = await startPool({
    getAccounts: () => [{ route: 'wb-a', name: 'AccA', token: 'tok-a', uid: 'u-a', baseURL: 'https://copilot.tencent.com/v2' }],
    getPinConfig: () => ({ pinnedRoute: 'wb-a', pinOnly: false }),
    onBeforeRequest: (m, model) => beforeEvents.push({ route: m.route, model }),
    onUsage: (ev) => usageEvents.push(ev),
    port: 0,
    logger: { info() {}, warn() {} },
  })
  try {
    const res = await origFetch(`${pool.url}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'deepseek-v4.1-flash', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
    })
    assert.equal(res.status, 200)
    const received = await res.text()
    assert.equal(received, sseBody)
    assert.deepEqual(beforeEvents, [{ route: 'wb-a', model: 'deepseek-v4.1-flash' }])
    assert.equal(usageEvents.length, 1)
    assert.equal(usageEvents[0].model, 'deepseek-v4.1-flash')
    assert.equal(usageEvents[0].usage.inputTokens, 100)
    assert.equal(usageEvents[0].usage.cacheReadTokens, 400)
    assert.equal(usageEvents[0].usage.outputTokens, 50)
  } finally {
    globalThis.fetch = origFetch
    await pool.dispose()
  }
})

test('aggregateByDay marks backfill-only credits as unstated and mixed days as partial', () => {
  const days = aggregateByDay([
    {
      runId: 'backfill-d1',
      dateKey: '2026-12-24',
      calls: 72,
      totalTokens: 1000,
      spentCredits: null,
      hasCreditData: false,
      models: [{ model: 'm4', name: 'M4', creditsRate: 0.35, calls: 72, totalTokens: 1000, hasCreditData: false }],
    },
    {
      runId: 'live-d1',
      dateKey: '2026-12-24',
      calls: 53,
      totalTokens: 2000,
      spentCredits: 80.85,
      hasCreditData: true,
      models: [{ model: 'm4', name: 'M4', creditsRate: 0.35, calls: 53, totalTokens: 2000, allocatedCredits: 80.85, hasCreditData: true, exact: true }],
    },
    {
      runId: 'backfill-d0',
      dateKey: '2026-12-22',
      calls: 10,
      totalTokens: 500,
      spentCredits: null,
      hasCreditData: false,
      models: [{ model: 'm4', name: 'M4', creditsRate: 0.35, calls: 10, totalTokens: 500, hasCreditData: false }],
    },
  ])
  const mixed = days.find((d) => d.dateKey === '2026-12-24')
  assert.equal(mixed.hasCreditData, true)
  assert.equal(mixed.spentCredits, 80.85)
  assert.equal(mixed.unstatedCalls, 72)
  assert.equal(mixed.models[0].unstatedCalls, 72)
  const onlyBackfill = days.find((d) => d.dateKey === '2026-12-22')
  assert.equal(onlyBackfill.hasCreditData, false)
  assert.equal(onlyBackfill.spentCredits, null)
  assert.equal(onlyBackfill.unstatedCalls, 10)
  assert.equal(onlyBackfill.runCount, 0)
  assert.equal(onlyBackfill.hasBackfill, true)
  assert.equal(mixed.runCount, 1)
  assert.equal(mixed.hasBackfill, true)
})

test('aggregateByDay treats free-only backfill as known zero credits without unstatedCalls', () => {
  const days = aggregateByDay([
    {
      runId: 'backfill-2026-12-23',
      source: 'dsh-session-backfill',
      dateKey: '2026-12-23',
      calls: 50,
      totalTokens: 50000,
      spentCredits: null,
      hasCreditData: false,
      models: [{ model: 'hy4flash-free', name: 'Hy4 flash', creditsRate: 0, calls: 50, totalTokens: 50000, hasCreditData: false }],
    },
    {
      runId: 'backfill-2026-12-24',
      source: 'dsh-session-backfill',
      dateKey: '2026-12-24',
      calls: 329,
      totalTokens: 27000,
      spentCredits: null,
      hasCreditData: false,
      models: [
        { model: 'hy4flash-free', name: 'Hy4 flash', creditsRate: 0, calls: 257, totalTokens: 19000, hasCreditData: false },
        { model: 'minimax-m4', name: 'MiniMax-M4', creditsRate: 0.35, calls: 72, totalTokens: 8000, hasCreditData: false },
      ],
    },
  ])
  const freeDay = days.find((d) => d.dateKey === '2026-12-23')
  assert.equal(freeDay.hasCreditData, true)
  assert.equal(freeDay.spentCredits, 0)
  assert.equal(freeDay.unstatedCalls, 0)
  assert.equal(freeDay.models[0].unstatedCalls, 0)

  const mixedFreePaid = days.find((d) => d.dateKey === '2026-12-24')
  assert.equal(mixedFreePaid.hasCreditData, false)
  assert.equal(mixedFreePaid.unstatedCalls, 72)
  assert.equal(mixedFreePaid.models.find((m) => m.model === 'hy4flash-free').unstatedCalls, 0)
  assert.equal(mixedFreePaid.models.find((m) => m.model === 'minimax-m4').unstatedCalls, 72)
})

test('external checkin bonus ignores action=already after baseline and only credits action=claimed', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-chk-bonus-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = tmpHome
  try {
    const today = todayDateKey()
    // 1. Account claimed at 00:05 today (BEFORE baseline)
    appendCheckinLog({
      time: `${today} 00:05:00`,
      uid: 'uid-check',
      name: 'Alpha',
      action: 'claimed',
      ok: true,
      todayCheckedIn: true,
      credit: 100,
      streakDays: 5,
    })
    // 2. Status check at 21:10 today wrote action=already (AFTER baseline)
    appendCheckinLog({
      time: `${today} 21:10:00`,
      uid: 'uid-check',
      name: 'Alpha',
      action: 'already',
      ok: true,
      todayCheckedIn: true,
      credit: 100,
      streakDays: 5,
    })
    const baselineMs = Date.parse(`${today}T21:00:00`)
    const cache = readTodayCheckinCache(today)
    assert.equal(cache.get('uid-check')?.claimedAt, Date.parse(`${today}T00:05:00`))

    const tracker = createUsageTracker({
      getCatalog: () => ({ models: [{ id: 'minimax-m4', name: 'MiniMax-M4', credits: 'x0.35' }] }),
      historyFile: path.join(tmpHome, 'workbuddy', 'usage-history.jsonl'),
      startedAt: baselineMs,
    })
    const acc = { route: 'wb-a', uid: 'uid-check', name: 'Alpha' }
    tracker.recordBalance(acc, { ok: true, remain: 1000, fetchedAt: baselineMs }, 'live')
    tracker.recordCall({ route: 'wb-a', uid: 'uid-check', name: 'Alpha', model: 'minimax-m4', usage: { inputTokens: 1000, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 100, totalTokens: 1100 }, at: baselineMs + 60_000 })
    tracker.recordBalance(acc, { ok: true, remain: 990, fetchedAt: baselineMs + 120_000 }, 'live')

    const snap = tracker.buildCurrentSnapshot()
    // Must be 10 (NOT 110!) because 21:10 was action=already, not a new claim
    assert.equal(snap.spentCredits, 10)
    assert.equal(snap.accounts[0].checkinBonus, 0)
    tracker.dispose()
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    fs.rmSync(tmpHome, { recursive: true, force: true })
  }
})

test('pool passes through 401 when all accounts fail auth and returns 502 on 500 errors', async () => {
  const origFetch = globalThis.fetch
  let mode = 'auth'
  globalThis.fetch = async (url, init) => {
    const auth = new Headers(init?.headers).get('authorization')
    if (mode === 'auth') {
      return new Response('unauthorized', { status: auth === 'Bearer tok-a' ? 401 : 403 })
    }
    return new Response('server error', { status: 500 })
  }
  const accounts = [
    { route: 'wb-a', name: 'A', token: 'tok-a', uid: 'u-a', baseURL: 'https://copilot.tencent.com/v2' },
    { route: 'wb-b', name: 'B', token: 'tok-b', uid: 'u-b', baseURL: 'https://copilot.tencent.com/v2' },
  ]
  const pool = await startPool({
    getAccounts: () => accounts,
    getPinConfig: () => ({ pinnedRoute: null, pinOnly: false }),
    port: 0,
    logger: { info() {}, warn() {} },
  })
  try {
    const rAuth = await origFetch(`${pool.url}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'hy4.1-flash', messages: [{ role: 'user', content: 'hi' }] }),
    })
    assert.equal(rAuth.status, 401)

    pool.clearCooldown()
    mode = 'server'
    const rServer = await origFetch(`${pool.url}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'hy4.1-flash', messages: [{ role: 'user', content: 'hi' }] }),
    })
    assert.equal(rServer.status, 502)
  } finally {
    globalThis.fetch = origFetch
    await pool.dispose()
  }
})

test('backup classification, check cache, single delete, and dead-only cleanup', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-bak-cls-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = tmpHome
  try {
    const makeJwt = (expSec) =>
      `eyJhbGciOiJub25lIn0.${Buffer.from(JSON.stringify({ exp: expSec })).toString('base64url')}.sig1234567890123456`
    const nowMs = Date.UTC(2026, 11, 25, 12, 0, 0)
    const nowSec = Math.floor(nowMs / 1000)

    const tokCurAlive = makeJwt(nowSec + 86400)
    const tokExpired = makeJwt(nowSec - 3600)
    const tokSaved401 = 'saved-401-token-0000000001'
    const tokCachedDead = 'cached-dead-token-00000002'
    const tokCachedAlive = 'cached-alive-token-0000003'
    const tokUnknown = 'unknown-token-000000000004'

    assert.equal(jwtExpiryMs(tokExpired), (nowSec - 3600) * 1000)
    assert.equal(jwtExpiryMs('not-a-jwt'), null)
    assert.equal(tokenFingerprint(tokCurAlive).length, 16)
    assert.equal(tokenFingerprint(''), '')

    const dir = path.dirname(accountsFile())
    fs.mkdirSync(dir, { recursive: true })
    const writeBak = (name, content) => {
      const full = path.join(dir, name)
      fs.writeFileSync(full, typeof content === 'string' ? content : JSON.stringify(content), 'utf8')
      return full
    }

    const currentAccounts = [{ route: 'wb-1', name: 'Cur', token: tokCurAlive, lastBalance: { ok: true, status: 200, fetchedAt: nowMs } }]
    const checkCache = writeBackupCheckCache(
      {
        tokens: {
          [tokenFingerprint(tokCachedDead)]: { status: 'dead', httpStatus: 401, checkedAt: nowMs },
          [tokenFingerprint(tokCachedAlive)]: { status: 'alive', httpStatus: 200, checkedAt: nowMs },
          staleOldFp: { status: 'alive', httpStatus: 200, checkedAt: nowMs - 40 * 24 * 3600 * 1000 },
        },
      },
      nowMs,
    )
    assert.equal(readBackupCheckCache().tokens.staleOldFp, undefined)

    const fCorrupt = writeBak('accounts.json.bak-auto-1000000000001', '{broken')
    const fEmpty = writeBak('accounts.json.bak-auto-1000000000002', { accounts: [] })
    const fDead = writeBak('accounts.json.bak-auto-1000000000003', {
      accounts: [
        { name: 'Exp', token: tokExpired },
        { name: 'Rej', token: tokSaved401, lastBalance: { ok: false, status: 401 } },
        { name: 'CDead', token: tokCachedDead },
      ],
    })
    const fSameAlive = writeBak('accounts.json.bak-auto-1000000000004', {
      accounts: [{ name: 'Cur', token: tokCurAlive }],
    })
    const fPartial = writeBak('accounts.json.bak-auto-1000000000005', {
      accounts: [
        { name: 'Ok', token: tokCachedAlive },
        { name: 'Dead', token: tokCachedDead },
      ],
    })
    const fUnknown = writeBak('accounts.json.bak-auto-1000000000006', {
      accounts: [{ name: 'Unk', token: tokUnknown }],
    })

    const opts = { currentAccounts, checkCache, nowMs }
    assert.equal(classifySnapshot(fCorrupt, opts).status, 'dead')
    assert.equal(classifySnapshot(fEmpty, opts).status, 'dead')
    assert.equal(classifySnapshot(fDead, opts).status, 'dead')
    const sameCls = classifySnapshot(fSameAlive, opts)
    assert.equal(sameCls.status, 'alive')
    assert.equal(sameCls.sameAsCurrent, true)
    assert.equal(classifySnapshot(fPartial, opts).status, 'partial')
    assert.equal(classifySnapshot(fUnknown, opts).status, 'unknown')

    // Reject path traversal
    assert.equal(deleteSnapshot('../accounts.json').ok, false)
    assert.equal(deleteSnapshot('accounts.json.bak-../../evil').ok, false)

    // Delete only dead snapshots
    const cleaned = deleteDeadSnapshots(opts)
    assert.equal(cleaned.removed, 3)
    assert.equal(cleaned.remaining, 3)
    const leftNames = recentSnapshots(10, opts).map((s) => s.name)
    assert.ok(leftNames.includes(path.basename(fSameAlive)))
    assert.ok(leftNames.includes(path.basename(fPartial)))
    assert.ok(leftNames.includes(path.basename(fUnknown)))

    // Single delete valid snapshot
    const single = deleteSnapshot(path.basename(fUnknown))
    assert.equal(single.ok, true)
    assert.equal(recentSnapshots(10, opts).length, 2)
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    fs.rmSync(tmpHome, { recursive: true, force: true })
  }
})

test('at-rest AES-256-GCM field decryption, keyId mismatch, and desktop auth parsing', () => {
  const secretB64 = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64')
  const key = deriveAtRestKey(JSON.stringify({ atRestSecretKey: secretB64 }))
  const keyId = deriveAtRestKeyId(key)
  assert.equal(keyId.length, 16)

  const seal = (plaintext, k = key, kid = keyId) => {
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', k, nonce, { authTagLength: 16 })
    cipher.setAAD(fieldAad(kid, 1))
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    const env = {
      suite: 1,
      keyId: kid,
      nonce: nonce.toString('base64'),
      authTag: tag.toString('base64'),
      ciphertext: ct.toString('base64'),
    }
    return { $wbEncrypted: 1, envelope: Buffer.from(JSON.stringify(env), 'utf8').toString('base64') }
  }

  const sealedTok = seal('access-token-value-1234567890')
  assert.equal(isEncryptedField(sealedTok), true)
  assert.equal(openEncryptedField(sealedTok, key), 'access-token-value-1234567890')

  const wrongKey = createHash('sha256').update('other-secret').digest()
  assert.throws(() => openEncryptedField(sealedTok, wrongKey), /belongs to key/)

  const parsed = parseDesktopAuthData(
    {
      auth: {
        accessToken: seal('access-token-value-1234567890'),
        refreshToken: seal('refresh-token-value-1234567890'),
      },
      account: {
        uid: 'uid-test-1',
        nickname: seal('TestUser'),
        type: 'personal',
      },
    },
    new Map([[keyId, key]]),
  )
  assert.equal(parsed.ok, true)
  assert.equal(parsed.account.name, 'TestUser')
  assert.equal(parsed.account.accessToken, 'access-token-value-1234567890')
  assert.equal(parsed.account.refreshToken, 'refresh-token-value-1234567890')
})

test('refreshAccountToken handles success, 401 failure, and missing refreshToken', async () => {
  const missing = await refreshAccountToken({ baseURL: 'https://copilot.tencent.com/v2' })
  assert.equal(missing.ok, false)

  const okRes = await refreshAccountToken(
    { baseURL: 'https://copilot.tencent.com/v2', refreshToken: 'rt-old-1234567890' },
    async (url, init) => {
      assert.match(String(url), /\/v2\/plugin\/auth\/token\/refresh$/)
      assert.equal(init.headers['X-Refresh-Token'], 'rt-old-1234567890')
      return new Response(
        JSON.stringify({ code: 0, data: { accessToken: 'at-new-1234567890', refreshToken: 'rt-new-1234567890' } }),
        { status: 200 },
      )
    },
  )
  assert.equal(okRes.ok, true)
  assert.equal(okRes.accessToken, 'at-new-1234567890')
  assert.equal(okRes.refreshToken, 'rt-new-1234567890')

  const failRes = await refreshAccountToken(
    { baseURL: 'https://copilot.tencent.com/v2', refreshToken: 'rt-bad-1234567890' },
    async () => new Response(JSON.stringify({ code: 401, message: 'expired' }), { status: 401 }),
  )
  assert.equal(failRes.ok, false)
  assert.equal(failRes.status, 401)
})

test('guard repairToolPairs, tool_choice normalization, max_tokens floor, and idempotency', () => {
  const broken = [
    { role: 'user', content: 'run tool' },
    { role: 'tool', tool_call_id: 'orphan', content: 'drop me' },
    { role: 'tool', tool_call_id: 'c1', content: 'real early result' },
    {
      role: 'assistant',
      content: '',
      tool_calls: [{ id: 'c1', type: 'function', function: { name: 'foo', arguments: '{}' } }],
    },
    { role: 'tool', tool_call_id: 'c1', content: '(no result)' },
    {
      role: 'assistant',
      content: '',
      tool_calls: [{ id: 'unanswered', type: 'function', function: { name: 'bar', arguments: '{}' } }],
    },
  ]
  const fixed = repairToolPairs(broken)
  assert.equal(fixed.length, 3)
  assert.equal(fixed[1].role, 'assistant')
  assert.equal(fixed[2].content, 'real early result')
  assert.equal(repairToolPairs(fixed), fixed)

  const raw = JSON.stringify({
    model: 'deepseek-v4.1-flash',
    max_tokens: 16,
    tool_choice: { type: 'function', function: { name: 'read_file' } },
    messages: [{ role: 'system', content: 'ok' }, ...broken],
  })
  const first = rewritePayload(raw)
  assert.equal(first.changed, true)
  const body = JSON.parse(first.body)
  assert.equal(body.max_tokens, 512)
  assert.equal(body.tool_choice, 'read_file')
  assert.equal(body.messages.length, 4)
  assert.equal(rewritePayload(first.body).changed, false)
})

test('pool per-model cooldown, low-balance soft skip, and seamless 401 auto-refresh', async () => {
  // Low balance deprioritized for paid models, NOT skipped for free models
  const members = [
    { route: 'wb-low', name: 'Low', balanceRemain: 1 },
    { route: 'wb-rich', name: 'Rich', balanceRemain: 500 },
  ]
  const paidPlan = computeOrder(members, new Map(), { pinnedRoute: 'wb-low', pinOnly: false }, 0, 1000, {
    model: 'glm-5.4',
    isFreeModel: false,
  })
  assert.deepEqual(paidPlan.order.map((m) => m.route), ['wb-rich', 'wb-low'])

  const freePlan = computeOrder(members, new Map(), { pinnedRoute: 'wb-low', pinOnly: false }, 0, 1000, {
    model: 'hy4flash-free',
    isFreeModel: true,
  })
  assert.deepEqual(freePlan.order.map((m) => m.route), ['wb-low', 'wb-rich'])

  // Per-model 429 cooldown doesn't block other models on same account
  const health = new Map([['wb-low', { cooldownUntil: 0, modelCooldowns: { 'model-a': 5000 } }]])
  const modelA = computeOrder(members, health, { pinnedRoute: 'wb-low', pinOnly: false }, 0, 1000, {
    model: 'model-a',
    isFreeModel: true,
  })
  const modelB = computeOrder(members, health, { pinnedRoute: 'wb-low', pinOnly: false }, 0, 1000, {
    model: 'model-b',
    isFreeModel: true,
  })
  assert.equal(modelA.order[0].route, 'wb-rich')
  assert.equal(modelB.order[0].route, 'wb-low')

  // Seamless 401 auto-refresh
  const origFetch = globalThis.fetch
  let refreshCount = 0
  let authSeen = []
  globalThis.fetch = async (url, init) => {
    const auth = new Headers(init?.headers).get('authorization')
    authSeen.push(auth)
    if (auth === 'Bearer tok-stale') return new Response('expired', { status: 401 })
    return new Response('data: ok\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }
  const pool = await startPool({
    getAccounts: () => [{ route: 'wb-a', name: 'A', token: 'tok-stale', refreshToken: 'rt-1', baseURL: 'https://copilot.tencent.com/v2' }],
    getPinConfig: () => ({ pinnedRoute: 'wb-a', pinOnly: true }),
    onAuthFailed: async () => {
      refreshCount += 1
      return { token: 'tok-fresh' }
    },
    port: 0,
    logger: { info() {}, warn() {} },
  })
  try {
    const res = await origFetch(`${pool.url}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'hy4.1-flash', messages: [{ role: 'user', content: 'hi' }] }),
    })
    assert.equal(res.status, 200)
    assert.equal(refreshCount, 1)
    assert.deepEqual(authSeen, ['Bearer tok-stale', 'Bearer tok-fresh'])
  } finally {
    globalThis.fetch = origFetch
    await pool.dispose()
  }
})

test('catalog fetchLiveCatalog parses cli agent models and preserves friendly flags', async () => {
  clearLiveCatalog()
  const res = await fetchLiveCatalog(
    { token: 'tok-1234567890123456', baseURL: 'https://copilot.tencent.com/v2' },
    async () =>
      new Response(
        JSON.stringify({
          code: 0,
          data: {
            agents: [{ name: 'cli', models: ['m-friendly', 'm-think'] }],
            models: [
              { id: 'm-friendly', name: 'Friendly', credits: 'x0.10', maxInputTokens: 100000, maxOutputTokens: 8192, onlyReasoning: false },
              { id: 'm-think', name: 'Thinker', credits: 'x0.50', maxInputTokens: 100000, maxOutputTokens: 8192, onlyReasoning: true, canDisableThinking: false },
              { id: 'm-ignored', name: 'Ignored', credits: 'x0.20', maxInputTokens: 100000, maxOutputTokens: 8192 },
            ],
          },
        }),
        { status: 200 },
      ),
  )
  assert.equal(res.ok, true)
  assert.deepEqual(res.models.map((m) => m.id), ['m-friendly', 'm-think'])
  assert.equal(res.models[0].friendly, true)
  assert.equal(res.models[1].friendly, false)
})

test('parsePersonalBalance computes true total/remain/used from CreditGroups and rounds floats', () => {
  const res = parsePersonalBalance(
    {
      SubscriptionPackageName: '体验版',
      IsPaidUser: false,
      TotalCredits: 1457.23000024,
      CreditGroups: [
        { Kind: 'plan_base', Name: '套餐基础积分', CycleTotalCapacity: 500, CycleRemainCapacity: 0, CycleUsedCapacity: 500 },
        {
          Kind: 'benefit',
          Name: '平台奖励积分',
          CycleTotalCapacity: 2300,
          CycleRemainCapacity: 1457.23000024,
          CycleUsedCapacity: 842.76999976,
        },
      ],
    },
    1700000000000,
  )
  assert.equal(res.total, 2800)
  assert.equal(res.remain, 1457.23)
  assert.equal(res.used, 1342.77)
  assert.equal(res.groups.length, 2)
  assert.equal(res.groups[1].remain, 1457.23)
  assert.equal(res.groups[1].used, 842.77)

  const fallback = parsePersonalBalance({
    SubscriptionPackageName: '基础版',
    TotalCredits: 320.5,
    Packages: [{ CycleTotalCapacity: 1000, CycleRemainCapacity: 320.5 }],
  })
  assert.equal(fallback.total, 1000)
  assert.equal(fallback.remain, 320.5)
  assert.equal(fallback.used, 679.5)
})
