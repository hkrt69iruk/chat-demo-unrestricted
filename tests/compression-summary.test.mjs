import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  SUMMARY_MESSAGE_LIMIT,
  SUMMARY_TRANSCRIPT_LIMIT,
  buildSummaryRequest,
  buildSummaryTranscript,
  detectTranscriptLanguage,
  looksLikeDialogue,
  summaryOutputTokens,
} from '../src/services/chat/summaryPrompt.ts'
import { compressThresholdFor, reserveGeometry } from '../src/services/chat/contextPressure.ts'

const rounds = (count, text) =>
  Array.from({ length: count }, (_, index) => ({
    role: index % 2 === 0 ? 'user' : 'assistant',
    text: `${text} ${index}`,
  }))

test('keeps a short transcript intact and labels both roles', () => {
  const { text, truncated } = buildSummaryTranscript(
    [
      { role: 'user', text: '帮我改一下登录逻辑' },
      { role: 'assistant', text: '先看 utils/auth.ts' },
    ],
    'zh-CN'
  )
  assert.equal(truncated, false)
  assert.equal(text, '用户: 帮我改一下登录逻辑\n\n助手: 先看 utils/auth.ts')
})

test('samples both ends of a long transcript and marks the gap', () => {
  const entries = rounds(3000, '这是一段很长的角色扮演对白，用来验证取样')
  const { text, truncated } = buildSummaryTranscript(entries, 'zh-CN')
  assert.equal(truncated, true)
  assert.ok(text.length <= SUMMARY_TRANSCRIPT_LIMIT + 200, `unexpected length ${text.length}`)
  assert.match(text, /……（省略中间的对话）……/)
  // 开头与最近的轮次都要保留，中间的省略
  assert.match(text, /^用户: 这是一段很长的角色扮演对白，用来验证取样 0/)
  assert.match(text, /助手: 这是一段很长的角色扮演对白，用来验证取样 2999$/)
})

test('clips a single oversized message', () => {
  const { text } = buildSummaryTranscript(
    [{ role: 'user', text: 'x'.repeat(SUMMARY_MESSAGE_LIMIT * 2) }],
    'en-US'
  )
  assert.ok(text.length < SUMMARY_MESSAGE_LIMIT * 2)
  assert.match(text, /…$/)
})

test('puts the instruction after the transcript so the model does not continue it', () => {
  const { system, user } = buildSummaryRequest('用户: 你好\n\n助手: 你好呀', 'zh-CN')
  assert.match(system, /不要续写/)
  const close = user.indexOf('</transcript>')
  const instruction = user.indexOf('目标与约束')
  assert.ok(close > 0)
  assert.ok(instruction > close, 'instruction must follow the closing tag')
  assert.match(user, /^<transcript>\n用户: 你好/)
  assert.match(user, /对话记录的主要语言/)
})

test('summary prompt follows transcript language and style presets', () => {
  assert.equal(detectTranscriptLanguage('Привет, как дела? Это длинный русский текст для проверки.'), 'Russian')
  assert.equal(detectTranscriptLanguage('帮我改一下登录逻辑，先看 auth.ts'), 'Chinese')
  assert.equal(summaryOutputTokens(40_000), 6_000)
  assert.equal(summaryOutputTokens(20_000), 4_000)
  const narrative = buildSummaryRequest('User: hello', 'en-US', {
    style: 'narrative',
    languageHint: 'Russian',
  })
  assert.match(narrative.user, /flowing narrative chronicle/)
  assert.match(narrative.user, /primarily Russian/)
  assert.equal(narrative.user.includes('Goals and constraints'), false)
})

test('carries the previous summary and the strict retry note separately', () => {
  const { user } = buildSummaryRequest('用户: 继续', 'en-US', {
    previous: 'Earlier they fixed login.',
    strict: true,
  })
  assert.match(user, /^<previous_summary>\nEarlier they fixed login\.\n<\/previous_summary>/)
  assert.match(user, /previous answer continued the dialogue/)
  assert.ok(user.indexOf('</transcript>') < user.indexOf('previous answer continued'))
})

test('recognises a dialogue continuation but not a structured summary', () => {
  assert.equal(looksLikeDialogue('用户：那我们走吧。\n助手：好，我先把灯关了。'), true)
  assert.equal(looksLikeDialogue('**User:** hello\n**Assistant:** hi there'), true)
  assert.equal(
    looksLikeDialogue(
      '1. 目标：修好登录页\n2. 已确认：用户要求保留旧接口\n3. 当前状态：auth.ts 已改完\n4. 下一步：补测试'
    ),
    false
  )
  // 摘要里偶尔提到一次角色名不算续写
  assert.equal(looksLikeDialogue('用户要求助手：保持第三人称叙述。其余无变化。'), false)
})

test('shows the compaction threshold actually in effect', () => {
  const window = 1_000_000
  const geometry = reserveGeometry(window, 8192)
  assert.ok(geometry)
  assert.equal(compressThresholdFor(window, 8192, 0), geometry.threshold)
  assert.equal(compressThresholdFor(window, 8192, 64_000), 64_000)
  assert.equal(compressThresholdFor(window, 8192, Number.NaN), geometry.threshold)
})
