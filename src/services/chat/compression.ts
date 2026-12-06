import { getAbortReason, throwIfAborted } from '../../utils/abort.js'
import { streamMessage } from '../api/client.js'
import { useSettings, type Locale } from '../settings.js'
import { getVisibleMessages } from './branches.js'
import { getReplyAnswerText } from './reply.js'
import type { Session, SessionCompression } from './types.js'
import { estimateTokens } from './sessionStats.js'
import { compressThresholdFor } from './contextPressure.js'
import {
  buildSummaryRequest,
  buildSummaryTranscript,
  detectTranscriptLanguage,
  looksLikeDialogue,
  summaryOutputTokens,
  type SummaryEntry,
} from './summaryPrompt.js'
import { createRequestUsageRecorder } from './usageLedger.js'

/**
 * 长对话压缩：把较早的轮次交给模型总结成摘要，摘要进入后续请求的上下文，
 * 本地完整历史仍然保留（只在请求里跳过被摘要覆盖的部分）。
 *
 * 手动压缩由统计弹窗与摘要面板触发；自动压缩在回复结束后按轮数阈值触发。
 */

/** 至少要有 3 轮可压缩内容 */
const MIN_ROUNDS = 3
/** 压缩时始终保留最近 2 轮原文 */
const KEEP_ROUNDS = 2
/** 上次压缩后新增多少轮再触发一次自动压缩 */
const AUTO_MIN_NEW_ROUNDS = 2

const running = new Map<string, AbortController>()

export const isCompressing = (sessionId: string) => running.has(sessionId)

export const cancelCompression = (sessionId: string) => running.get(sessionId)?.abort()

export const cancelAllCompressions = () => {
  for (const controller of running.values()) {
    controller.abort()
  }
}

export type CompressOutcome =
  | { ok: true; compression: SessionCompression }
  /** notSummary：模型返回的是对话续写而不是摘要，已拒绝保存 */
  | { ok: false; reason: 'tooShort' | 'busy' | 'noKey' | 'error' | 'notSummary' }

const roundCount = (session: Session): number =>
  getVisibleMessages(session).filter((message) => message.role === 'user').length

/** 自动压缩判断的输入：最近一次请求的实际用量与窗口 */
export type AutoCompressInput = {
  tokens: number
  window: number
  maxOutputTokens: number
}

/**
 * 自动压缩判断（对齐 DSH：压力达到窗口 80%，且不吃掉输出预留与 64k 余量）：
 * 先按阈值判断压力，再要求至少有一组可压缩轮次、且距上次压缩有新增内容。
 */
export const autoCompressNeeded = (session: Session, pressure: AutoCompressInput): boolean => {
  // 自定义阈值优先：达到阈值且仍有可压缩轮次就触发；0 表示沿用上下文压力规则
  const threshold =
    compressThresholdFor(
      pressure.window,
      pressure.maxOutputTokens,
      useSettings.getState().compressThreshold
    ) ?? 0
  if (threshold <= 0 || pressure.tokens < threshold) {
    return false
  }
  if (roundCount(session) < MIN_ROUNDS + KEEP_ROUNDS) {
    return false
  }
  const compression = session.compression
  if (!compression) {
    return true
  }
  const visible = getVisibleMessages(session)
  const cutoff = visible.findIndex((message) => message.id === compression.upToMessageId)
  if (cutoff < 0) {
    return true
  }
  const newRounds = visible.slice(cutoff + 1).filter((message) => message.role === 'user').length
  return newRounds >= AUTO_MIN_NEW_ROUNDS
}

const messageText = (message: ReturnType<typeof getVisibleMessages>[number]): string =>
  message.role === 'user' ? message.content : getReplyAnswerText(message)

/** 只保留有正文的提问与回答，其余（工具块、空回复）不参与摘要 */
const toSummaryEntries = (messages: ReturnType<typeof getVisibleMessages>): SummaryEntry[] => {
  const entries: SummaryEntry[] = []
  for (const message of messages) {
    if (message.role !== 'user' && message.role !== 'assistant') {
      continue
    }
    const text = messageText(message).trim()
    if (text !== '') {
      entries.push({ role: message.role, text })
    }
  }
  return entries
}

