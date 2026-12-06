import type { AssistantBlockParam, MessageStreamEvent } from './types.js'

/** Collect the original wire content, before display transforms or poisoning.
 * Tool continuations must replay signed thinking and the entire ordered turn. */
export const createToolContinuation = () => {
  const content = new Map<number, AssistantBlockParam>()
  const json = new Map<number, string>()
  return {
    observe(event: MessageStreamEvent) {
      if (event.type === 'content_block_start') {
        const block = event.content_block
        if (['text', 'thinking', 'redacted_thinking', 'tool_use'].includes(block.type)) {
          content.set(event.index, { ...block } as AssistantBlockParam)
        }
      } else if (event.type === 'content_block_delta') {
        const block = content.get(event.index)
        const delta = event.delta
        if (block?.type === 'text' && delta.type === 'text_delta') {
          block.text += delta.text
        }
        if (block?.type === 'thinking' && delta.type === 'thinking_delta') {
          block.thinking += delta.thinking
        }
        if (block?.type === 'thinking' && delta.type === 'signature_delta') {
          block.signature = (block.signature ?? '') + delta.signature
        }
        if (block?.type === 'tool_use' && delta.type === 'input_json_delta') {
          json.set(event.index, (json.get(event.index) ?? '') + delta.partial_json)
        }
      }
    },
    content(): AssistantBlockParam[] {
      return [...content.entries()]
        .sort(([a], [b]) => a - b)
        .map(([index, block]) => {
          const inputJson = json.get(index)
          if (block.type !== 'tool_use' || inputJson === undefined) {
            return block
          }
          // Invalid/truncated input must never become an executable empty object.
          return { ...block, input: JSON.parse(inputJson) }
        })
    },
  }
}
