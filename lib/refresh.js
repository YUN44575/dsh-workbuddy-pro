/**
 * WorkBuddy accessToken 自动续期（通过官方 refreshToken 端点）。
 *
 * 仅在存在有效 `refreshToken` 且发生 401 或用户手动触发时调用；
 * 不会伪造任何设备指纹字段。
 */

function refreshOrigin(baseURL) {
  try {
    return new URL(baseURL || 'https://copilot.tencent.com/v2').origin
  } catch {
    return 'https://copilot.tencent.com'
  }
}

export async function refreshAccountToken(account, fetchImpl = globalThis.fetch) {
  const rt = typeof account?.refreshToken === 'string' ? account.refreshToken.trim() : ''
  if (rt === '') {
    return { ok: false, status: 0, message: '该账号没有 refreshToken' }
  }
  const origin = refreshOrigin(account.baseURL)
  const headers = {
    Accept: 'application/json, text/plain, */*',
    'X-Requested-With': 'XMLHttpRequest',
    Origin: 'https://www.workbuddy.cn',
    Referer: 'https://www.workbuddy.cn/',
    'User-Agent': 'WorkBuddy/5.13.2 WorkBuddy/5.13.2',
    'X-Refresh-Token': rt,
    'X-Auth-Refresh-Source': 'workbuddy',
  }
  if (account.enterpriseId) {
    headers['X-Enterprise-Id'] = String(account.enterpriseId)
  }
  try {
    const response = await fetchImpl(`${origin}/v2/plugin/auth/token/refresh`, {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(15_000),
    })
    const text = await response.text().catch(() => '')
    let parsed = null
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = null
    }
    const data = parsed?.data
    if (
      response.ok &&
      parsed?.code === 0 &&
      typeof data?.accessToken === 'string' &&
      data.accessToken.trim() !== ''
    ) {
      const nextRefresh =
        typeof data.refreshToken === 'string' && data.refreshToken.trim() !== '' ? data.refreshToken.trim() : rt
      return {
        ok: true,
        status: response.status,
        accessToken: data.accessToken.trim(),
        refreshToken: nextRefresh,
      }
    }
    return {
      ok: false,
      status: response.status,
      message: String(parsed?.message || parsed?.msg || `HTTP ${response.status}`),
    }
  } catch (error) {
    return {
      ok: false,
      status: 0,
      message: `刷新令牌网络错误：${error?.message ?? error}`,
    }
  }
}
