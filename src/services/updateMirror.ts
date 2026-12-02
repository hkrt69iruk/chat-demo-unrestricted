/**
 * GitHub Release 下载源的镜像加速（移植自 Operit 的 `GithubReleaseUtil`）。
 *
 * github.com 的 Release 产物在国内经常超时或被拦，这里在官方地址前套一层公共
 * 镜像，先并行探测每个源，再按「能用的最快在前」排序，交给设置 → 关于的下载源
 * 弹窗选择。
 *
 * 浏览器和 Operit 的原生下载器有个关键差别：原生 `HttpURLConnection` 直接读得到
 * HTTP 状态码，浏览器跨域 `fetch` 只有在镜像回 `Access-Control-Allow-Origin` 时
 * 才读得到。多数镜像不回这个头，所以探测分两层：
 *
 *  1. 带 `Range` 的跨域 `fetch`：能拿到 206、`Content-Type` 和采样速度，还能
 *     识别「回了 200 的 HTML 错误页」这种假镜像；
 *  2. 跨域失败时改用 `no-cors` 再请求一次：只能确认「连得上」和首包延迟，
 *     拿不到状态码。
 *
 * 两层都拿不到结果的源才算不可用。官方 GitHub 地址同样走这两层，所以它一定
 * 会出现在候选里。
 */

import { isAndroidApp } from './update.js'

/** 官方 GitHub 地址的键名，排在候选列表首位 */
export const GITHUB_SOURCE_KEY = 'GitHub'
/**
 * 公共 GitHub 镜像（名称 → 前缀），与 Operit 保持一致。镜像可用性随时间变化，
 * 探测结果才是决定排序的依据。
 */
export const GITHUB_MIRRORS: Record<string, string> = {
  Ghfast: 'https://ghfast.top/',
  GhProxy: 'https://ghproxy.com/',
  GhProxyNet: 'https://ghproxy.net/',
  GhProxyMirror: 'https://mirror.ghproxy.com/',
  'Gh-Proxy': 'https://gh-proxy.com/',
  GitMirror: 'https://hub.gitmirror.com/',
  Moeyy: 'https://github.moeyy.xyz/',
  Workers: 'https://github.abskoop.workers.dev/',
  H233: 'https://gh.h233.eu.org/',
  GhProxyNetHyphen: 'https://gh-proxy.net/',
  JasonZeng: 'https://gh.jasonzeng.dev/',
  Monlor: 'https://gh.monlor.com/',
  FastGitCc: 'https://fastgit.cc/',
  Tbedu: 'https://github.tbedu.top/',
  FirewallLxstd: 'https://firewall.lxstd.org/',
  Ednovas: 'https://github.ednovas.xyz/',
  GeekerTao: 'https://ghfile.geekertao.top/',
  Chjina: 'https://gh.chjina.com/',
  Hwinzniej: 'https://ghpxy.hwinzniej.top/',
  CrashMc: 'https://cdn.crashmc.com/',
  Yylx: 'https://git.yylx.win/',
  Mrhjx: 'https://gitproxy.mrhjx.cn/',
  Cxkpro: 'https://ghproxy.cxkpro.top/',
  Xxooo: 'https://gh.xxooo.cf/',
  Limoruirui: 'https://github.limoruirui.com/',
  Llkk: 'https://gh.llkk.cc/',
  Npee: 'https://down.npee.cn/?',
  Nxnow: 'https://gh.nxnow.top/',
  Zwy: 'https://gh.zwy.one/',
  Monkeyray: 'https://ghproxy.monkeyray.net/',
  Xx9527: 'https://gh.xx9527.cn/',
}

export type DownloadSource = {
  /** 候选键名：`GitHub` 或镜像名 */
  key: string
  url: string
  /** 是否镜像（官方 GitHub 为 false） */
  mirror: boolean
}

/** 探测置信度：cors = 读到状态码/类型/速度；reach = 仅 no-cors 确认连得上 */
export type ProbeTier = 'cors' | 'reach'

export type SourceProbe = {
  key: string
  /** 是否可用 */
  ok: boolean
  /** 置信度档位；不可用时为 null */
  tier: ProbeTier | null
  /** 首包延迟（毫秒） */
  latencyMs: number | null
  /** 采样速度（字节/秒）；只在能读响应体（跨域探测）时测到 */
  bytesPerSec: number | null
  /** 不可用时的原因 */
  error: string | null
}

