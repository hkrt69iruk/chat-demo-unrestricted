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
})

const {
  CONVERSATION_TITLE_CONFIG,
  collectConversationTitleMessages,
  fallbackSessionTitle,
  parseConversationTitleOutput,
  prepareConversationTitlePrompt,
  utf8ByteLength,
} = await import('../src/services/chat/conversationTitles.ts')

const makeSession = (overrides = {}) => ({
  id: 's1',
  title: '',
  createdAt: 1,
  updatedAt: 2,
  rootMessageId: 'u1',
  messages: [
    {
      id: 'u1',
      role: 'user',
      content: '你好',
      files: [],
      createdAt: 1,
      parentId: null,
      selectedChildId: 'a1',
    },
    {
      id: 'a1',
      role: 'assistant',
      parentId: 'u1',
      selectedChildId: 'u2',
      status: 'done',
      blocks: [],
      createdAt: 1,
    },
    {
      id: 'u2',
      role: 'user',
      content: '帮我修一下登录重定向循环',
      files: [],
      createdAt: 2,
      parentId: 'a1',
    },
  ],
  ...overrides,
})

test('collectConversationTitleMessages collects only visible non-empty user prompts', () => {
  const session = makeSession({
    messages: [
      {
        id: 'u1',
        role: 'user',
        content: '  第一条\t问题  ',
        files: [],
        createdAt: 1,
        parentId: null,
        selectedChildId: 'a1',
      },
      {
        id: 'a1',
        role: 'assistant',
        parentId: 'u1',
        selectedChildId: 'u2',
        status: 'done',
        blocks: [],
        createdAt: 1,
      },
      {
        id: 'u2',
        role: 'user',
        content: '   \n  ',
        files: [],
        createdAt: 2,
        parentId: 'a1',
        selectedChildId: 'a2',
      },
      {
        id: 'a2',
        role: 'assistant',
        parentId: 'u2',
        selectedChildId: 'u3',
        status: 'done',
        blocks: [],
        createdAt: 2,
      },
      { id: 'u3', role: 'user', content: '第二条问题', files: [], createdAt: 3, parentId: 'a2' },
      // 未选中的分支兄弟消息不应进入标题提示词
      {
        id: 'u_alt',
        role: 'user',
        content: '另一个未选分支',
        files: [],
        createdAt: 4,
        parentId: 'a1',
      },
    ],
  })
  assert.deepEqual(collectConversationTitleMessages(session), [
    { seq: 1, text: '第一条 问题' },
    { seq: 2, text: '第二条问题' },
  ])
})

test('prepareConversationTitlePrompt frames initial vs anchored updates and respects user lock', () => {
  const fresh = prepareConversationTitlePrompt(makeSession({ title: '' }))
  assert.ok(fresh)
  assert.match(fresh.input, /^Generate the session title from this JSON array/)
  assert.doesNotMatch(fresh.system, /currentTitle/)

  const followUp = prepareConversationTitlePrompt(
    makeSession({ title: '问候', titleSource: 'auto' })
  )
  assert.ok(followUp)
  assert.match(followUp.input, /^Update the session title from this JSON object/)
  assert.match(followUp.input, /"currentTitle":"问候"/)
  assert.match(followUp.system, /currentTitle/)

  // 用户手动重命名后不再生成或覆写
  assert.equal(
    prepareConversationTitlePrompt(makeSession({ title: '我的自定义标题', titleSource: 'user' })),
    null
  )
})

test('prepareConversationTitlePrompt rejects payloads exceeding maxInputBytes without truncation', () => {
  const huge = '字'.repeat(2000) // 6000 UTF-8 字节 > 4096
  const prompt = prepareConversationTitlePrompt(
    makeSession({
      messages: [
        { id: 'u1', role: 'user', content: huge, files: [], createdAt: 1, parentId: null },
      ],
    })
  )
  assert.equal(prompt, null)
})

test('parseConversationTitleOutput strips whole-line emphasis, controls, and truncates safely by UTF-8 bytes', () => {
  assert.equal(
    parseConversationTitleOutput('**Continuing Previous Session**\n\nextra explanation'),
    'Continuing Previous Session'
  )
  assert.equal(parseConversationTitleOutput('\n  *Greeting*  \n'), 'Greeting')
  assert.equal(parseConversationTitleOutput('**a** and **b**\nnote'), '**a** and **b**')
  assert.equal(parseConversationTitleOutput('Fix *args* handling'), 'Fix *args* handling')
  assert.equal(parseConversationTitleOutput('*args'), '*args')
  assert.equal(parseConversationTitleOutput('\u001b[31m修复\u200b登录\u001b[0m'), '修复登录')

  const longCjk = '测试'.repeat(30) // 180 UTF-8 字节
  const truncated = parseConversationTitleOutput(longCjk)
  assert.ok(utf8ByteLength(truncated) <= CONVERSATION_TITLE_CONFIG.maxTitleBytes)
  assert.equal(truncated.length * 3 <= CONVERSATION_TITLE_CONFIG.maxTitleBytes, true)

  assert.equal(fallbackSessionTitle('  hello   world\nsecond line  '), 'hello world second line')
})
