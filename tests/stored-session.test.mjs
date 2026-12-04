import assert from 'node:assert/strict'
import { test } from 'node:test'
import { normalizeStoredSession } from '../src/services/chat/normalizeStoredSession.ts'
import { toSessionSummary } from '../src/services/chat/types.ts'

const session = (messages) => ({ id: 's', title: 'History', createdAt: 1, updatedAt: 2, messages })

test('stored sessions tolerate missing arrays and malformed entries', () => {
  const original = session([
    { id: 'q', role: 'user', content: 'question', files: null },
    { id: 'a', role: 'assistant', parentId: 'q', blocks: [null, { type: 'text', text: 'answer' }] },
  ])
  const restored = normalizeStoredSession(original)
  assert.deepEqual(restored.messages[0].files, [])
  assert.deepEqual(restored.messages[1].blocks, [{ type: 'text', text: 'answer' }])
  assert.equal(restored.messages[1].parentId, 'q')
  assert.equal(restored.messages[1].status, 'done')
  assert.equal(original.messages[0].files, null)
})

test('archived session state survives normalization and is exposed in list summaries', () => {
  const archived = normalizeStoredSession({ ...session([]), archived: true })
  assert.equal(archived.archived, true)
  assert.equal(toSessionSummary(archived).archived, true)
  const legacy = normalizeStoredSession(session([]))
  assert.equal(toSessionSummary(legacy).archived, undefined)
})

test('titleSource survives normalization for user/auto and drops unknown values', () => {
  const userRenamed = normalizeStoredSession({ ...session([]), titleSource: 'user' })
  assert.equal(userRenamed.titleSource, 'user')
  assert.equal(toSessionSummary(userRenamed).titleSource, 'user')
  const autoTitled = normalizeStoredSession({ ...session([]), titleSource: 'auto' })
  assert.equal(autoTitled.titleSource, 'auto')
  assert.equal(toSessionSummary(autoTitled).titleSource, 'auto')
  const invalid = normalizeStoredSession({ ...session([]), titleSource: 'other' })
  assert.equal(invalid.titleSource, undefined)
  assert.equal(toSessionSummary(invalid).titleSource, undefined)
})

test('stored sessions retain attachment and tool result metadata', () => {
  const file = {
    id: 'f',
    serverId: 'remote',
    name: 'note.txt',
    size: 3,
    mimeType: 'text/plain',
    isImage: false,
    inline: true,
  }
  const block = {
    type: 'web_fetch_tool_result',
    tool_use_id: 't',
    content: { type: 'web_fetch_tool_result_error' },
    signature: 'sig',
  }
  const value = normalizeStoredSession(
    session([
      { id: 'q', role: 'user', content: 'question', files: [file] },
      { id: 'a', role: 'assistant', model: 'deepseek-v4-pro', prefix: true, blocks: [block] },
    ])
  )
  assert.deepEqual(value.messages[0].files, [file])
  assert.deepEqual(value.messages[1].blocks, [block])
})
