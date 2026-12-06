import { ApiError, request } from './transport.js'
import { normalizeProviderUrl, providerHeaders, type ProviderConfig } from './provider.js'
import { readServerSentEvents } from './sse.js'
import { readMessageEvent } from './parseEvent.js'
import type { CreateMessageRequest, MessageStreamEvent, MessageUsage, StopReason } from './types.js'

// Wire payloads vary between compatible implementations; validate at the consumed fields.
type Wire = {
  type?: string
  id?: string
  model?: string
  delta?: string
  index?: number
  response?: Wire
  item?: Wire
  error?: Wire
  message?: string
  incomplete_details?: Wire
  reason?: string
  usage?: Wire
  input_tokens?: number
  prompt_tokens?: number
  promptTokenCount?: number
  cache_read_input_tokens?: number
  cachedContentTokenCount?: number
  cache_creation_input_tokens?: number
  cached_tokens?: number
  output_tokens?: number
  completion_tokens?: number
  candidatesTokenCount?: number
  thoughtsTokenCount?: number
  input_tokens_details?: Wire
  prompt_tokens_details?: Wire
  choices?: {
    delta?: {
      content?: string
      reasoning_content?: string
      reasoning?: string
      refusal?: string
      tool_calls?: Wire[]
    }
    finish_reason?: string
  }[]
  function?: { name?: string; arguments?: string }
  name?: string
  arguments?: string
  call_id?: string
  output_index?: number
  item_id?: string
  usageMetadata?: Wire
  promptFeedback?: Wire
  blockReason?: string
  candidates?: {
    content?: {
      parts?: {
        text?: string
        thought?: boolean
        thoughtSignature?: string
        functionCall?: { id?: string; name: string; args?: unknown }
      }[]
    }
    finishReason?: string
  }[]
}
type RequestBlock = {
  thoughtSignature?: string
  type: string
  text: string
  signature: string
  id: string
  name: string
  input: unknown
  tool_use_id: string
  content: string
}
const usage = (raw: Wire = {}): MessageUsage => ({
  input_tokens: Math.max(
    0,
    (raw.input_tokens ?? raw.prompt_tokens ?? raw.promptTokenCount ?? 0) -
      (raw.input_tokens_details?.cached_tokens ??
        raw.prompt_tokens_details?.cached_tokens ??
        raw.cachedContentTokenCount ??
        0)
  ),
  cache_read_input_tokens:
    raw.cache_read_input_tokens ??
    raw.input_tokens_details?.cached_tokens ??
    raw.prompt_tokens_details?.cached_tokens ??
    raw.cachedContentTokenCount ??
    0,
  cache_creation_input_tokens: raw.cache_creation_input_tokens ?? 0,
  output_tokens:
    raw.output_tokens ??
    raw.completion_tokens ??
    (raw.candidatesTokenCount ?? 0) + (raw.thoughtsTokenCount ?? 0),
})
const stopReason = (reason: string): StopReason => {
  if (['length', 'MAX_TOKENS', 'max_tokens'].includes(reason)) {
    return 'max_tokens'
  }
  if (['tool_calls', 'function_call', 'tool_use'].includes(reason)) {
    return 'tool_use'
  }
  if (['content_filter', 'SAFETY', 'RECITATION', 'refusal'].includes(reason)) {
    return 'refusal'
  }
  return 'end_turn'
}

const clientTools = (body: CreateMessageRequest) => {
  if (body.tools?.some((tool) => 'type' in tool)) {
    throw new ApiError('protocol', 'DeepSeek server tools are not supported by other providers')
  }
  return body.tools?.filter((tool) => 'input_schema' in tool) ?? []
}
const blocks = (content: CreateMessageRequest['messages'][number]['content']): RequestBlock[] =>
  (typeof content === 'string'
    ? [{ type: 'text', text: content }]
    : content) as unknown as RequestBlock[]

