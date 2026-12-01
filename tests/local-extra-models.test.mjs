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

const { extraModelRecords, EXTRA_WEBLLM_MODELS } = await import(
  '../src/services/local/extraModels.ts'
)
const { buildWebllmCatalog } = await import('../src/services/local/catalog.ts')
const { prebuiltAppConfig } = await import('@mlc-ai/web-llm')
hooks.deregister()

test('额外无审查模型都能在官方列表里找到同架构运行库', () => {
  const records = extraModelRecords(prebuiltAppConfig.model_list)
  assert.equal(records.length, EXTRA_WEBLLM_MODELS.length)
  for (const record of records) {
    assert.ok(record.model_lib, `${record.model_id} 缺少 model_lib`)
    assert.ok(record.model.startsWith('https://huggingface.co/'), record.model_id)
    assert.ok(record.model_lib.endsWith('-webgpu.wasm'), record.model_id)
  }
})

test('合并后目录里出现 Unrestricted 分组，且不影响原有条目', () => {
  const official = new Set(prebuiltAppConfig.model_list.map((record) => record.model_id))
  const catalog = buildWebllmCatalog()
  for (const id of official) {
    if (id.toLowerCase().includes('embed')) {
      continue
    }
    assert.ok(
      catalog.some((item) => item.id === id),
      `官方模型 ${id} 应仍在目录里`
    )
  }
  const unrestricted = catalog.filter((item) => item.family === 'unrestricted')
  assert.equal(unrestricted.length, EXTRA_WEBLLM_MODELS.length)
  assert.ok(unrestricted.every((item) => item.familyLabel === 'Unrestricted'))
  assert.ok(unrestricted.some((item) => item.provider === 'Unrestricted'))
  assert.ok(unrestricted.some((item) => item.provider === 'Dolphin'))
})

test('找不到运行库的额外条目会被丢弃而不是报错', () => {
  // 只提供无关模型，所有 libFrom 都命中不到 → 全部丢弃
  const empty = extraModelRecords([
    {
      model: 'https://example.com/x',
      model_id: 'NoSuchBase-q4f16_1-MLC',
      model_lib: 'https://example.com/x.wasm',
    },
  ])
  assert.equal(empty.length, 0)
  // 提供正确的 libFrom 时能命中，并沿用该运行库
  const hit = extraModelRecords([
    {
      model: 'https://example.com/x',
      model_id: 'SmolLM2-360M-Instruct-q4f16_1-MLC',
      model_lib: 'https://example.com/base.wasm',
    },
  ])
  assert.equal(hit.length, 1)
  assert.equal(hit[0].model_id, 'SmolLM2-360M-heretic-q4f16_1-MLC')
  assert.equal(hit[0].model_lib, 'https://example.com/base.wasm')
})
