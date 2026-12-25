/**
 * WorkBuddy 模型目录：优先读本机客户端落盘产品配置，缺失时回落内置兜底目录。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** 内置兜底目录：与上游 agents.cli 当前模型保持一致（离线且无缓存时使用）。 */
export const FALLBACK_MODELS = [
  { id: 'hy4std', name: 'Hy4', credits: 'x0.29', ctx: 960000, out: 64000, img: true },
  { id: 'hy4.1-flash', name: 'Hy4.1 flash', credits: 'x0.00', ctx: 960000, out: 64000, img: true },
  { id: 'minimax-m4', name: 'MiniMax-M4', credits: 'x0.35', ctx: 1000000, out: 128000, img: true },
  { id: 'qwen4-max', name: 'Qwen4-Max', credits: 'x0.53', ctx: 1000000, out: 64000, img: true },
  { id: 'minimax-m4-highspeed', name: 'MiniMax-M4-Highspeed', credits: 'x0.70', ctx: 1000000, out: 128000, img: true },
  { id: 'deepseek-v4.1-flash', name: 'DeepSeek-V4.1-Flash', credits: 'x0.11', ctx: 1000000, out: 128000, img: true },
  { id: 'kimi-k3.2-flash', name: 'Kimi-K3.2-Flash', credits: 'x0.10', ctx: 1000000, out: 64000, img: true },
  { id: 'glm-5.4', name: 'GLM-5.4', credits: 'x0.69', ctx: 1000000, out: 64000, img: true },
  { id: 'glm-5.3', name: 'GLM-5.3', credits: 'x0.69', ctx: 1000000, out: 64000, img: true },
  { id: 'glm-5.3-flash', name: 'GLM-5.3-Flash', credits: 'x0.08', ctx: 1000000, out: 131072, img: true },
  { id: 'glm-5.2', name: 'GLM-5.2', credits: 'x0.79', ctx: 1000000, out: 64000, img: true },
  { id: 'kimi-k3.1-pro', name: 'Kimi-K3.1-Pro', credits: 'x0.97', ctx: 1000000, out: 32000, img: true },
  { id: 'kimi-k3-1', name: 'Kimi-K3', credits: 'x1.62', ctx: 1000000, out: 32000, img: true },
  { id: 'kimi-k2.8-preview', name: 'Kimi-K2.8-Preview', credits: 'x0.77', ctx: 1000000, out: 64000, img: true },
  { id: 'space-bunny', name: 'Space-Bunny', credits: 'x0.08', ctx: 1000000, out: 128000, img: true },
  { id: 'minimax-m3.1-flash', name: 'MiniMax-M3.1-Flash', credits: 'x0.08', ctx: 1000000, out: 128000, img: true },
  { id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro', credits: 'x0.51', ctx: 1000000, out: 128000, img: true },
  { id: 'step-5', name: 'Step-5', credits: 'x0.33', ctx: 1000000, out: 64000, img: true },
  { id: 'mimo-v2.6-pro', name: 'Xiaomi MiMo-V2.6-Pro', credits: 'x0.13', ctx: 1000000, out: 64000, img: true },
]

const FRIENDLY_FALLBACK = new Set([
  'deepseek-v4.1-flash',
  'glm-5.4',
  'glm-5.2',
  'kimi-k3-1',
  'kimi-k2.8-preview',
  'deepseek-v4-pro',
])

export function fallbackCatalog() {
  return FALLBACK_MODELS.map((model) => {
    const friendly = FRIENDLY_FALLBACK.has(model.id)
    return { ...model, onlyReasoning: !friendly, canDisable: friendly, friendly }
  })
}

const EXCLUDED_ID = /^(codewise-|completion-|wb-lite$|default$|default-|auto$|hunyuan-3b$|hunyuan-7b|deepseek-v3-0324-taco)/
const EXCLUDED_TAG = /(text-to-image|image-to-image|text-to-video|image-to-video)/

function dataDir() {
  const home = process.env.WORKBUDDY_HOME?.trim() || process.env.CODEBUDDY_CONFIG_DIR?.trim()
  if (home) return home
  return path.join(os.homedir(), '.workbuddy')
}

function candidateFiles(root, depth = 0, out = []) {
  if (depth > 5) return out
  let entries = []
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    const full = path.join(root, entry.name)
    if (entry.isDirectory()) candidateFiles(full, depth + 1, out)
    else if (entry.name === 'wb-product-config.json' || /^acc-product-config-v3.*\.json$/.test(entry.name)) out.push(full)
  }
  return out
}

