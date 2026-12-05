import type { ShareExpiry } from './expiry.js'

/** 第三方粘贴服务：默认 pastes.dev 的兼容接口，返回的地址就是分享链接里携带的读取地址 */
export const DEFAULT_PASTE_ENDPOINT = 'https://api.pastes.dev/post'

/** 读取分享内容时允许的来源；配置里的上传/代理地址主机名也会加入 */
export const PASTE_HOSTS: readonly string[] = [
  'pastes.dev',
  'api.pastes.dev',
  'gist.githubusercontent.com',
]

/** 用户部署的 enclosed.cc 转发 Worker：服务端 TTL + 阅后即焚 */
export const DEFAULT_ENCLOSED_ENDPOINT = 'https://worker.fur0.com'

/** 分享链接默认指向的线上站点（APK 里页面地址是 127.0.0.1，必须用公网地址） */
export const DEFAULT_SHARE_SITE_BASE = 'https://chat-unrestricted.fur0.com'

/** 内置存储服务：enclosed（服务端过期/焚毁）、pastes.dev（免令牌）、GitHub Gist（需令牌）、自定义 */
export type PasteServiceId = 'enclosed' | 'pastes' | 'gist' | 'custom'

export const PASTE_SERVICE_IDS: readonly PasteServiceId[] = ['enclosed', 'pastes', 'gist', 'custom']

export const isPasteServiceId = (value: unknown): value is PasteServiceId =>
  typeof value === 'string' && (PASTE_SERVICE_IDS as readonly string[]).includes(value)

export type PasteServiceCapabilities = {
  /** 服务端支持设置过期时间 */
  expiry: boolean
  /** 服务端支持删除 */
  delete: boolean
  /** 服务端支持覆盖原内容 */
  overwrite: boolean
}

export const PASTE_SERVICE_CAPABILITIES: Record<PasteServiceId, PasteServiceCapabilities> = {
  enclosed: { expiry: true, delete: true, overwrite: false },
  pastes: { expiry: false, delete: false, overwrite: false },
  gist: { expiry: false, delete: true, overwrite: true },
  custom: { expiry: false, delete: false, overwrite: false },
}

/** enclosed 接口的 TTL 限制：最短 600 秒、最长 30 天 */
export const ENCLOSED_MIN_TTL_SECONDS = 600
export const ENCLOSED_MAX_TTL_SECONDS = 2_592_000

/** 把界面的有效期映射成 enclosed 的 ttlInSeconds；「永不过期」按服务端上限 30 天处理 */
export const enclosedTtlSeconds = (expiry: ShareExpiry): number => {
  switch (expiry) {
    case '1h':
      return 3_600
    case '24h':
      return 86_400
    case '7d':
      return 604_800
    default:
      return ENCLOSED_MAX_TTL_SECONDS
  }
}

/** 从 enclosed 的 GET 响应里取 payload；结构不对返回 null */
export const enclosedNotePayload = (body: string): string | null => {
  try {
    const parsed: unknown = JSON.parse(body)
    if (typeof parsed !== 'object' || parsed === null) {
      return null
    }
    const note = (parsed as Record<string, unknown>).note
    if (typeof note !== 'object' || note === null) {
      return null
    }
    const payload = (note as Record<string, unknown>).payload
    return typeof payload === 'string' ? payload : null
  } catch {
    return null
  }
}

const normalizedBase = (endpoint: string): string => endpoint.trim().replace(/\/+$/, '')

/**
 * 通过自建 Worker 把密文存到 enclosed.cc：过期由服务端按 TTL 执行，
 * 阅后即焚由服务端在首次读取后删除（deleteAfterReading）。
 */
