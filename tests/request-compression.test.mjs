import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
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
    if (url.startsWith(src.href) && url.endsWith('.txt')) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `export default ${JSON.stringify(readFileSync(new URL(url), 'utf8'))}`,
      }
    }
    return next(url, context)
  },
})

const { toRequestMessages } = await import('../src/services/chat/reply.ts')
const { wrapMemoryBlock } = await import('../src/services/chat/memoryBank.ts')

const user = (id, content, createdAt = 1) => ({
  id,
  role: 'user',
  content,
  files: [],
  createdAt,
})

const assistant = (id, text, extra = {}) => ({
  id,
  role: 'assistant',
  createdAt: 2,
  model: 'deepseek-flash',
  prefix: false,
  status: 'done',
  blocks: [{ type: 'text', text }],
  ...extra,
})

test('compression summary rides on the first remaining user message, not latest_reminder', () => {
  const history = [
    user('u1', 'old question'),
    assistant('a1', 'old answer', { latestReminder: '2026-11-01,Saturday,Beijing,Web,English' }),
    user('u2', 'kept question'),
    assistant('a2', 'kept answer', { latestReminder: '2026-11-01,Saturday,Beijing,Web,English' }),
  ]
  const question = user('u3', 'new question')
  const messages = toRequestMessages(
    history,
    question,
    undefined,
    false,
    '2026-11-29,Sunday,Beijing,Web,English',
    {
      summary: '1) Goals: keep the plot in Russian.\n2) Facts: the maid opened the door.',
      upToMessageId: 'a1',
      rounds: 675,
      savedTokens: 10,
      transcriptTokens: 100,
      at: Date.now(),
    }
  )
  const reminders = messages.filter((message) => message.role === 'latest_reminder')
  assert.ok(reminders.length >= 1)
  for (const reminder of reminders) {
    assert.match(reminder.content, /^\d{4}-\d{2}-\d{2},/)
    assert.equal(reminder.content.includes('Summary of earlier conversation'), false)
    assert.equal(reminder.content.includes('1) Goals'), false)
  }
  const firstUser = messages.find((message) => message.role === 'user')
  assert.equal(typeof firstUser.content, 'string')
  assert.match(firstUser.content, /^<conversation_summary>/)
  assert.match(firstUser.content, /675/)
  assert.match(firstUser.content, /keep the plot in Russian/)
  assert.match(firstUser.content, /kept question|new question/)
})

test('memory graph wrapper is a user-side block, not a system string', () => {
  assert.equal(wrapMemoryBlock(''), '')
  assert.equal(wrapMemoryBlock('  - [Name] likes tea  '), '<memory>\n- [Name] likes tea\n</memory>')
})
