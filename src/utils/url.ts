/** 来自服务端或归档的链接会渲染成 href 或交给 window.open，只接受 HTTP / HTTPS。 */
export const isWebUrl = (value: string) => {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol)
  } catch {
    return false
  }
}

/**
 * Agent 抓取与 NanoVM 代理不得访问的主机：回环、RFC1918、链路本地、CGNAT、云元数据。
 * 只对字面 IP / 明确的本地域名拦截；IPv6 唯一本地地址只在含冒号时判断，避免误伤 facebook.com。
 */
export const isBlockedWebHost = (hostname: string): boolean => {
  const host = hostname.toLowerCase().trim().replace(/^\[|\]$/g, '')
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.lan')
  ) {
    return true
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number)
    if (octets.some((value) => value > 255)) {
      return true
    }
    const [a, b] = octets
    if (a === 127 || a === 10 || a === 0) {
      return true
    }
    if (a === 172 && b >= 16 && b <= 31) {
      return true
    }
    if (a === 192 && b === 168) {
      return true
    }
    if (a === 169 && b === 254) {
      return true
    }
    if (a === 100 && b >= 64 && b <= 127) {
      return true
    }
    return false
  }
  if (host.includes(':')) {
    if (host === '::1' || host === '0:0:0:0:0:0:0:1') {
      return true
    }
    const mapped = host.replace(/^::ffff:/, '')
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(mapped)) {
      return isBlockedWebHost(mapped)
    }
    if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) {
      return true
    }
  }
  return false
}
