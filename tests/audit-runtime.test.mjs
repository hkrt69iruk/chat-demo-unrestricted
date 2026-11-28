import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { withRequestTimeout } from '../src/utils/withRequestTimeout.ts'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier.startsWith('.') &&
      specifier.endsWith('.js') &&
      context.parentURL?.startsWith('file:')
    ) {
      const ts = new URL(specifier.replace(/\.js$/, '.ts'), context.parentURL)
      if (existsSync(ts)) {
        return nextResolve(ts.href, context)
      }
    }
    return nextResolve(specifier, context)
  },
})

test('short request timeouts preserve cancellation and clear completed timers', async () => {
  const untilAbort = (signal) =>
    new Promise((_resolve, reject) => {
      if (signal.aborted) {
        reject(signal.reason)
      } else {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      }
    })
  await assert.rejects(withRequestTimeout(undefined, 5, untilAbort), { name: 'TimeoutError' })
  const controller = new AbortController()
  const cancelled = withRequestTimeout(controller.signal, 1000, untilAbort)
  controller.abort(new Error('cancelled'))
  await assert.rejects(cancelled, /cancelled/)
  await assert.rejects(withRequestTimeout(controller.signal, 1000, untilAbort), /cancelled/)
  const completed = await withRequestTimeout(undefined, 5, async (signal) => signal)
  await new Promise((resolve) => setTimeout(resolve, 15))
  assert.equal(completed.aborted, false)
})

test('update checker accepts APK links from the project release only', async (t) => {
  const release = 'https://github.com/xiaohuangbo/chat-demo-unrestricted/releases/'
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      tag_name: 'v2.7.23',
      html_url: 'https://github.com/xiaohuangbo/another-repo/releases/tag/v2.7.23',
      assets: [
        { name: 'unexpected.apk', browser_download_url: 'https://example.test/releases/other.apk' },
        { name: 'release.apk', browser_download_url: `${release}download/v2.7.23/release.apk` },
      ],
    })
  )
  globalThis.document = { querySelector: () => ({ getAttribute: () => '2.7.22' }) }
  t.after(() => delete globalThis.document)
  const { checkForUpdate } = await import('../src/services/update.ts')
  const result = await checkForUpdate()
  assert.equal(result.hasUpdate, true)
  assert.equal(result.pageUrl, `${release}latest`)
  assert.equal(result.apkUrl, `${release}download/v2.7.23/release.apk`)
})

test('Unkernel workspace rejects over-quota allocations without changing persisted bytes', async (t) => {
  const values = new Map()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
    },
  })
  t.after(() => delete globalThis.localStorage)
  const { createWorkspaceFs } = await import('../src/services/unkernel/workspaceFs.ts')
  const { workspaceLimits } = await import('../src/services/workspace/store.ts')
  const fs = createWorkspaceFs()
  const path = '/document.bin'
  const file = fs.create(path)
  file.write(0, Uint8Array.of(7, 8, 9))
  file.fsync()
  const tooLarge = workspaceLimits().file + 1
  assert.throws(() => fs.setattr(path, { size: tooLarge }), { code: 'ENOSPC' })
  assert.throws(() => file.setattr({ size: tooLarge }), { code: 'ENOSPC' })
  assert.throws(() => file.write(tooLarge, Uint8Array.of(1)), { code: 'ENOSPC' })
  assert.throws(() => fs.setattr(path, { size: -1 }), { code: 'EINVAL' })
  assert.equal(fs.getattr(path).size, 3)
  assert.deepEqual(file.read(0, 3), Uint8Array.of(7, 8, 9))
  file.setattr({ size: 2 })
  file.close()
  assert.equal(fs.getattr(path).size, 2)
  fs.close()
})
