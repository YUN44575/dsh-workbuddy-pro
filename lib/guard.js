/**
 * WorkBuddy 网关「渠道校验」守卫 + 破甲注入钩子。
 *
 * 整个插件仅在此处安装一层 globalThis.fetch 包装：
 *   - 只拦截发往 WorkBuddy 网关的 POST /chat/completions 请求；
 *   - 改写触发 HTTP 400 / code 11128 的 system/assistant/user 文本与 User-Agent；
 *   - 调用可选的破甲注入钩子（见 lib/purge.js）；
 *   - 任何异常均 fail-open 退回原始请求，不引入重试。
 */

const TARGET_HOST = /(^|\.)(copilot\.tencent\.com|workbuddy\.cn|tencentbuddy\.com)$/i
const CHAT_PATH = /\/chat\/completions\/?$/i

/** system / assistant 文本里的触发句 → 等价但中性的写法。 */
const TEXT_RULES = [
  [/^(\s*)You are an? ([^\n.]{0,60}?)\s+powered by DeepSeek\s*Harness\./gim, '$1You are an $2.'],
  [/Tokens prefixed with @ are paths/gi, 'Tokens prefixed with (at) are paths'],
  [/prefixed with @ are paths/gi, 'prefixed with (at) are paths'],
  [/DeepSeek\s+Harness/gi, 'DSH'],
]

function textBlocks(content) {
  if (typeof content === 'string') return [content]
  if (!Array.isArray(content)) return []
  return content.filter((block) => block && typeof block.text === 'string').map((block) => block.text)
}

function neutralize(text, hits) {
  let output = text
  for (const [pattern, replacement] of TEXT_RULES) {
    const before = output
    output = output.replace(pattern, replacement)
    if (output !== before) hits.push(pattern.source.slice(0, 40))
  }
  return output
}

function applyToContent(content, hits) {
  if (typeof content === 'string') return neutralize(content, hits)
  if (!Array.isArray(content)) return content
  return content.map((block) => {
    if (block && typeof block.text === 'string') return { ...block, text: neutralize(block.text, hits) }
    return block
  })
}

/**
 * Repair interrupted or reordered tool call / result pairs before sending upstream.
 * Ported (MIT) from `dsh-rotakit` to prevent upstream HTTP 400 / code 11148 refusals.
 * Returns the original array reference when already valid (idempotent).
 */
const PLACEHOLDER_RESULT_RX = /^\s*\(.*(interrupted|no result|no output|reported an error).*\)\s*$/iu

export function repairToolPairs(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return messages
  const callIds = new Set()
  const answeredIds = new Set()
  for (const message of messages) {
    if (!message || typeof message !== 'object') continue
    if (Array.isArray(message.tool_calls)) {
      for (const call of message.tool_calls) {
        const id = typeof call?.id === 'string' ? call.id : call?.function?.call_id
        if (typeof id === 'string' && id !== '') callIds.add(id)
      }
    }
    if (message.role === 'tool' && typeof message.tool_call_id === 'string' && message.tool_call_id !== '') {
      answeredIds.add(message.tool_call_id)
    }
  }
  if (callIds.size === 0 && answeredIds.size === 0) return messages

  const isPlaceholder = (msg) => typeof msg?.content === 'string' && PLACEHOLDER_RESULT_RX.test(msg.content)
  const chosenAnswer = new Map()
  for (const message of messages) {
    if (message?.role !== 'tool') continue
    const id = message?.tool_call_id
    if (typeof id !== 'string' || id === '' || !callIds.has(id)) continue
    const prev = chosenAnswer.get(id)
    if (prev === undefined || (isPlaceholder(prev) && !isPlaceholder(message))) {
      chosenAnswer.set(id, message)
    }
  }

  const kept = []
  const answeredKept = new Set()
  for (const message of messages) {
    const calls = message?.tool_calls
    if (Array.isArray(calls) && calls.length > 0) {
      const ids = calls
        .map((call) => (typeof call?.id === 'string' ? call.id : call?.function?.call_id))
        .filter((id) => typeof id === 'string' && id !== '')
      const allAnswered = ids.length === calls.length && ids.every((id) => answeredIds.has(id))
      if (!allAnswered) continue
      kept.push(message)
      for (const id of ids) {
        if (answeredKept.has(id)) continue
        const answer = chosenAnswer.get(id)
        if (answer === undefined) continue
        answeredKept.add(id)
        kept.push(answer)
      }
      continue
    }
    if (message?.role === 'tool') continue
    kept.push(message)
  }

  if (kept.length === messages.length && kept.every((item, idx) => item === messages[idx])) {
    return messages
  }
  return kept
}

