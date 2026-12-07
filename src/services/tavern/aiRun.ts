/**
 * 酒馆一次性 AI 任务执行器（2.7.46 小说转卡配套）。
 * 复用长期记忆提炼同款管线：本地模型走 generateLocalText，云端走 streamMessage
 * （官方提供商固定用 Flash、关思考、temperature 0），只返回文本，不落任何会话。
 */
import { generateLocalText } from '../local/stream.js'
import { streamMessage } from '../api/client.js'
import { isLocalModel } from '../local/catalog.js'
import { useSettings } from '../settings.js'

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
  try {
    if (local) {
      return await generateLocalText({
        system: request.system,
        user: request.user,
        maxTokens,
        signal: controller.signal,
      })
    }
    const apiKey = (settings.apiKey ?? '').trim()
    if (apiKey === '') {
      throw new Error('缺少 API Key')
    }
    const events = streamMessage(
      apiKey,
      {
        model:
          override !== ''
            ? override
            : settings.apiProvider === 'deepseek'
              ? 'deepseek-flash'
              : settings.model,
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
      if (event.type === 'content_block_start' && event.content_block.type === 'text') {
        output += event.content_block.text
      } else if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        output += event.delta.text
      }
    }
    return output
  } finally {
    clearTimeout(timer)
    if (forward) {
      forward.removeEventListener('abort', onAbort)
    }
  }
}
