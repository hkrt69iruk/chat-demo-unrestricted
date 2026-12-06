import type { MessageUsage } from '../api/types.js'
import { isLocalModel } from '../local/catalog.js'
import type { AssistantMessage } from './types.js'
import { modelPriceFor, priceMultiplierFor } from './sessionStats.js'

/**
 * 单条回复的「本轮消耗额度」：把这条回复自己上报的 usage 折算成人民币。
 *
 * - 单价取官方价格表（元 / 百万 tokens，空闲时段），高峰时段 ×2；
 * - 缓存写入按未命中价计入输入；上下文占用 = 本轮发出去的输入 token；
 * - 本地模型、预设回答、关键词拒答没有 API 费用，直接标「免费」。
 *
 * 每条回复各算各的，所以翻历史、切分支都能看到那一轮的真实费用。
 */

export type RoundFreeKind = 'local' | 'staged' | 'refusal'
export type RoundCostRowKey = 'miss' | 'hit' | 'output'

export type RoundCostRow = {
  key: RoundCostRowKey
  /** 未命中缓存 / 命中缓存 / 输出 的 token 数 */
  tokens: number
  /** 元 / 百万 tokens */
  price: number
  /** 元 */
  amount: number
}

export type RoundCost = {
  model: string
  at: number
  peak: boolean
  free: RoundFreeKind | null
  /** 未命中缓存的输入（含缓存写入） */
  input: number
  cacheRead: number
  output: number
  /** 元 */
  cost: number
  /** 本轮发出去的输入 token，用作上下文占用 */
  contextTokens: number
  rows: RoundCostRow[]
}

const tokensOf = (usage: MessageUsage | undefined) => ({
  input: (usage?.input_tokens ?? 0) + (usage?.cache_creation_input_tokens ?? 0),
  cacheRead: usage?.cache_read_input_tokens ?? 0,
  output: usage?.output_tokens ?? 0,
})

export const roundCostFor = (
  message: AssistantMessage,
  at: Date = new Date(message.createdAt)
): RoundCost => {
  const model = message.model ?? ''
  const { input, cacheRead, output } = tokensOf(message.usage)
  const free: RoundFreeKind | null =
    message.localReply === 'staged'
      ? 'staged'
      : message.localReply === 'refusal'
        ? 'refusal'
        : model !== '' && isLocalModel(model)
          ? 'local'
          : null
  const price = modelPriceFor(model)
  const multiplier = priceMultiplierFor(model, at)
  const peak = multiplier > 1
  const rows: RoundCostRow[] = []
  if (input > 0) {
    rows.push({
      key: 'miss',
      tokens: input,
      price: price.cacheMiss,
      amount: (input * price.cacheMiss * multiplier) / 1e6,
    })
  }
  if (cacheRead > 0) {
    rows.push({
      key: 'hit',
      tokens: cacheRead,
      price: price.cacheHit,
      amount: (cacheRead * price.cacheHit * multiplier) / 1e6,
    })
  }
  if (output > 0) {
    rows.push({
      key: 'output',
      tokens: output,
      price: price.output,
      amount: (output * price.output * multiplier) / 1e6,
    })
  }
  return {
    model,
    at: at.getTime(),
    peak,
    free,
    input,
    cacheRead,
    output,
    cost: free ? 0 : rows.reduce((sum, row) => sum + row.amount, 0),
    contextTokens: input + cacheRead,
    rows,
  }
}
