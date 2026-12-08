import { estimateTokens } from './sessionStats.js'
import type { Message } from './types.js'

/**
 * 自动剪裁（2.7.48 需求4）：上下文用量顶到窗口 100% 极限时，把最早的若干轮历史
 * 置入剪裁模式——本地记录与界面都保留（降透明度 + ✂ 徽标），只是不再下发给模型，
 * 用户随时可以在消息上点 ✂ 放回上下文。
 *
 * 与自动压缩互补：压缩把整段早期对话折成摘要（要发一次模型请求），剪裁只是
 * 逐条把消息摘出请求（零请求、可逆、即时生效）。本模块只做纯计算：
 * 判断是否需要剪（autoPruneNeeded）与挑出该剪哪些消息（planAutoPrune），
 * 落库、toast 与批量置位都由 store.ts 的收尾点负责。
 */

/** 触发线：最近一次请求的用量达到窗口的 100% 才动手剪裁 */
export const AUTO_PRUNE_TRIGGER_RATIO = 1.0

/** 释放目标：剪裁后把估算占用压回窗口的 90%，给后续对话留出余量 */
export const AUTO_PRUNE_TARGET_RATIO = 0.9

/** 始终保留最近 2 轮原文，与自动压缩同一口径，刚聊过的内容不会被剪掉 */
export const KEEP_ROUNDS = 2

/** 单次最多剪 20 条：避免一把清空长历史，也让用户可以分批放回 */
export const MAX_PRUNE_MESSAGES = 20

/**
 * 是否触发自动剪裁：用量 / 窗口 ≥ 100%。
 * 用量来自 contextUsage 记录的服务端真实 input tokens，窗口来自 contextWindowFor(model)。
 */
export const autoPruneNeeded = (tokens: number, window: number): boolean => {
  if (!Number.isFinite(tokens) || !Number.isFinite(window) || window <= 0) {
    return false
  }
  return tokens / window >= AUTO_PRUNE_TRIGGER_RATIO
}

export type AutoPruneOptions = {
  /** 最近一次请求的上下文用量（tokens） */
  tokens: number
  /** 模型上下文窗口 */
  window: number
  /** 压缩摘要覆盖到的最后一条消息 id：它及之前的消息已不进请求，不重复剪 */
  compressedUpToId?: string
  /** 保留最近几轮，缺省 KEEP_ROUNDS；导出成参数只为测试可调 */
  keepRounds?: number
  /** 单次剪裁条数上限，缺省 MAX_PRUNE_MESSAGES */
  maxPrune?: number
}

/**
 * 助手回答正文：取末尾连续的非模板 text 块，与 reply.ts 的 getReplyAnswerText 同口径。
 * 这里本地实现而非 import，是为了让本模块保持无副作用、可在 node --test 直接加载
 * （reply.ts 会牵入 assets/*.txt 的打包器依赖）。
 */
const assistantAnswerText = (message: Extract<Message, { role: 'assistant' }>): string => {
  let text = ''
  for (let index = message.blocks.length - 1; index >= 0; index -= 1) {
    const block = message.blocks[index]
    if (block.type !== 'text' || block.isTemplate) {
      break
    }
    text = block.text + text
  }
  return text
}

/** 一条消息在请求里占的估算体量：用户取正文，助手取回答正文（不含思维链） */
const messageTokens = (message: Message): number =>
  estimateTokens(message.role === 'user' ? message.content : assistantAnswerText(message))

/** 按提问切轮：一条 user 开启一轮，其后的消息（含多条助手回答）都算这一轮 */
const groupRounds = (messages: readonly Message[]): Message[][] => {
  const rounds: Message[][] = []
  let current: Message[] | undefined
  for (const message of messages) {
    if (message.role === 'user' || !current) {
      current = []
      rounds.push(current)
    }
    current.push(message)
  }
  return rounds
}

/**
 * 挑出应剪裁的消息 id：从最旧的可见历史开始，跳过压缩摘要已覆盖的部分、
 * 跳过已剪裁的消息、跳过最近 keepRounds 轮（当前提问就在其中，不会被剪），
 * 整轮一起选以保证请求历史成对干净；按 estimateTokens 累加释放量，
 * 直到估算占用回到窗口的 90% 或触达单次条数上限。
 *
 * 返回空数组表示无需剪裁（用量还在目标线内 / 没有可剪的轮次 / 历史为空）。
 */
export const planAutoPrune = (
  messages: readonly Message[],
  options: AutoPruneOptions
): string[] => {
  if (messages.length === 0) {
    return []
  }
  const window = options.window
  if (!Number.isFinite(window) || window <= 0) {
    return []
  }
  const tokens = Number.isFinite(options.tokens) && options.tokens > 0 ? options.tokens : 0
  // 已经低于释放目标：不剪（正常链路里 autoPruneNeeded 已经先拦过一次）
  if (tokens / window <= AUTO_PRUNE_TARGET_RATIO) {
    return []
  }
  const keepRounds =
    typeof options.keepRounds === 'number' && Number.isFinite(options.keepRounds)
      ? Math.max(0, Math.trunc(options.keepRounds))
      : KEEP_ROUNDS
  const maxPrune =
    typeof options.maxPrune === 'number' && Number.isFinite(options.maxPrune)
      ? Math.max(0, Math.trunc(options.maxPrune))
      : MAX_PRUNE_MESSAGES
  if (maxPrune <= 0) {
    return []
  }

  // 压缩摘要覆盖区之前的消息已经不进请求，跳过；找不到该消息时按全量历史处理
  let start = 0
  const compressedUpToId = options.compressedUpToId
  if (compressedUpToId) {
    const cutoff = messages.findIndex((message) => message.id === compressedUpToId)
    if (cutoff >= 0) {
      start = cutoff + 1
    }
  }
  const eligible = messages.slice(start)

  const rounds = groupRounds(eligible)
  // 最近 keepRounds 轮保留原文（当前提问也在其中）
  const prunable = rounds.slice(0, Math.max(0, rounds.length - keepRounds))

  const ids: string[] = []
  let freed = 0
  for (const round of prunable) {
    // 已剪裁的消息不在请求里，既不重复选也不计入释放量
    const fresh = round.filter((message) => message.pruned !== true)
    if (fresh.length === 0) {
      continue
    }
    // 整轮进出：拆半轮会让回答孤立在请求历史里，超上限就整轮不剪
    if (ids.length + fresh.length > maxPrune) {
      break
    }
    for (const message of fresh) {
      ids.push(message.id)
      freed += messageTokens(message)
    }
    if ((tokens - freed) / window <= AUTO_PRUNE_TARGET_RATIO) {
      break
    }
  }
  return ids
}
