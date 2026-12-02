import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

const src = new URL('../src/', import.meta.url)
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (
      context.parentURL?.startsWith(src.href) &&
      specifier.startsWith('.') &&
      specifier.endsWith('.js')
    ) {
      const target = new URL(specifier.replace(/\.js$/, '.ts'), context.parentURL)
      if (existsSync(target)) {
        return next(target.href, context)
      }
    }
    return next(specifier, context)
  },
})

const {
  GITHUB_MIRRORS,
  GITHUB_SOURCE_KEY,
  getDownloadSources,
  isGithubReleaseUrl,
  pendingProbe,
  probeSources,
  rankSources,
} = await import('../src/services/updateMirror.ts')
hooks.deregister()

const RELEASE_URL =
  'https://github.com/xiaohuangbo/chat-demo-unrestricted/releases/download/2.7.30/deepseek-unrestricted-2.7.30.apk'

test('只有 GitHub Release 的产物直链才套镜像', () => {
  assert.equal(isGithubReleaseUrl(RELEASE_URL), true)
  assert.equal(
    isGithubReleaseUrl('https://github.com/xiaohuangbo/chat-demo-unrestricted/releases/tag/2.7.30'),
    false
  )
  assert.equal(isGithubReleaseUrl('https://example.com/a.apk'), false)
  assert.deepEqual(getDownloadSources('https://example.com/a.apk'), [])
})

test('候选源 = 官方 GitHub + 全部镜像，官方排第一', () => {
  const sources = getDownloadSources(RELEASE_URL)
  assert.equal(sources.length, Object.keys(GITHUB_MIRRORS).length + 1)
  assert.equal(sources[0].key, GITHUB_SOURCE_KEY)
  assert.equal(sources[0].url, RELEASE_URL)
  assert.equal(sources[0].mirror, false)
  for (const [index, [name, prefix]] of Object.entries(GITHUB_MIRRORS).entries()) {
    const source = sources[index + 1]
    assert.equal(source.key, name)
    assert.equal(source.url, `${prefix}${RELEASE_URL}`)
    assert.equal(source.mirror, true)
  }
})

test('排序：能用的在前，有速度的按速度，只有延迟的按延迟，不能用的按名字', () => {
  const sources = getDownloadSources(RELEASE_URL).slice(0, 4)
  const probes = new Map([
    [sources[0].key, { key: sources[0].key, ok: true, latencyMs: 900, bytesPerSec: 5000, error: null }],
    [sources[1].key, { key: sources[1].key, ok: true, latencyMs: 200, bytesPerSec: null, error: null }],
    [sources[2].key, { key: sources[2].key, ok: true, latencyMs: 100, bytesPerSec: 9000, error: null }],
    [sources[3].key, { key: sources[3].key, ok: false, latencyMs: null, bytesPerSec: null, error: 'HTTP 403' }],
  ])
  const ranked = rankSources(sources, probes)
  assert.deepEqual(
    ranked.map((source) => source.key),
    [sources[2].key, sources[0].key, sources[1].key, sources[3].key]
  )
  assert.ok(ranked[0].probe.ok)
  assert.equal(ranked[3].probe.ok, false)
})

test('还没探测到的源按不可用处理，不会排到可用前面', () => {
  const sources = getDownloadSources(RELEASE_URL).slice(0, 2)
  const probes = new Map([
    [sources[1].key, { key: sources[1].key, ok: true, latencyMs: 120, bytesPerSec: 4000, error: null }],
  ])
  const ranked = rankSources(sources, probes)
  assert.equal(ranked[0].key, sources[1].key)
  assert.equal(ranked[1].probe.ok, false)
  assert.equal(ranked[1].probe.error, null)
})

test('pendingProbe 的形状与不可用一致', () => {
  assert.deepEqual(pendingProbe('X'), {
    key: 'X',
    ok: false,
    tier: null,
    latencyMs: null,
    bytesPerSec: null,
    error: null,
  })
})

test('同为可用时，跨域已验证排在仅可达前面', () => {
  const sources = getDownloadSources(RELEASE_URL).slice(0, 3)
  const probes = new Map([
    // sources[0] 只有 no-cors 可达（无速度、latency 很小）
    [sources[0].key, { key: sources[0].key, ok: true, tier: 'reach', latencyMs: 50, bytesPerSec: null, error: null }],
    // sources[1] 跨域已验证（有速度）
    [sources[1].key, { key: sources[1].key, ok: true, tier: 'cors', latencyMs: 300, bytesPerSec: 1000, error: null }],
  ])
  const ranked = rankSources(sources, probes)
  // 已验证的 sources[1] 必须排在仅可达的 sources[0] 前面，即使后者延迟更低
  assert.equal(ranked[0].key, sources[1].key)
  assert.equal(ranked[1].key, sources[0].key)
})

test('probeSources 把每个源都报告一次，连不上的源给出原因', async () => {
  const seen = []
  const sources = Array.from({ length: 9 }, (_, index) => ({
    key: `k${index}`,
    url: 'http://127.0.0.1:1/x',
    mirror: true,
  }))
  await probeSources(sources, (probe) => {
    seen.push(probe.key)
    assert.equal(probe.ok, false)
    assert.equal(probe.error, 'NETWORK_ERROR')
  })
  assert.deepEqual(seen.sort(), sources.map((source) => source.key).sort())
})
