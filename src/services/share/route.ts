import { useMemo, useSyncExternalStore } from 'react'
import { isShareEncryption, type ShareEncryption } from './crypto.js'

/**
 * 分享路由：`#/share/d/<载荷>` 自包含，`#/share/r/<粘贴地址>` 远端。
 * 用 hash 而不是路径，静态托管与 APK 本地文件都能直接打开。
 */
export type ShareRoute =
  | { kind: 'data'; data: string }
  | { kind: 'remote'; url: string }
  /** 加密 + 可选阅后即焚：密文在粘贴服务，密钥材料只在 # 片段里 */
  | {
      kind: 'sealed'
      url: string
      secret: string
      algorithm: ShareEncryption
      burn: boolean
      /** 过期时间（epoch ms）；0 表示永久 */
      expiresAt: number
      /** 是否设置了访问密码；此时 secret 是密码加密后的密文 */
      password: boolean
      /** PBKDF2 盐（仅密码模式） */
      salt: string
      id: string
    }

export const SHARE_ROUTE_PREFIX = '#/share/'

const DATA_SEGMENT = 'd/'
const REMOTE_SEGMENT = 'r/'
const SEALED_SEGMENT = 'e/'

const encodeUrl = (url: string): string => {
  const bytes = new TextEncoder().encode(url)
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const decodeUrl = (text: string): string | null => {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) {
    return null
  }
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/')
  try {
    const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4))
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index)
    }
    return new TextDecoder().decode(bytes)
  } catch {
    return null
  }
}

export const parseShareRoute = (hash: string): ShareRoute | null => {
  if (!hash.startsWith(SHARE_ROUTE_PREFIX)) {
    return null
  }
  const rest = hash.slice(SHARE_ROUTE_PREFIX.length)
  if (rest.startsWith(DATA_SEGMENT)) {
    const data = rest.slice(DATA_SEGMENT.length)
    return data === '' ? null : { kind: 'data', data }
  }
  if (rest.startsWith(REMOTE_SEGMENT)) {
    const url = decodeUrl(rest.slice(REMOTE_SEGMENT.length))
    return url === null || !/^https?:\/\//i.test(url) ? null : { kind: 'remote', url }
  }
  if (rest.startsWith(SEALED_SEGMENT)) {
    const json = decodeUrl(rest.slice(SEALED_SEGMENT.length))
    if (json === null) {
      return null
    }
    let value: unknown
    try {
      value = JSON.parse(json)
    } catch {
      return null
    }
    if (typeof value !== 'object' || value === null) {
      return null
    }
    const envelope = value as Record<string, unknown>
    const algorithm = envelope.a
    if (
      envelope.v !== 1 ||
      !isShareEncryption(algorithm) ||
      typeof envelope.u !== 'string' ||
      !/^https?:\/\//i.test(envelope.u) ||
      typeof envelope.s !== 'string' ||
      envelope.s === '' ||
      typeof envelope.i !== 'string' ||
      envelope.i === ''
    ) {
      return null
    }
    return {
      kind: 'sealed',
      url: envelope.u,
      secret: envelope.s,
      algorithm,
      burn: envelope.b === 1 || envelope.b === true,
      expiresAt: typeof envelope.x === 'number' && Number.isFinite(envelope.x) ? envelope.x : 0,
      password: envelope.p === 1 || envelope.p === true,
      salt: typeof envelope.k === 'string' ? envelope.k : '',
      id: envelope.i,
    }
  }
  return null
}

export const buildShareHash = (route: ShareRoute): string => {
  if (route.kind === 'data') {
    return `${SHARE_ROUTE_PREFIX}${DATA_SEGMENT}${route.data}`
  }
  if (route.kind === 'remote') {
    return `${SHARE_ROUTE_PREFIX}${REMOTE_SEGMENT}${encodeUrl(route.url)}`
  }
  const envelope = JSON.stringify({
    v: 1,
    a: route.algorithm,
    u: route.url,
    s: route.secret,
    b: route.burn ? 1 : 0,
    x: route.expiresAt,
    p: route.password ? 1 : 0,
    k: route.password ? route.salt : '',
    i: route.id,
  })
  return `${SHARE_ROUTE_PREFIX}${SEALED_SEGMENT}${encodeUrl(envelope)}`
}

/** 站点地址：设置优先，留空时用当前页面地址；file:// 等无法分享的来源返回 null */
export const resolveShareBase = (configured: string): string | null => {
  const fixed = configured.trim().replace(/\/+$/, '')
  if (fixed !== '') {
    return /^https?:\/\//i.test(fixed) ? fixed : null
  }
  const { protocol, host, pathname } = window.location
  if (protocol !== 'http:' && protocol !== 'https:') {
    return null
  }
  const path = pathname.replace(/\/index\.html?$/i, '').replace(/\/+$/, '')
  return `${protocol}//${host}${path}`
}

export const shareUrl = (base: string, route: ShareRoute): string =>
  `${base}/${buildShareHash(route)}`

const subscribeHash = (onChange: () => void) => {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

const readHash = (): string => window.location.hash

/** 订阅地址栏里的分享路由；无路由时为 null */
export const useShareRoute = (): ShareRoute | null => {
  const hash = useSyncExternalStore(subscribeHash, readHash, () => '')
  return useMemo(() => parseShareRoute(hash), [hash])
}

/** 关闭分享页，回到应用本体（replaceState 不会触发 hashchange，手动补一次） */
export const clearShareRoute = () => {
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
  window.dispatchEvent(new Event('hashchange'))
}
