/**
 * 酒馆一次性 AI 任务执行器（2.7.46 小说转卡配套）。
 * 复用长期记忆提炼同款管线：本地模型走 generateLocalText，云端走 streamMessage
 * （官方提供商固定用 Flash、关思考、temperature 0），只返回文本，不落任何会话。
 */
import { generateLocalText } from '../local/stream.js'
import { streamMessage } from '../api/client.js'
import { isLocalModel } from '../local/catalog.js'
import { useSettings } from '../settings.js'
import { createRequestUsageRecorder, noteTavernAiUsage } from '../chat/usageLedger.js'
import { estimateTokens } from '../chat/sessionStats.js'

export type AiJsonRequest = { system: string; user: string }

export type AiRunOptions = {
  maxTokens?: number
  timeoutMs?: number
  signal?: AbortSignal
  /**
   * 模型覆盖（2.7.46 小说向导「切换 AI」）：指定 id 时云端按该 id 请求
   * （官方提供商走 deepseek-chat / deepseek-reasoner，其他提供商按自定义接口原样透传）；
   * 缺省沿用设置里的模型。
   */
  model?: string
}

const TIMEOUT_MS = 120_000

export async function runTavernAiJson(
  request: AiJsonRequest,
  options?: AiRunOptions
): Promise<string> {
  const settings = useSettings.getState()
  const override = (options?.model ?? '').trim()
  const local = override === '' ? isLocalModel(settings.model) : false
  const controller = new AbortController()
  const timer = setTimeout(
    () => controller.abort(),
    Math.max(options?.timeoutMs ?? TIMEOUT_MS, 10_000)
  )
  const forward = options?.signal
  const onAbort = () => controller.abort()
  if (forward) {
    if (forward.aborted) {
      clearTimeout(timer)
      throw new Error('已取消')
    }
    forward.addEventListener('abort', onAbort, { once: true })
  }
  const maxTokens = options?.maxTokens ?? 4096
  // 计费类目（2.7.47）：酒馆一次性调用统一记入「酒馆 AI」（账本 v4 的 tavern 子结构），
  // 不占会话维度。本地路径下 override 必为空（见 local 判定），直接沿用设置里的模型。
  const model = local
    ? settings.model
    : override !== ''
      ? override
      : settings.apiProvider === 'deepseek'
        ? 'deepseek-flash'
        : settings.model
  const requestUsage = createRequestUsageRecorder(model, { kind: 'tavern' })
  try {
    if (local) {
      const text = await generateLocalText({
        system: request.system,
        user: request.user,
        maxTokens,
        signal: controller.signal,
      })
      // generateLocalText 只返回正文，拿不到引擎侧真实 usage，按字符估算 input / output 入账
      // （estimateTokens：CJK 每字约 1 token、其余约 0.25，属估算值）。
      // 本地模型按免费计价（cost 为 0），估算量仅用于统计页展示消耗。
      noteTavernAiUsage(model, {
        input_tokens: estimateTokens(request.system) + estimateTokens(request.user),
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        output_tokens: estimateTokens(text),
      })
      return text
    }
    const apiKey = (settings.apiKey ?? '').trim()
    if (apiKey === '') {
      throw new Error('缺少 API Key')
    }
    const events = streamMessage(
      apiKey,
      {
        model,
        system: request.system,
        messages: [{ role: 'user', content: request.user }],
        thinking: { type: 'disabled' },
        temperature: 0,
        max_tokens: maxTokens,
        tools: [],
      },
      controller.signal
    )
    let output = ''
    for await (const event of events) {
      requestUsage.observe(event)
      if (event.type === 'content_block_start' && event.content_block.type === 'text') {
        output += event.content_block.text
      } else if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        output += event.delta.text
      }
    }
    return output
  } finally {
    // 与压缩摘要同款口径：即便中途报错 / 取消，已上报的 usage 也照常入账；未收到则不记
    requestUsage.record()
    clearTimeout(timer)
    if (forward) {
      forward.removeEventListener('abort', onAbort)
    }
  }
}
