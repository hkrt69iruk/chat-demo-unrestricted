import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

const src = new URL('../src/', import.meta.url)
registerHooks({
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
  load(url, context, next) {
    if (url.endsWith('/services/chat/db.ts')) {
      return {
        format: 'module',
        shortCircuit: true,
        source: 'export const loadAllSessions = async () => globalThis.sessionSearchFixtures ?? []',
      }
    }
    return next(url, context)
  },
})

const { searchSessions } = await import('../src/services/chat/search.ts')

const now = Date.now()

const session = (id, title, updatedAt, messages, rootMessageId) => ({
  id,
  title,
  createdAt: updatedAt,
  updatedAt,
  messages,
  ...(rootMessageId === undefined ? {} : { rootMessageId }),
})

const user = (id, content, parentId) => ({
  id,
  role: 'user',
  content,
  files: [],
  createdAt: now,
  ...(parentId ? { parentId } : {}),
})

const assistant = (id, text, parentId) => ({
  id,
  role: 'assistant',
  parentId,
  createdAt: now,
  model: 'deepseek-flash',
  prefix: true,
  status: 'done',
  blocks: [{ type: 'text', text }],
})

test('finds user and assistant text and builds a snippet around the keyword', async () => {
  globalThis.sessionSearchFixtures = [
    session('s1', '角色会话', now - 1000, [
      user('u1', '我们来讨论一下部署方案吧'),
      assistant('a1', '好的，先看一下服务器配置。'),
    ]),
  ]
  const hits = await searchSessions('部署')
  assert.equal(hits.length, 1)
  assert.equal(hits[0].sessionId, 's1')
  assert.equal(hits[0].messageId, 'u1')
  assert.equal(hits[0].role, 'user')
  assert.match(hits[0].snippet, /部署/)
  assert.equal(hits[0].sessionTitle, '角色会话')

  const assistantHits = await searchSessions('服务器')
  assert.equal(assistantHits.length, 1)
  assert.equal(assistantHits[0].messageId, 'a1')
})

test('matches thinking blocks and ignores non-text blocks', async () => {
  globalThis.sessionSearchFixtures = [
    session('s1', '思考', now, [
      {
        id: 'a1',
        role: 'assistant',
        createdAt: now,
        model: 'deepseek-flash',
        prefix: true,
        status: 'done',
        blocks: [
          { type: 'thinking', thinking: '这里需要权衡延迟与成本' },
          { type: 'text', text: '结论是分批处理' },
        ],
      },
    ]),
  ]
  const hits = await searchSessions('权衡')
  assert.equal(hits.length, 1)
  assert.match(hits[0].snippet, /权衡/)
})

test('reports branch index and sorts by the most recent session', async () => {
  globalThis.sessionSearchFixtures = [
    session('old', '旧会话', now - 5000, [user('u1', '关键词')]),
    session(
      'new',
      '新会话',
      now,
      [
        user('q1', '问题'),
        assistant('a1', '关键词回答', 'q1'),
        assistant('a2', '关键词回答二', 'q1'),
      ],
      'q1'
    ),
  ]
  const hits = await searchSessions('关键词')
  assert.equal(hits.length, 3)
  // 新会话排在前面
  assert.equal(hits[0].sessionId, 'new')
  const branches = hits.filter((hit) => hit.sessionId === 'new')
  assert.equal(branches[0].totalBranches, 2)
  assert.deepEqual(branches.map((hit) => hit.branchIndex).sort(), [1, 2])
})

test('empty keyword returns nothing without scanning', async () => {
  globalThis.sessionSearchFixtures = [session('s1', 't', now, [user('u1', '内容')])]
  assert.deepEqual(await searchSessions('   '), [])
})
