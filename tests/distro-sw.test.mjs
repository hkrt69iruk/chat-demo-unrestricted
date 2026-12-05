import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// distro 修复 SW 是纯脚本（不进 TS 构建）；用 self 桩执行它，取 parseRange 测边界。
const src = readFileSync(new URL('../public/unkernel-distro-sw.js', import.meta.url), 'utf8')
const listeners = {}
const fakeSelf = {
  addEventListener: (type, handler) => {
    listeners[type] = handler
  },
  skipWaiting: () => {},
  location: { origin: 'http://localhost:8090' },
  clients: { claim: () => Promise.resolve() },
}
// serve() 是异步的：给整镜像下载铺最简桩，避免测试里出现未处理的 Promise 拒绝
globalThis.caches = {
  open: async () => ({ match: async () => null, put: async () => {} }),
}
globalThis.fetch = async () => ({
  ok: true,
  arrayBuffer: async () => new ArrayBuffer(8),
})
// eslint-disable-next-line no-new-func
new Function('self', src)(fakeSelf)
// 桩保留到进程结束：serve() 的 promise 在监听器返回后才跑完，测试进程隔离无副作用

const parseRange = fakeSelf.__parseRange
assert.equal(typeof parseRange, 'function')

test('parseRange：显式双端区间', () => {
  assert.deepEqual(parseRange('bytes=0-262143', 4046848), [0, 262143])
  assert.deepEqual(parseRange('bytes=1000000-1000999', 4046848), [1000000, 1000999])
})

test('parseRange：开区间与后缀区间', () => {
  assert.deepEqual(parseRange('bytes=4030000-', 4046848), [4030000, 4046847])
  assert.deepEqual(parseRange('bytes=-1024', 4046848), [4045824, 4046847])
})

test('parseRange：end 越界钳到文件尾', () => {
  assert.deepEqual(parseRange('bytes=4046840-99999999', 4046848), [4046840, 4046847])
})

test('parseRange：非法输入返回 null（回退整包响应）', () => {
  assert.equal(parseRange(null, 100), null)
  assert.equal(parseRange('', 100), null)
  assert.equal(parseRange('bytes=', 100), null)
  assert.equal(parseRange('bytes=-0', 100), null)
  assert.equal(parseRange('bytes=100-50', 100), null)
  assert.equal(parseRange('bytes=100-200', 100), null)
  assert.equal(parseRange('items=0-1', 100), null)
  assert.equal(parseRange('bytes=0-1,4-5', 100), null)
})

test('isDistro 判定：只接同源 .erofs GET/HEAD', () => {
  // 重新执行脚本拿 fetch 监听器
  const fetchHandler = listeners.fetch
  const mk = (url, method = 'GET') => ({
    request: { url, method, headers: { get: () => null } },
    respondWith() {
      this.responded = true
    },
  })
  const distro = mk('http://localhost:8090/unkernel/distros/alpine-4253.erofs')
  fetchHandler(distro)
  assert.equal(distro.responded, true)
  // 非 distro 的同源请求也要接管（透传 + COOP/COEP/CRP 头，见 Firefox COEP_FAILED）
  const page = mk('http://localhost:8090/unkernel/index.html')
  fetchHandler(page)
  assert.equal(page.responded, true)
  const foreign = mk('https://evil.example/unkernel/distros/a.erofs')
  fetchHandler(foreign)
  assert.equal(foreign.responded, undefined)
  const post = mk('http://localhost:8090/unkernel/distros/a.erofs', 'POST')
  fetchHandler(post)
  assert.equal(post.responded, undefined)
  const subpath = mk('http://localhost:8090/app/unkernel/distros/a.erofs')
  fetchHandler(subpath)
  assert.equal(subpath.responded, true)
})