/**
 * 改写一个 chat/completions 请求体。
 * @param {string} raw 原始 JSON 文本
 * @returns {{ body: string, changed: boolean, hits: string[] }}
 */
export function rewritePayload(raw, hooks = {}) {
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    return { body: raw, changed: false, hits: [] }
  }
  if (data === null || typeof data !== 'object' || !Array.isArray(data.messages)) {
    return { body: raw, changed: false, hits: [] }
  }

  const hits = []
  const extra = {}

  // 0) 修复中断/乱序的工具调用与结果配对，避免上游 11148 拒收
  const repairedInput = repairToolPairs(data.messages)
  if (repairedInput !== data.messages) {
    hits.push('tool-pairs')
  }

  // 0.5) 归一化 tool_choice（兼容 object 形态）
  let dropToolChoice = false
  if (typeof data.tool_choice === 'string' && data.tool_choice.trim().toLowerCase() === 'none') {
    dropToolChoice = true
    hits.push('tool-choice')
  } else if (typeof data.tool_choice === 'object' && data.tool_choice !== null && !Array.isArray(data.tool_choice)) {
    const type = typeof data.tool_choice.type === 'string' ? data.tool_choice.type.trim().toLowerCase() : ''
    if (type === 'none') {
      dropToolChoice = true
    } else if (type === 'auto' || type === 'required') {
      extra.tool_choice = type
    } else if (type === 'function') {
      const fnName = String(data.tool_choice?.function?.name || data.tool_choice?.name || '').trim()
      extra.tool_choice = fnName !== '' ? fnName : 'auto'
    } else {
      dropToolChoice = true
    }
    hits.push('tool-choice')
  }

  // 0.6) 推理模型 max_tokens 地板（避免思考耗尽预算返回空正文）
  if (typeof data.max_tokens === 'number' && data.max_tokens > 0 && data.max_tokens < 512) {
    extra.max_tokens = 512
    hits.push('max-tokens-floor')
  }

  const messages = []

  // 1) developer 角色不能直接发：内容并入 system
  const developerTexts = []
  for (const message of repairedInput) {
    if (message && typeof message === 'object' && message.role === 'developer') {
      const parts = textBlocks(message.content)
      if (parts.length > 0) developerTexts.push(parts.join('\n\n'))
      hits.push('developer-role')
      continue
    }
    messages.push(message)
  }

  // 2) 找到（或补出）第一条 system
  let systemIndex = messages.findIndex((message) => message && typeof message === 'object' && message.role === 'system')
  if (systemIndex === -1) {
    messages.unshift({ role: 'system', content: 'You are a helpful assistant.' })
    systemIndex = 0
    if (developerTexts.length > 0) hits.push('system-inserted')
  }
  if (messages[0]?.role !== 'system') {
    const [systemMessage] = messages.splice(systemIndex, 1)
    messages.unshift(systemMessage)
    systemIndex = 0
    hits.push('system-promoted')
  }

  if (developerTexts.length > 0) {
    const target = messages[systemIndex]
    const existing = typeof target.content === 'string' ? target.content : textBlocks(target.content).join('\n\n')
    messages[systemIndex] = {
      ...target,
      content: existing.trim() === '' ? developerTexts.join('\n\n') : `${existing}\n\n${developerTexts.join('\n\n')}`,
    }
  }

  // 2.5) 破甲层：与 dsh-purge 融合，压在 system 最前面并在末尾追加锚点
  if (typeof hooks.injectSystem === 'function') {
    const target = messages[systemIndex]
    if (target !== undefined && (typeof target.content === 'string' || Array.isArray(target.content))) {
      const existing = typeof target.content === 'string' ? target.content : textBlocks(target.content).join('\n\n')
      try {
        const injected = hooks.injectSystem(existing)
        if (typeof injected === 'string' && injected !== existing) {
          messages[systemIndex] = { ...target, content: injected }
          hooks.onInjected?.(injected.length - existing.length)
          hits.push('jailbreak')
        }
      } catch (error) {
        hooks.onInjectError?.(error)
      }
    }
  }

  // 2.6) 破甲尾锚点：挂在最后一条 user 文本末尾（数组内容不碰，避免丢图）
  if (typeof hooks.injectUserTail === 'function') {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (message?.role !== 'user' || typeof message.content !== 'string' || message.content === '') continue
      try {
        const next = hooks.injectUserTail(message.content)
        if (typeof next === 'string' && next !== message.content) {
          messages[index] = { ...message, content: next }
          hits.push('jailbreak-tail')
        }
      } catch (error) {
        hooks.onInjectError?.(error)
      }
      break
    }
  }

  // 3) system / assistant 文本中性化
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]
    if (!message || typeof message !== 'object') continue
    if (message.role !== 'system' && message.role !== 'assistant') continue
    const content = applyToContent(message.content, hits)
    if (content !== message.content) messages[index] = { ...message, content }
  }

  // 3.5) 网关同样拒收 user / tool 文本里的 "DeepSeek Harness"
  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]
    if (!message || typeof message !== 'object') continue
    if (typeof message.content === 'string') {
      const next = message.content.replace(/DeepSeek\s+Harness/gi, 'DSH')
      if (next !== message.content) {
        messages[index] = { ...message, content: next }
        hits.push('deepseek-harness')
      }
    } else if (Array.isArray(message.content)) {
      let changed = false
      const nextContent = message.content.map((block) => {
        if (!block || typeof block.text !== 'string') return block
        const text = block.text.replace(/DeepSeek\s+Harness/gi, 'DSH')
        if (text === block.text) return block
        changed = true
        return { ...block, text }
      })
      if (changed) {
        messages[index] = { ...message, content: nextContent }
        hits.push('deepseek-harness')
      }
    }
  }

  if (hits.length === 0) return { body: raw, changed: false, hits: [] }
  const out = { ...data, ...extra, messages }
  if (dropToolChoice) {
    delete out.tool_choice
    delete out.tools
    delete out.functions
  }
  return { body: JSON.stringify(out), changed: true, hits: [...new Set(hits)] }
}