/** 跨域探测的采样大小，与 Operit 一致 */
const SAMPLE_BYTES = 256 * 1024
/** `no-cors` 探测只取 4 KiB：拿首包延迟就够排序，不必把整个文件拉下来 */
const REACH_BYTES = 4 * 1024
const PROBE_TIMEOUT_MS = 4_000

/** 只有 GitHub Release 的产物直链才套镜像 */
export const isGithubReleaseUrl = (url: string): boolean =>
  url.includes('github.com') && url.includes('/releases/download/')

/** 官方源 + 所有镜像，按 Operit 的顺序排列 */
export const getDownloadSources = (url: string): DownloadSource[] => {
  if (!isGithubReleaseUrl(url)) {
    return []
  }
  return [
    { key: GITHUB_SOURCE_KEY, url, mirror: false },
    ...Object.entries(GITHUB_MIRRORS).map(([key, prefix]) => ({
      key,
      url: `${prefix}${url}`,
      mirror: true,
    })),
  ]
}

const describeFailure = (error: unknown): string => {
  if (error instanceof DOMException && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
    return 'TIMEOUT'
  }
  const message = error instanceof Error ? error.message.trim() : ''
  if (!message) {
    return 'NETWORK_ERROR'
  }
  // 浏览器对跨域被拦、DNS 失败、连接中断都抛同一句 "Failed to fetch"。
  if (/failed to fetch|fetch failed|networkerror|network changed|connection/i.test(message)) {
    return 'NETWORK_ERROR'
  }
  return message
}

/** 到点就 abort：响应体读取也一起中断，慢镜像不会把探测卡死 */
const abortOnTimeout = (
  controller: AbortController,
  timeoutMs: number
): ReturnType<typeof setTimeout> =>
  setTimeout(
    () => controller.abort(new DOMException('Request timed out', 'TimeoutError')),
    timeoutMs
  )

type CorsProbe = { ok: true; latencyMs: number; bytesPerSec: number } | { ok: false; error: string }

/**
 * 跨域探测：读得到状态码、`Content-Type` 和响应体。
 *
 * 镜像必须回 206 才算可用——回 200 说明它没理 `Range` 头，直接把整个文件（或者
 * 自己的 HTML 错误页）塞了回来；`text/*` 的 206 同理，那是缓存代理的错误页。
 */
const probeCors = async (url: string): Promise<CorsProbe> => {
  const started = performance.now()
  const controller = new AbortController()
  const timer = abortOnTimeout(controller, PROBE_TIMEOUT_MS)
  try {
    const response = await fetch(url, {
      headers: { Range: `bytes=0-${SAMPLE_BYTES - 1}` },
      signal: controller.signal,
      cache: 'no-store',
    })
    if (response.status !== 206) {
      return {
        ok: false,
        error:
          response.status === 200
            ? 'HTTP 200 (no Range support)'
            : `HTTP ${response.status}`,
      }
    }
    const contentType = response.headers.get('content-type') ?? ''
    if (contentType.toLowerCase().startsWith('text/')) {
      return { ok: false, error: `HTTP 206 (${contentType})` }
    }

    let sampled = 0
    const reader = response.body?.getReader()
    if (reader) {
      try {
        while (sampled < SAMPLE_BYTES) {
          const { done, value } = await reader.read()
          if (done) {
            break
          }
          sampled += value.byteLength
        }
      } finally {
        // 只采样开头一段，读完就断开，别把整个 APK 拉下来。
        reader.cancel().catch(() => {})
      }
    }
    if (sampled <= 0) {
      return { ok: false, error: 'EMPTY_BODY' }
    }
    const elapsed = Math.max(1, Math.round(performance.now() - started))
    return {
      ok: true,
      latencyMs: Math.max(1, Math.round(performance.now() - started)),
      bytesPerSec: Math.round((sampled * 1000) / elapsed),
    }
  } catch (error) {
    return { ok: false, error: describeFailure(error) }
  } finally {
    clearTimeout(timer)
  }
}

type ReachProbe = { ok: true; latencyMs: number } | { ok: false; error: string }

/** `no-cors` 探测：只确认连得上，拿不到状态码，所以不能识别 404 / HTML 错误页 */
const probeReach = async (url: string): Promise<ReachProbe> => {
  const started = performance.now()
  const controller = new AbortController()
  const timer = abortOnTimeout(controller, PROBE_TIMEOUT_MS)
  try {
    await fetch(url, {
      headers: { Range: `bytes=0-${REACH_BYTES - 1}` },
      mode: 'no-cors',
      signal: controller.signal,
      cache: 'no-store',
    })
    return { ok: true, latencyMs: Math.max(1, Math.round(performance.now() - started)) }
  } catch (error) {
    return { ok: false, error: describeFailure(error) }
  } finally {
    clearTimeout(timer)
  }
}