/** Translate the shared Messages representation without leaking DeepSeek extensions. */
export const buildProviderRequest = (
  config: ProviderConfig,
  body: CreateMessageRequest
): { url: string; body: Record<string, unknown> } => {
  if (!body.model.trim()) {
    throw new ApiError('protocol', 'Select or enter a model ID for this provider')
  }
  const tools = clientTools(body)
  for (const message of body.messages) {
    for (const block of blocks(message.content)) {
      if (
        [
          'image',
          'document',
          'server_tool_use',
          'web_search_tool_result',
          'web_fetch_tool_result',
        ].includes(block.type)
      ) {
        throw new ApiError(
          'protocol',
          'DeepSeek files and server-tool history cannot be used with other providers; start a text conversation'
        )
      }
    }
  }
  const base = normalizeProviderUrl(config.baseUrl)
  const choice = body.tool_choice
  if (config.protocol === 'anthropic') {
    const messages = body.messages.map((message) => ({
      role: message.role === 'latest_reminder' ? 'user' : message.role,
      content: blocks(message.content).filter(
        (block) => block.type !== 'thinking' || block.signature
      ),
    }))
    // Shared DeepSeek controls are not native Anthropic defaults. Sampling is
    // deliberately omitted: several current models reject even default values.
    const adaptive = /^claude-(?:opus-(?:4-[6-9]|5)|sonnet-(?:4-6|5)|haiku-5|fable-|mythos-)/.test(
      body.model
    )
    const thinkingBudget =
      !adaptive && body.thinking.type === 'enabled' ? body.thinking.budget_tokens : undefined
    const maxTokens = body.max_tokens ?? Math.max(4096, (thinkingBudget ?? 0) + 1024)
    if (thinkingBudget && (thinkingBudget < 1024 || maxTokens <= thinkingBudget)) {
      throw new ApiError(
        'protocol',
        'Anthropic thinking requires a budget of at least 1024 and an output limit greater than that budget'
      )
    }
    return {
      url: `${base}/messages`,
      body: {
        model: body.model,
        system: body.system,
        messages,
        max_tokens: maxTokens,
        stream: true,
        ...(body.thinking.type === 'enabled'
          ? adaptive
            ? { thinking: { type: 'adaptive', display: 'summarized' } }
            : thinkingBudget
              ? { thinking: body.thinking }
              : {}
          : {}),
        ...(tools.length ? { tools, ...(choice ? { tool_choice: choice } : {}) } : {}),
      },
    }
  }
  if (config.protocol === 'gemini') {
    const names = new Map<string, string>()
    body.messages.forEach((message) =>
      blocks(message.content).forEach((block) => {
        if (block.type === 'tool_use') {
          names.set(block.id, block.name)
        }
      })
    )
    return {
      url: `${base}/models/${encodeURIComponent(body.model.replace(/^models\//, ''))}:streamGenerateContent?alt=sse`,
      body: {
        systemInstruction: { parts: [{ text: body.system }] },
        contents: body.messages.map((message) => ({
          role: message.role === 'assistant' ? 'model' : 'user',
          parts: blocks(message.content).flatMap((block): Record<string, unknown>[] => {
            if (block.type === 'text') {
              return [{ text: block.text }]
            }
            if (block.type === 'tool_use') {
              return [
                {
                  functionCall: { name: block.name, args: block.input },
                  ...(block.thoughtSignature ? { thoughtSignature: block.thoughtSignature } : {}),
                },
              ]
            }
            if (block.type === 'tool_result') {
              return [
                {
                  functionResponse: {
                    name: names.get(block.tool_use_id) ?? block.tool_use_id,
                    response: { result: block.content },
                  },
                },
              ]
            }
            return []
          }),
        })),
        generationConfig: {
          ...(body.thinking.type === 'enabled'
            ? {
                thinkingConfig: {
                  includeThoughts: true,
                  ...(body.thinking.budget_tokens
                    ? { thinkingBudget: body.thinking.budget_tokens }
                    : {}),
                },
              }
            : {}),
          ...(body.max_tokens ? { maxOutputTokens: body.max_tokens } : {}),
          ...(body.temperature !== undefined ? { temperature: body.temperature } : {}),
          ...(body.top_p !== undefined ? { topP: body.top_p } : {}),
        },
        ...(tools.length
          ? {
              tools: [
                {
                  functionDeclarations: tools.map((tool) => ({
                    name: tool.name,
                    description: tool.description,
                    parameters: tool.input_schema,
                  })),
                },
              ],
              ...(choice
                ? {
                    toolConfig: {
                      functionCallingConfig: {
                        mode: choice.type === 'auto' ? 'AUTO' : 'ANY',
                        ...(choice.type === 'tool' ? { allowedFunctionNames: [choice.name] } : {}),
                      },
                    },
                  }
                : {}),
            }
          : {}),
      },
    }
  }
  const messages: Record<string, unknown>[] = [{ role: 'system', content: body.system }]
  const input: Record<string, unknown>[] = []
  for (const message of body.messages) {
    const content = blocks(message.content)
    const text = content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n')
    const calls = content.filter((block) => block.type === 'tool_use')
    const role = message.role === 'latest_reminder' ? 'user' : message.role
    for (const block of content.filter((block) => block.type === 'tool_result')) {
      messages.push({ role: 'tool', tool_call_id: block.tool_use_id, content: block.content })
      input.push({
        type: 'function_call_output',
        call_id: block.tool_use_id,
        output: block.content,
      })
    }
    if (text || calls.length || !content.length) {
      messages.push({
        role,
        content: text || null,
        ...(calls.length
          ? {
              tool_calls: calls.map((block) => ({
                id: block.id,
                type: 'function',
                function: { name: block.name, arguments: JSON.stringify(block.input) },
              })),
            }
          : {}),
      })
    }
    if (text) {
      input.push({ role, content: text })
    }
    for (const call of calls) {
      input.push({
        type: 'function_call',
        call_id: call.id,
        name: call.name,
        arguments: JSON.stringify(call.input),
      })
    }
  }
  const toolChoice =
    choice?.type === 'tool'
      ? { type: 'function', function: { name: choice.name } }
      : choice?.type === 'any'
        ? 'required'
        : 'auto'
  if (config.protocol === 'responses') {
    return {
      url: `${base}/responses`,
      body: {
        model: body.model,
        instructions: body.system,
        input,
        stream: true,
        ...(body.max_tokens ? { max_output_tokens: body.max_tokens } : {}),
        ...(body.temperature !== undefined ? { temperature: body.temperature } : {}),
        ...(body.top_p !== undefined ? { top_p: body.top_p } : {}),
        ...(body.reasoning_effort
          ? {
              reasoning: {
                effort: body.reasoning_effort === 'max' ? 'high' : body.reasoning_effort,
              },
            }
          : {}),
        ...(tools.length
          ? {
              tools: tools.map((tool) => ({
                type: 'function',
                name: tool.name,
                description: tool.description,
                parameters: tool.input_schema,
              })),
              tool_choice:
                choice?.type === 'tool' ? { type: 'function', name: choice.name } : toolChoice,
            }
          : {}),
      },
    }
  }
  return {
    url: `${base}/chat/completions`,
    body: {
      model: body.model,
      messages,
      stream: true,
      stream_options: { include_usage: true },
      ...(body.max_tokens ? { max_tokens: body.max_tokens } : {}),
      ...(body.temperature !== undefined ? { temperature: body.temperature } : {}),
      ...(body.top_p !== undefined ? { top_p: body.top_p } : {}),
      ...(body.frequency_penalty !== undefined
        ? { frequency_penalty: body.frequency_penalty }
        : {}),
      ...(body.presence_penalty !== undefined ? { presence_penalty: body.presence_penalty } : {}),
      ...(body.reasoning_effort
        ? { reasoning_effort: body.reasoning_effort === 'max' ? 'high' : body.reasoning_effort }
        : {}),
      ...(tools.length
        ? {
            tools: tools.map((tool) => ({
              type: 'function',
              function: {
                name: tool.name,
                description: tool.description,
                parameters: tool.input_schema,
              },
            })),
            tool_choice: toolChoice,
          }
        : {}),
    },
  }
}

