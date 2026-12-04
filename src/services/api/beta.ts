/**
 * Beta 接口（/beta/chat/completions 前缀续写、/beta/completions FIM）的纯函数部分：
 * usage 映射与 SSE 帧解析。放独立模块是为了能被 Node（strip-only TS）直接加载测试——
 * client.ts 顶层的类含参数属性语法，测试环境跑不动。流函数本体在 client.ts。
 */

import type { BetaStreamEvent, CompletionUsage, MessageUsage } from './types.js'

/**
 * OpenAI 风格 usage → 应用内的 MessageUsage。
 * prompt_tokens = 命中 + 未命中，两桶直接对应 cache_read / input；缓存写入恒为 0
 * （Beta 接口不下发 cache_creation）。reasoning_tokens 已含在 completion_tokens 内，
 * 与 Anthropic 侧口径一致，无需换算。
 */
export const toMessageUsage = (usage: CompletionUsage): MessageUsage => {
  const cacheRead = usage.prompt_cache_hit_tokens ?? usage.prompt_tokens_details?.cached_tokens ?? 0
  const input =
    usage.prompt_cache_miss_tokens ?? Math.max(0, (usage.prompt_tokens ?? 0) - cacheRead)
  const safety = usage.completion_tokens_details?.safety_tokens
  return {
    input_tokens: input,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: cacheRead,
    output_tokens: usage.completion_tokens ?? 0,
    ...(safety ? { output_tokens_details: { safety_tokens: safety } } : {}),
  }
}

type BetaChunk = {
  choices?: {
    index?: number
    /** Completions（FIM）的增量在这里 */
    text?: string
    /** Chat Completions 的增量在 delta 里；reasoning_content 是思考模式的思维链增量 */
    delta?: { content?: string | null; reasoning_content?: string | null }
    finish_reason?: string | null
  }[]
  usage?: CompletionUsage
}

/**
 * 解析一个 SSE data 帧为归一事件；[DONE] 与无法解析的内容返回空数组。
 * 结束块（finish_reason 非空）与 usage 同帧下发（两个接口的流式格式一致），
 * 一并映射成 finish 事件。
 */
export const parseBetaChunk = (data: string): BetaStreamEvent[] => {
  if (data === '[DONE]') {
    return []
  }
  let payload: BetaChunk
  try {
    payload = JSON.parse(data) as BetaChunk
  } catch {
    return []
  }
  const choice = payload.choices?.[0]
  const events: BetaStreamEvent[] = []
  const reasoning = choice?.delta?.reasoning_content
  if (reasoning) {
    events.push({ type: 'reasoning', text: reasoning })
  }
  const text = choice?.delta?.content ?? choice?.text
  if (text) {
    events.push({ type: 'text', text })
  }
  if (choice?.finish_reason) {
    events.push({
      type: 'finish',
      reason: choice.finish_reason,
      usage: payload.usage ? toMessageUsage(payload.usage) : undefined,
    })
  } else if (payload.usage) {
    events.push({ type: 'finish', reason: null, usage: toMessageUsage(payload.usage) })
  }
  return events
}