/** 探测一个源：先跨域拿速度，拿不到再用 `no-cors` 确认可达性 */
export const probeSource = async (source: DownloadSource): Promise<SourceProbe> => {
  const cors = await probeCors(source.url)
  if (cors.ok) {
    return {
      key: source.key,
      ok: true,
      tier: 'cors',
      latencyMs: cors.latencyMs,
      bytesPerSec: cors.bytesPerSec,
      error: null,
    }
  }
  const reach = await probeReach(source.url)
  if (reach.ok) {
    return {
      key: source.key,
      ok: true,
      tier: 'reach',
      latencyMs: reach.latencyMs,
      bytesPerSec: null,
      error: null,
    }
  }
  return {
    key: source.key,
    ok: false,
    tier: null,
    latencyMs: null,
    bytesPerSec: null,
    error: cors.error,
  }
}

export const pendingProbe = (key: string): SourceProbe => ({
  key,
  ok: false,
  tier: null,
  latencyMs: null,
  bytesPerSec: null,
  error: null,
})

/**
 * 并行探测所有源，但限制同时在跑的个数。
 *
 * 浏览器和 Operit 的原生探测不一样：跨域探测要走预检，一次性把几十个请求打出去
 * 会把预检打挂——实测 32 个并发时连明确回 `Access-Control-Allow-Origin: *` 的
 * 镜像也会失败。小批量轮转之后同一批镜像都能正常读出状态码。
 */
export const probeSources = async (
  sources: DownloadSource[],
  onProbe: (probe: SourceProbe) => void,
  concurrency = 8
): Promise<void> => {
  let next = 0
  const workers = Array.from({ length: Math.min(concurrency, sources.length) }, async () => {
    while (next < sources.length) {
      const source = sources[next]
      next += 1
      onProbe(await probeSource(source))
    }
  })
  await Promise.all(workers)
}

export type RankedSource = DownloadSource & { probe: SourceProbe }

/**
 * 排序：能用的在前；同为可用时，先按置信度（跨域已验证 > 仅 no-cors 可达），
 * 再按采样速度，再按首包延迟；不能用的按名字收尾。名字作为最后的排序键，
 * 保证两次打开弹窗的顺序稳定，不会自己重排。
 */
export const rankSources = (
  sources: DownloadSource[],
  probes: Map<string, SourceProbe>
): RankedSource[] => {
  const ranked = sources.map((source) => ({
    ...source,
    probe: probes.get(source.key) ?? pendingProbe(source.key),
  }))
  ranked.sort((left, right) => {
    const leftUsable = left.probe.ok ? 1 : 0
    const rightUsable = right.probe.ok ? 1 : 0
    if (leftUsable !== rightUsable) {
      return rightUsable - leftUsable
    }
    if (!left.probe.ok) {
      return left.key.localeCompare(right.key)
    }
    // 已验证（能读到状态码/类型/速度）优先于仅可达（no-cors 不透明响应）
    const leftVerified = left.probe.tier === 'cors' ? 1 : 0
    const rightVerified = right.probe.tier === 'cors' ? 1 : 0
    if (leftVerified !== rightVerified) {
      return rightVerified - leftVerified
    }
    const leftSpeed = left.probe.bytesPerSec ?? -1
    const rightSpeed = right.probe.bytesPerSec ?? -1
    if (leftSpeed !== rightSpeed) {
      return rightSpeed - leftSpeed
    }
    const leftLatency = left.probe.latencyMs ?? Number.MAX_SAFE_INTEGER
    const rightLatency = right.probe.latencyMs ?? Number.MAX_SAFE_INTEGER
    if (leftLatency !== rightLatency) {
      return leftLatency - rightLatency
    }
    return left.key.localeCompare(right.key)
  })
  return ranked
}

/**
 * 打开下载：桌面端开新标签页，由浏览器自己下载；安卓壳里 `window.open` 不会触发
 * `shouldOverrideUrlLoading`，只能走主框架导航，才会被接住交给系统浏览器
 * （和 WebVM 终端的「在线版」同一手法）。
 */
export const openDownload = (url: string): void => {
  if (isAndroidApp()) {
    window.location.assign(url)
    return
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}
