/** 第三方粘贴服务：默认 pastes.dev 的兼容接口，返回的地址就是分享链接里携带的读取地址 */
export const DEFAULT_PASTE_ENDPOINT = 'https://api.pastes.dev/post'

/** 读取分享内容时允许的来源；自定义上传地址的主机名会自动加入 */
export const PASTE_HOSTS: readonly string[] = ['pastes.dev', 'api.pastes.dev']

export const normalizePasteEndpoint = (value: string): string => {
  const trimmed = value.trim()
  return /^https?:\/\/[^/]+/i.test(trimmed) ? trimmed : DEFAULT_PASTE_ENDPOINT
}

const parseKey = (text: string): string | null => {
  const body = text.trim()
  if (body === '') {
    return null
  }
  if (body.startsWith('{')) {
    try {
      const parsed = JSON.parse(body) as { key?: unknown; url?: unknown }
      if (typeof parsed.key === 'string') {
        return parsed.key.trim()
      }
      if (typeof parsed.url === 'string') {
        return parsed.url.trim()
      }
    } catch {
      return null
    }
    return null
  }
  return body
}

const toPasteUrl = (endpoint: string, key: string): string | null => {
  if (/^https?:\/\//i.test(key)) {
    return key
  }
  const clean = key.replace(/^\/+/, '')
  if (!/^[A-Za-z0-9._~-]{1,200}$/.test(clean)) {
    return null
  }
  return `${new URL(endpoint).origin}/${clean}`
}

/** 上传分享载荷，返回可直接读取的地址；失败抛错由调用方提示 */
export const uploadPaste = async (
  endpoint: string,
  body: string,
  signal?: AbortSignal
): Promise<string> => {
  const response = await fetch(normalizePasteEndpoint(endpoint), {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body,
    signal,
    referrerPolicy: 'no-referrer',
  })
  if (!response.ok) {
    throw new Error(`paste upload failed: ${response.status}`)
  }
  const key = parseKey(await response.text())
  const url = key === null ? null : toPasteUrl(endpoint, key)
  if (!url) {
    throw new Error('paste upload returned no address')
  }
  return url
}

/** 粘贴服务可能把内容包成 {"content": "..."}，两种形态都接受 */
const unwrapPasteBody = (text: string): string => {
  const trimmed = text.trim()
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { content?: unknown }
      if (typeof parsed.content === 'string') {
        return parsed.content
      }
    } catch {
      // 不是 JSON 包装，按原文返回
    }
  }
  return trimmed
}

export const fetchPaste = async (url: string, signal?: AbortSignal): Promise<string> => {
  const response = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'text/plain' },
    signal,
    referrerPolicy: 'no-referrer',
  })
  if (!response.ok) {
    throw new Error(`paste fetch failed: ${response.status}`)
  }
  return unwrapPasteBody(await response.text())
}

/** 只有已知粘贴服务（或设置里填的上传地址）才允许拉取，避免链接把页面当任意请求代理 */
export const isAllowedPasteUrl = (url: string, endpoint: string): boolean => {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false
    }
    const hosts = new Set(PASTE_HOSTS)
    try {
      hosts.add(new URL(endpoint).hostname)
    } catch {
      // 上传地址无效时只用内置名单
    }
    return hosts.has(parsed.hostname)
  } catch {
    return false
  }
}