const summarize = async (
  apiKey: string,
  transcript: string,
  locale: Locale,
  sessionId: string,
  previous: string | undefined,
  signal: AbortSignal,
  strict: boolean
): Promise<string> => {
  const style = useSettings.getState().compressSummaryStyle
  const prompt = buildSummaryRequest(transcript, locale, {
    strict,
    previous,
    style,
    languageHint: detectTranscriptLanguage(transcript),
  })
  const body = {
    model:
      useSettings.getState().apiProvider === 'deepseek'
        ? 'deepseek-flash'
        : useSettings.getState().model,
    system: prompt.system,
    messages: [{ role: 'user' as const, content: prompt.user }],
    thinking: { type: 'disabled' as const },
    temperature: 0.3,
    max_tokens: summaryOutputTokens(transcript.length),
    tools: [],
  }
  const requestUsage = createRequestUsageRecorder(body.model, { sessionId })
  let text = ''
  try {
    for await (const event of streamMessage(apiKey, body, signal)) {
      requestUsage.observe(event)
      if (event.type === 'content_block_start' && event.content_block.type === 'text') {
        text += event.content_block.text
      } else if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        text += event.delta.text
      }
    }
    throwIfAborted(signal)
    return text.trim()
  } finally {
    requestUsage.record()
  }
}

/**
 * 压缩一个会话的较早轮次。返回新的压缩记录，调用方负责写回会话并提示。
 * 已压缩过的会话再次压缩时，会把上一次的摘要一并作为输入，避免丢信息。
 *
 * 模型偶尔会把摘要写成对话续写（角色扮演场景尤其明显），这类结果不会被保存：
 * 先按更严格的指令重试一次，仍然像续写就返回 notSummary，让用户重试或手动编辑。
 */
export const compressSession = async (
  session: Session,
  apiKey: string,
  locale: Locale,
  signal?: AbortSignal
): Promise<CompressOutcome> => {
  if (!apiKey) {
    return { ok: false, reason: 'noKey' }
  }
  if (running.has(session.id)) {
    return { ok: false, reason: 'busy' }
  }
  const visible = getVisibleMessages(session)
  const userIndexes = visible
    .map((message, index) => (message.role === 'user' ? index : -1))
    .filter((index) => index >= 0)
  if (userIndexes.length < MIN_ROUNDS + KEEP_ROUNDS) {
    return { ok: false, reason: 'tooShort' }
  }
  const cutoffRound = userIndexes.length - KEEP_ROUNDS
  const cutoffIndex = userIndexes[cutoffRound] - 1
  if (cutoffIndex < 0) {
    return { ok: false, reason: 'tooShort' }
  }
  const target = visible.slice(0, cutoffIndex + 1)
  const transcript = buildSummaryTranscript(toSummaryEntries(target), locale)
  if (transcript.text === '') {
    return { ok: false, reason: 'tooShort' }
  }
  const controller = new AbortController()
  const onAbort = () => controller.abort(signal && getAbortReason(signal))
  running.set(session.id, controller)
  try {
    throwIfAborted(signal)
    signal?.addEventListener('abort', onAbort, { once: true })
    const previous = session.compression?.summary
    let summary = await summarize(
      apiKey,
      transcript.text,
      locale,
      session.id,
      previous,
      controller.signal,
      false
    )
    throwIfAborted(controller.signal)
    if (looksLikeDialogue(summary)) {
      summary = await summarize(
        apiKey,
        transcript.text,
        locale,
        session.id,
        previous,
        controller.signal,
        true
      )
      throwIfAborted(controller.signal)
      if (looksLikeDialogue(summary)) {
        return { ok: false, reason: 'notSummary' }
      }
    }
    if (summary === '') {
      return { ok: false, reason: 'error' }
    }
    // 摘要替换掉的那段历史与摘要本身的 token 差，用于圆环折算与统计展示
    const transcriptTokens = estimateTokens(transcript.text)
    return {
      ok: true,
      compression: {
        summary,
        upToMessageId: visible[cutoffIndex].id,
        rounds: cutoffRound,
        savedTokens: Math.max(0, transcriptTokens - estimateTokens(summary)),
        transcriptTokens,
        at: Date.now(),
      },
    }
  } catch {
    return { ok: false, reason: 'error' }
  } finally {
    signal?.removeEventListener('abort', onAbort)
    running.delete(session.id)
  }
}
