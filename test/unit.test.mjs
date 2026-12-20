import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { fallbackCatalog, loadCatalog } from '../lib/catalog.js'
import { appendCheckinLog, readTodayCheckinCache, todayDateKey } from '../lib/checkin.js'
import { rewritePayload } from '../lib/guard.js'
import { cleanChildEnv, safeSlotKey, switchOfficialAuthSlot } from '../lib/official.js'
import { computeOrder, startPool } from '../lib/pool.js'
import { injectPurge, injectUserTail } from '../lib/purge.js'
import {
  collectAccountObjects,
  normalizeAccount,
  pruneOldSnapshots,
  readPinState,
  recentSnapshots,
  snapshotAccounts,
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

    // pinOnly=true fails without touching AccB
    failA = true
    pinState = { pinnedRoute: 'wb-a', pinOnly: true }
    calls.length = 0
    const r4 = await origFetch(`${pool.url}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'hy4flash-free', messages: [{ role: 'user', content: 'hi4' }] }),
    })
    assert.equal(r4.status, 502)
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