function pickModelArray(json) {
  const fromSnapshot = json?.['product-config-snapshot']?.data?.models
  if (Array.isArray(fromSnapshot)) return fromSnapshot
  const direct = json?.data?.models ?? json?.models
  if (Array.isArray(direct)) return direct
  return []
}

/** 取 agents[name="cli"].models（当前对用户开放的聊天模型 ID）。 */
function pickAgentCliIds(json) {
  const agents = json?.['product-config-snapshot']?.data?.agents ?? json?.data?.agents ?? json?.agents
  if (!Array.isArray(agents)) return null
  for (const agent of agents) {
    if (agent && typeof agent === 'object' && agent.name === 'cli' && Array.isArray(agent.models)) {
      const ids = agent.models.filter((id) => typeof id === 'string' && id !== '')
      return ids.length > 0 ? ids : null
    }
  }
  return null
}

export function normalizeEntry(entry) {
  if (entry === null || typeof entry !== 'object') return undefined
  const id = typeof entry.id === 'string' ? entry.id.trim() : ''
  const name = typeof entry.name === 'string' ? entry.name.trim() : ''
  if (id === '' || name === '') return undefined
  if (EXCLUDED_ID.test(id)) return undefined
  if (Array.isArray(entry.tags) && entry.tags.some((tag) => EXCLUDED_TAG.test(String(tag)))) return undefined
  if (entry.supportsToolCall === false) return undefined
  if (entry.disabled === true) return undefined
  const ctx = Number(entry.maxInputTokens ?? entry.maxAllowedSize ?? 0) || 0
  const out = Number(entry.maxOutputTokens ?? 0) || 0
  const img = entry.supportsImages === true && entry.disabledMultimodal !== true
  const credits = typeof entry.credits === 'string' ? entry.credits : ''
  const onlyReasoning = entry.onlyReasoning === true
  const canDisable = entry.canDisableThinking === true || entry.reasoning?.canDisableThinking === true
  return { id, name, credits, ctx, out, img, onlyReasoning, canDisable, friendly: !onlyReasoning || canDisable }
}

const LIVE_CATALOG_TTL_MS = 30 * 60 * 1000
const DISK_CATALOG_TTL_MS = 24 * 60 * 60 * 1000
let liveCatalogCache = { fetchedAt: 0, models: null }

/** 去重并按 cliIds 过滤/排序；cliIds 为空或无交集时退回全部归一化条目。 */
function buildOrderedModels(rawModels, cliIds) {
  const byId = new Map()
  const seenNames = new Set()
  for (const entry of Array.isArray(rawModels) ? rawModels : []) {
    const model = normalizeEntry(entry)
    if (!model || byId.has(model.id) || seenNames.has(model.name)) continue
    byId.set(model.id, model)
    seenNames.add(model.name)
  }
  if (Array.isArray(cliIds) && cliIds.length > 0) {
    const ordered = cliIds.map((id) => byId.get(id)).filter(Boolean)
    if (ordered.length > 0) return ordered
  }
  return [...byId.values()]
}

function readDiskCatalogCache(cacheFile, nowMs = Date.now()) {
  if (typeof cacheFile !== 'string' || cacheFile === '') return null
  try {
    if (!fs.existsSync(cacheFile)) return null
    const parsed = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
    const models = parsed?.models
    const fetchedAt = Number(parsed?.fetchedAt)
    if (!Array.isArray(models) || models.length === 0) return null
    if (!Number.isFinite(fetchedAt) || nowMs - fetchedAt >= DISK_CATALOG_TTL_MS) return null
    return models
  } catch {
    return null
  }
}

