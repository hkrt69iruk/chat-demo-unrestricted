import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { strToU8, zipSync } from 'fflate'

// store.ts 依赖浏览器存储；导入前给最小桩，避免模块顶层访问报错
const memory = new Map()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => memory.set(key, value),
    removeItem: (key) => memory.delete(key),
  },
})
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { storage: {}, userAgent: 'node' },
})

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

const { readWorkspaceZip } = await import('../src/services/workspace/archive.ts')
hooks.deregister()

test('正常归档仍能完整往返（不回归现有导入）', () => {
  const bytes = new Uint8Array(
    zipSync({
      'notes/todo.md': strToU8('# todo\n- fix bugs'),
      'data/blob.bin': new Uint8Array([1, 2, 3, 4, 250]),
    })
  )
  const entries = readWorkspaceZip(bytes)
  const byName = new Map(entries.map((e) => [e.name, e.bytes]))
  assert.ok(byName.has('notes/todo.md'))
  assert.ok(byName.has('data/blob.bin'))
  assert.equal(new TextDecoder().decode(byName.get('notes/todo.md')), '# todo\n- fix bugs')
  assert.deepEqual([...byName.get('data/blob.bin')], [1, 2, 3, 4, 250])
})

test('损坏或非 ZIP 输入返回空数组', () => {
  assert.deepEqual(readWorkspaceZip(new Uint8Array([0, 1, 2, 3])), [])
  assert.deepEqual(readWorkspaceZip(strToU8('not a zip at all')), [])
})

test('目录与 macOS 元数据条目被跳过', () => {
  const bytes = new Uint8Array(
    zipSync({
      'keep.txt': strToU8('hi'),
      '__MACOSX/._keep.txt': strToU8('junk'),
      'sub/.DS_Store': strToU8('junk'),
    })
  )
  const names = readWorkspaceZip(bytes).map((e) => e.name)
  assert.deepEqual(names, ['keep.txt'])
})

test('声明解压大小超过上限的包在解压前被拒绝', () => {
  const bytes = new Uint8Array(
    zipSync({ 'big.txt': strToU8('small real content') })
  )
  // 找到中央目录头（0x02014b50），把「声明解压大小」(offset+24) 改成 > 256MB
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const CENTRAL = 0x02014b50
  let p = -1
  for (let i = 0; i + 4 <= bytes.byteLength; i += 1) {
    if (view.getUint32(i, true) === CENTRAL) {
      p = i
      break
    }
  }
  assert.ok(p >= 0, '应能找到中央目录头')
  view.setUint32(p + 24, 300 * 1024 * 1024, true)
  // 内容其实很小，但声明超大 → 预检拒绝，绝不进 unzipSync
  assert.deepEqual(readWorkspaceZip(bytes), [])
})