export async function* streamProviderMessage(
  config: ProviderConfig,
  apiKey: string,
  body: CreateMessageRequest,
  signal: AbortSignal
): AsyncGenerator<MessageStreamEvent> {
  const wire = buildProviderRequest(config, body)
  const response = await request(
    wire.url,
    {
      method: 'POST',
      signal,
      redirect: 'error',
      headers: {
        ...providerHeaders(config, apiKey),
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(wire.body),
    },
    { key: 'apiCustomNetworkFailed' }
  )
  if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
    throw new ApiError('protocol', 'Expected a server-sent event stream')
  }
  let started = false
  let complete = false
  let reason: StopReason = 'end_turn'
  let totals = usage()
  const indices = new Map<string, number>()
  const tools = new Set<string>()
  let nextIndex = 0
  function* text(key: string, value: string, thinking = false): Generator<MessageStreamEvent> {
    if (!value) {
      return
    }
    let index = indices.get(key)
    if (index === undefined) {
      index = nextIndex++
      indices.set(key, index)
      yield {
        type: 'content_block_start',
        index,
        content_block: thinking
          ? { type: 'thinking', thinking: '', signature: '' }
          : { type: 'text', text: '' },
      }
    }
    yield {
      type: 'content_block_delta',
      index,
      delta: thinking
        ? { type: 'thinking_delta', thinking: value }
        : { type: 'text_delta', text: value },
    }
  }
  function* tool(
    key: string,
    id: string,
    name: string,
    args: string,
    thoughtSignature?: string
  ): Generator<MessageStreamEvent> {
    let index = indices.get(key)
    if (index === undefined) {
      if (!id || !name) {
        throw new ApiError('protocol', 'Tool stream did not supply an ID and name')
      }
      index = nextIndex++
      indices.set(key, index)
      tools.add(key)
      yield {
        type: 'content_block_start',
        index,
        content_block: {
          type: 'tool_use',
          id,
          name,
          input: {},
          ...(thoughtSignature ? { thoughtSignature } : {}),
        },
      }
    }
    if (args) {
      yield {
        type: 'content_block_delta',
        index,
        delta: { type: 'input_json_delta', partial_json: args },
      }
    }
  }
  for await (const frame of readServerSentEvents(response.body, signal)) {
    if (signal.aborted) {
      throw signal.reason
    }
    if (frame.data === '[DONE]') {
      break
    }
    let chunk: Wire
    try {
      chunk = JSON.parse(frame.data)
    } catch {
      throw new ApiError('protocol', 'Invalid JSON in provider stream')
    }
    if (
      frame.event === 'error' ||
      chunk.error ||
      chunk.type === 'error' ||
      ['response.failed', 'response.incomplete'].includes(chunk.type ?? '')
    ) {
      if (
        chunk.type !== 'response.incomplete' ||
        chunk.response?.incomplete_details?.reason !== 'max_output_tokens'
      ) {
        throw new ApiError(
          'stream',
          chunk.error?.message ?? chunk.response?.error?.message ?? 'Provider stream failed'
        )
      }
    }
    if (config.protocol === 'anthropic') {
      const native = chunk as unknown as { type: string; message?: { usage?: Wire }; usage?: Wire }
      const partial = native.type === 'message_start' ? native.message?.usage : native.usage
      if (partial) {
        const normalized = usage(partial)
        for (const key of [
          'input_tokens',
          'output_tokens',
          'cache_read_input_tokens',
          'cache_creation_input_tokens',
        ] as const) {
          if (partial[key] !== undefined) {
            totals[key] = normalized[key]
          }
        }
        if (native.type === 'message_start' && native.message) {
          native.message.usage = { ...totals } as Wire
        } else {
          native.usage = { ...totals } as Wire
        }
      }
      const event = readMessageEvent(native)
      if (event) {
        yield event
        if (event.type === 'message_stop') {
          return
        }
      }
      continue
    }
    if (!started) {
      started = true
      yield {
        type: 'message_start',
        message: {
          id: chunk.id ?? chunk.response?.id ?? `provider-${Date.now()}`,
          model: chunk.model ?? chunk.response?.model ?? body.model,
          usage: totals,
        },
      }
    }
    if (config.protocol === 'chat-completions') {
      if (chunk.usage) {
        totals = usage(chunk.usage)
      }
      const choice = chunk.choices?.[0]
      const delta = choice?.delta ?? {}
      yield* text('text', delta.content ?? '')
      yield* text('thinking', delta.reasoning_content ?? delta.reasoning ?? '', true)
      yield* text('refusal', delta.refusal ?? '')
      for (const call of delta.tool_calls ?? []) {
        yield* tool(
          `tool-${call.index ?? 0}`,
          call.id ?? '',
          call.function?.name ?? '',
          call.function?.arguments ?? ''
        )
      }
      if (choice?.finish_reason) {
        complete = true
        reason = stopReason(choice.finish_reason)
      }
    } else if (config.protocol === 'responses') {
      if (chunk.type === 'response.output_text.delta' || chunk.type === 'response.refusal.delta') {
        yield* text(`text-${chunk.output_index}`, chunk.delta ?? '')
      }
      if (
        ['response.reasoning_summary_text.delta', 'response.reasoning_text.delta'].includes(
          chunk.type ?? ''
        )
      ) {
        yield* text(`thinking-${chunk.output_index}`, chunk.delta ?? '', true)
      }
      if (chunk.type === 'response.output_item.added' && chunk.item?.type === 'function_call') {
        yield* tool(
          chunk.item.id ?? '',
          chunk.item.call_id ?? '',
          chunk.item.name ?? '',
          chunk.item.arguments ?? ''
        )
      }
      if (chunk.type === 'response.function_call_arguments.delta') {
        yield* tool(chunk.item_id ?? '', '', '', chunk.delta ?? '')
      }
      if (chunk.type === 'response.completed' || chunk.type === 'response.incomplete') {
        complete = true
        totals = usage(chunk.response?.usage)
        reason =
          chunk.type === 'response.incomplete' ? 'max_tokens' : tools.size ? 'tool_use' : 'end_turn'
      }
    } else {
      if (chunk.usageMetadata) {
        totals = usage(chunk.usageMetadata)
      }
      if (chunk.promptFeedback?.blockReason) {
        throw new ApiError(
          'stream',
          `Gemini blocked the prompt: ${chunk.promptFeedback.blockReason}`
        )
      }
      const candidate = chunk.candidates?.[0]
      for (const part of candidate?.content?.parts ?? []) {
        if (part.text) {
          yield* text(part.thought ? 'thinking' : 'text', part.text, !!part.thought)
        }
        if (part.functionCall) {
          const key = `gemini-tool-${nextIndex}`
          yield* tool(
            key,
            part.functionCall.id ?? key,
            part.functionCall.name,
            JSON.stringify(part.functionCall.args ?? {}),
            part.thoughtSignature
          )
        }
      }
      if (candidate?.finishReason) {
        complete = true
        if (!['STOP', 'MAX_TOKENS', 'SAFETY', 'RECITATION'].includes(candidate.finishReason)) {
          throw new ApiError('stream', `Gemini generation failed: ${candidate.finishReason}`)
        }
        reason =
          candidate.finishReason === 'STOP' && tools.size
            ? 'tool_use'
            : stopReason(candidate.finishReason)
      }
    }
  }
  if (signal.aborted) {
    throw signal.reason
  }
  if (!complete) {
    throw new ApiError('interrupted', 'Provider stream ended before completion')
  }
  for (const index of indices.values()) {
    yield { type: 'content_block_stop', index }
  }
  yield {
    type: 'message_delta',
    delta: { stop_reason: reason, stop_sequence: null },
    usage: totals,
  }
  yield { type: 'message_stop' }
}