export function setLiveCatalog(models, fetchedAt = Date.now(), { persistTo = null } = {}) {
  if (Array.isArray(models) && models.length > 0) {
    liveCatalogCache = { fetchedAt, models }
    if (typeof persistTo === 'string' && persistTo !== '') {
      try {
        fs.mkdirSync(path.dirname(persistTo), { recursive: true })
        const tmp = `${persistTo}.tmp-${process.pid}`
        fs.writeFileSync(tmp, JSON.stringify({ version: 1, fetchedAt, models }), 'utf8')
        fs.renameSync(tmp, persistTo)
      } catch {
        // best-effort disk cache
      }
    }
  }
}

export function getLiveCatalog(nowMs = Date.now()) {
  if (Array.isArray(liveCatalogCache.models) && liveCatalogCache.models.length > 0 && nowMs - liveCatalogCache.fetchedAt < LIVE_CATALOG_TTL_MS) {
    return liveCatalogCache.models
  }
  return null
}

export function clearLiveCatalog() {
  liveCatalogCache = { fetchedAt: 0, models: null }
}

function catalogOrigin(baseURL) {
  try {
    return new URL(baseURL || 'https://copilot.tencent.com/v2').origin
  } catch {
    return 'https://copilot.tencent.com'
  }
}

export async function fetchLiveCatalog(account, fetchImpl = globalThis.fetch) {
  if (!account?.token) return { ok: false, error: '缺少 accessToken' }
  const origin = catalogOrigin(account.baseURL)
  const headers = {
    Authorization: `Bearer ${account.token}`,
    Accept: 'application/json',
    Origin: 'https://www.workbuddy.cn',
    Referer: 'https://www.workbuddy.cn/',
    'User-Agent': 'WorkBuddy/5.13.2 WorkBuddy/5.13.2',
  }
  if (account.enterpriseId) {
    headers['X-Enterprise-Id'] = String(account.enterpriseId)
  }
  try {
    const response = await fetchImpl(`${origin}/v2/enterprises/personal/models`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(12_000),
    })
    const text = await response.text().catch(() => '')
    let parsed = null
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = null
    }
    if (!response.ok || parsed?.code !== 0) {
      return { ok: false, error: String(parsed?.message || `HTTP ${response.status}`) }
    }
    const data = parsed?.data && typeof parsed.data === 'object' ? parsed.data : {}
    const rawModels = Array.isArray(data.models) ? data.models : []
    const agents = Array.isArray(data.agents) ? data.agents : []
    let cliIds = null
    for (const agent of agents) {
      if (agent && typeof agent === 'object' && agent.name === 'cli' && Array.isArray(agent.models)) {
        cliIds = agent.models.filter((id) => typeof id === 'string' && id !== '')
        break
      }
    }
    const models = buildOrderedModels(rawModels, cliIds)
    if (models.length === 0) return { ok: false, error: '上游模型目录为空' }
    return { ok: true, models }
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) }
  }
}

export function loadCatalog(rootDir = dataDir(), { cacheFile = null } = {}) {
  const live = getLiveCatalog()
  if (live !== null) return { source: 'live', models: live }
  const cached = readDiskCatalogCache(cacheFile)
  if (cached !== null) return { source: 'cache', path: cacheFile, models: cached }
  const files = candidateFiles(rootDir)
  let best = { rank: -1, models: [], path: '' }
  for (const file of files) {
    let parsed = null
    let raw = []
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      raw = pickModelArray(parsed)
    } catch {
      continue
    }
    if (raw.length === 0) continue
    const models = buildOrderedModels(raw, pickAgentCliIds(parsed))
    if (models.length === 0) continue
    const scoped = path.basename(file) === 'wb-product-config.json'
    const rank = (scoped ? 100000 : 0) + models.length
    if (rank > best.rank) best = { rank, models, path: file }
  }
  if (best.models.length === 0) return { source: 'fallback', models: fallbackCatalog() }
  return { source: 'local', path: best.path, models: best.models }
}

export function selectModels(models, wanted) {
  if (!Array.isArray(wanted) || wanted.length === 0) return models
  const allow = new Set(wanted.map((id) => String(id)))
  const picked = models.filter((model) => allow.has(model.id))
  return picked.length > 0 ? picked : models
}