export const uploadEnclosed = async (
  endpoint: string,
  payload: string,
  options: { ttlInSeconds: number; deleteAfterReading: boolean },
  signal?: AbortSignal
): Promise<string> => {
  const base = normalizedBase(endpoint)
  if (!/^https?:\/\//i.test(base)) {
    throw new Error('invalid enclosed endpoint')
  }
  const response = await fetch(`${base}/api/notes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      payload,
      ttlInSeconds: Math.min(
        ENCLOSED_MAX_TTL_SECONDS,
        Math.max(ENCLOSED_MIN_TTL_SECONDS, Math.round(options.ttlInSeconds))
      ),
      deleteAfterReading: options.deleteAfterReading,
      // 加密与序列化都由本应用完成，这里只是让服务端字段合法
      serializationFormat: 'cbor-array',
      encryptionAlgorithm: 'aes-256-gcm',
      isPublic: true,
    }),
    // 8 秒内没有响应就认为不可用，交给上层回退 pastes.dev
    signal: signal ?? AbortSignal.timeout(8_000),
    referrerPolicy: 'no-referrer',
  })
  if (!response.ok) {
    throw new Error(`enclosed upload failed: ${response.status}`)
  }
  const body: unknown = await response.json()
  const noteId =
    typeof body === 'object' && body !== null
      ? (body as Record<string, unknown>).noteId
      : undefined
  if (typeof noteId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(noteId)) {
    throw new Error('enclosed upload returned no note id')
  }
  return `${base}/api/notes/${noteId}`
}

/** GitHub Gist：文件名固定，覆盖时同名文件即整体替换 */
const GIST_FILE_NAME = 'chat-demo-share.txt'

/** 从 Gist 响应里取 raw 地址；结构不对返回 null */
export const gistRawUrl = (response: unknown): string | null => {
  if (typeof response !== 'object' || response === null) {
    return null
  }
  const files = (response as Record<string, unknown>).files
  if (typeof files !== 'object' || files === null) {
    return null
  }
  const entry = (files as Record<string, unknown>)[GIST_FILE_NAME]
  if (typeof entry !== 'object' || entry === null) {
    return null
  }
  const raw = (entry as Record<string, unknown>).raw_url
  return typeof raw === 'string' && /^https:\/\//i.test(raw) ? raw : null
}

/**
 * 用 GitHub 令牌创建公开 Gist，返回 raw 地址。
 * 令牌只需 gist 权限，仅存本机；Gist 可覆盖、可删除，但没有过期时间。
 */
export const uploadGist = async (
  token: string,
  content: string,
  signal?: AbortSignal
): Promise<string> => {
  const trimmed = token.trim()
  if (trimmed === '') {
    throw new Error('missing gist token')
  }
  const response = await fetch('https://api.github.com/gists', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${trimmed}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      description: 'chat-demo-unrestricted share',
      public: true,
      files: { [GIST_FILE_NAME]: { content } },
    }),
    signal: signal ?? AbortSignal.timeout(15_000),
    referrerPolicy: 'no-referrer',
  })
  if (!response.ok) {
    throw new Error(`gist upload failed: ${response.status}`)
  }
  const url = gistRawUrl(await response.json())
  if (url === null) {
    throw new Error('gist upload returned no raw url')
  }
  return url
}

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
    // 上传不能无限等待：enclosed 不可用时才能及时回退到 pastes.dev
    signal: signal ?? AbortSignal.timeout(15_000),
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
      const parsed = JSON.parse(trimmed) as {
        content?: unknown
        note?: { payload?: unknown }
      }
      if (typeof parsed.content === 'string') {
        return parsed.content
      }
      // enclosed：{note:{payload}}
      if (typeof parsed.note === 'object' && parsed.note !== null) {
        if (typeof parsed.note.payload === 'string') {
          return parsed.note.payload
        }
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
    signal: signal ?? AbortSignal.timeout(20_000),
    referrerPolicy: 'no-referrer',
  })
  if (!response.ok) {
    const error = new Error(`paste fetch failed: ${response.status}`) as Error & {
      status?: number
    }
    error.status = response.status
    throw error
  }
  return unwrapPasteBody(await response.text())
}

/** 只有已知粘贴服务（或设置里填的上传地址）才允许拉取，避免链接把页面当任意请求代理 */
export const isAllowedPasteUrl = (url: string, ...endpoints: string[]): boolean => {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false
    }
    const hosts = new Set(PASTE_HOSTS)
    for (const endpoint of endpoints) {
      try {
        hosts.add(new URL(endpoint).hostname)
      } catch {
        // 地址无效时跳过
      }
    }
    return hosts.has(parsed.hostname)
  } catch {
    return false
  }
}
