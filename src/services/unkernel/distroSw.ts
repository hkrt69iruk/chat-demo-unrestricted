/**
 * 发行版镜像修复 SW 的注册入口（scope /unkernel/）。
 *
 * 站点前面的 CDN / 反代如果 Range 透传是坏的（返回体超长、长度不足、内容错位，
 * 甚至 307 到 raw 之后 Content-Range 对页面脚本不可见），unkernel 的 256 KiB
 * 分片读取就会停在「longer than asked」/「server does not support Range
 * requests」。这个 SW 把 .erofs 整镜像一次性完整取回并缓存，之后的 Range
 * 请求全部本地切片，返回标准 206 + Content-Range。
 *
 * scope 必须是 /unkernel/：SW 只拦截它控制的客户端发出的请求，页面挂在
 * /unkernel/ 下，distro 的分片 fetch 才会进到这里；更深的 vm-sw（/unkernel/vm/）
 * scope 更具体，预览功能不受影响，coi-sw（scope /）也不冲突。
 * APK 不注册：内置 LocalServer 的 Range 实现本来就是正确的，没必要占缓存。
 * 注册失败一律静默，退回原始网络路径，行为与不注册完全一致。
 */
const isNativeApp = (): boolean =>
  typeof document !== 'undefined' && document.querySelector('meta[name="nanovm-app"]') !== null

let ensurePromise: Promise<void> | null = null

export const ensureDistroSw = (): Promise<void> => {
  if (ensurePromise) {
    return ensurePromise
  }
  ensurePromise = (async () => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return
    }
    if (!window.isSecureContext || isNativeApp()) {
      return
    }
    try {
      const scriptUrl = new URL('unkernel-distro-sw.js', document.baseURI).href
      const scope = new URL('unkernel/', document.baseURI).href
      await navigator.serviceWorker.register(scriptUrl, { scope })
    } catch {
      // 注册失败保持原状：让页面的启动诊断继续呈现真实的服务端行为
    }
  })()
  return ensurePromise
}
