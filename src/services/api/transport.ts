import { translate, type TranslationMessage } from '../../i18n/index.js'
import type { ApiErrorBody } from './types.js'
import { useSettings } from '../settings.js'
export const API_ORIGIN = __API_ORIGIN__
export type ApiErrorKind =
  /** 非 2xx 响应 */
  | 'http'
  /** 流中返回的错误帧（如等待生成超时），随后连接关闭 */
  | 'stream'
  /** 请求没有到达服务端（断网、跨域被拦截等） */
  | 'network'
  /** 流在 message_stop 之前结束 */
  | 'interrupted'
  /** 响应不符合协议（如非 SSE 响应） */
  | 'protocol'

export class ApiError extends Error {
  readonly localMessage?: TranslationMessage

  readonly kind: ApiErrorKind
  readonly status?: number

  constructor(kind: ApiErrorKind, message: string | TranslationMessage, status?: number) {
    super(typeof message === 'string' ? message : translate(message.key, message.params))
    this.name = 'ApiError'
    this.kind = kind
    this.status = status
    this.localMessage = typeof message === 'string' ? undefined : message
  }
}

const isErrorBody = (value: unknown): value is ApiErrorBody =>
  typeof value === 'object' &&
  value !== null &&
  'error' in value &&
  typeof (value as ApiErrorBody).error?.message === 'string'

export const readErrorResponse = async (
  response: Response,
  kind: 'http' | 'protocol' = 'http',
  fallback = response.statusText
): Promise<ApiError> => {
  const text = await response.text().catch(() => '')
  let message = text || fallback
  try {
    const body: unknown = JSON.parse(text)
    if (isErrorBody(body)) {
      message = body.error.message
    }
  } catch {
    // 非 JSON 响应体直接展示原文
  }
  return new ApiError(kind, message, response.status)
}

/** 遥测开关「API 请求不携带 Referer」生效时的 fetch referrerPolicy，否则 undefined（浏览器默认） */
export const apiReferrerPolicy = (): ReferrerPolicy | undefined =>
  useSettings.getState().stripApiReferrer ? 'no-referrer' : undefined

export const requireOfficialProvider = (apiKey?: string) => {
  if (useSettings.getState().apiProvider === 'other') {
    throw new ApiError('protocol', 'This API is only available with DeepSeek Official')
  }
  if (apiKey !== undefined && apiKey !== useSettings.getState().officialApiKey) {
    throw new ApiError('protocol', 'Provider or credential changed; retry the request')
  }
}

export const request = async (
  url: string,
  init: RequestInit,
  networkMessage?: TranslationMessage
): Promise<Response> => {
  // All official-only endpoints are guarded centrally, including balance, speech, files and beta.
  const target = new URL(url, 'https://localhost')
  const official = new URL(API_ORIGIN, 'https://localhost')
  if (
    target.origin === official.origin &&
    target.pathname.startsWith(official.pathname.replace(/\/$/, '')) &&
    useSettings.getState().apiProvider === 'other'
  ) {
    requireOfficialProvider()
  }
  let response: Response
  try {
    // 遥测开关：API 请求不携带 Referer（Origin 由浏览器强制添加，脚本无法去除）
    const referrerPolicy = apiReferrerPolicy()
    response = await fetch(url, referrerPolicy ? { ...init, referrerPolicy } : init)
  } catch (error) {
    if (init.signal?.aborted) {
      throw error
    }
    throw new ApiError(
      'network',
      networkMessage ?? (error instanceof Error ? error.message : String(error))
    )
  }
  if (!response.ok) {
    throw await readErrorResponse(response)
  }
  return response
}
