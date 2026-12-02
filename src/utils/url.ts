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
 * 十进制/十六进制 IPv4（2130706433、0x7f.1）由 WHATWG URL 解析器归一成点分形式后再进来。
 */
const blockedIpv4 = (a: number, b: number): boolean => {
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
    return blockedIpv4(octets[0], octets[1])
  }
  // nip.io / sslip.io 这类「把 IP 拼进域名首段」的解析服务：首段是点分 IPv4 就按 IP 处理
  const embedded = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\./)
  if (embedded) {
    const octets = embedded.slice(1).map(Number)
    if (octets.some((value) => value > 255)) {
      return true
    }
    if (blockedIpv4(octets[0], octets[1])) {
      return true
    }
  }
  if (host.includes(':')) {
    if (host === '::1' || host === '0:0:0:0:0:0:0:1') {
      return true
    }
    const mapped = host.replace(/^::ffff:/, '')
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(mapped)) {
      return isBlockedWebHost(mapped)
    }
    // 十六进制映射形式 ::ffff:7f00:1 == 127.0.0.1
    const hexMapped = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)
    if (hexMapped && host.startsWith('::ffff:')) {
      const high = Number.parseInt(hexMapped[1], 16)
      const low = Number.parseInt(hexMapped[2], 16)
      if (blockedIpv4((high >> 8) & 255, high & 255)) {
        return true
      }
      if (blockedIpv4((low >> 8) & 255, low & 255)) {
        return true
      }
    }
    if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) {
      return true
    }
  }
  return false
}