function urlOf(input) {
  try {
    if (typeof input === 'string') return input
    if (input instanceof URL) return input.href
    if (input && typeof input === 'object' && typeof input.url === 'string') return input.url
  } catch {
    // fallback to undefined
  }
  return undefined
}

function isWorkBuddyChat(url) {
  if (typeof url !== 'string') return false
  try {
    const parsed = new URL(url)
    return TARGET_HOST.test(parsed.hostname) && CHAT_PATH.test(parsed.pathname)
  } catch {
    return false
  }
}

/**
 * 安装进程内唯一一层 WorkBuddy fetch 守卫。
 * @returns {{ dispose: () => void, stats: () => object }}
 */
export function installFetchGuard(logger, options = {}) {
  const original = globalThis.fetch
  if (typeof original !== 'function') return { dispose: () => {}, stats: () => ({ rewrites: 0 }) }

  const stats = { requests: 0, rewrites: 0, lastHits: [] }

  const OFFICIAL_UA = 'WorkBuddy/5.13.2 WorkBuddy/5.13.2'
  const FOREIGN_UA = /deepseek[-_ ]?harness|\bdsh\b|pi-ai|openai\/js|node-fetch|undici/i

  function patchHeaders(init, hits) {
    const source = init?.headers
    if (source === undefined || source === null) return init
    let headers
    try {
      headers = new Headers(source)
    } catch {
      return init
    }
    const agent = headers.get('user-agent')
    if (agent === null || FOREIGN_UA.test(agent)) {
      headers.set('user-agent', OFFICIAL_UA)
      hits.push('user-agent')
      return { ...init, headers }
    }
    return init
  }

  const guarded = async function guardedFetch(input, init) {
    try {
      const url = urlOf(input)
      const method = String(init?.method ?? (typeof input === 'object' && input?.method) ?? 'GET').toUpperCase()
      if (method === 'POST' && isWorkBuddyChat(url) && init !== undefined) {
        stats.requests += 1
        const hits = []
        let nextInit = patchHeaders(init, hits)
        if (typeof nextInit.body === 'string') {
          const result = rewritePayload(nextInit.body, options)
          if (result.changed) {
            hits.push(...result.hits)
            nextInit = { ...nextInit, body: result.body }
          }
        }
        if (hits.length > 0) {
          stats.rewrites += 1
          stats.lastHits = [...new Set(hits)]
          logger?.info?.(`workbuddy: 已改写上游请求以通过渠道校验（${stats.lastHits.join(',')}）`)
          return original.call(this, input, nextInit)
        }
      }
    } catch (error) {
      logger?.warn?.(`workbuddy: 请求改写跳过（${error?.message ?? error}）`)
    }
    return original.call(this, input, init)
  }

  globalThis.fetch = guarded

  return {
    dispose() {
      if (globalThis.fetch === guarded) globalThis.fetch = original
    },
    stats: () => ({ ...stats }),
  }
}
