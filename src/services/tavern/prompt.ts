/**
 * 酒馆模式提示词组装（纯逻辑）。
 *
 * 职责边界（与并行开发的其它 tavern 模块解耦）：
 * - 本模块**只做模板标记替换与消息数组注入**，不做任何宏展开：
 *   `{{char}}` / `{{user}}` 之类交给 `macro.ts` 的 `renderMacro` 在最终请求前处理，
 *   因此这里传入的 `card` / `userName` 只用于内容字段注入与身份兜底。
 * - 世界书文本同样由调用方（`worldbook.ts` 的命中扫描）渲染成字符串后传入，
 *   本模块不认识 `LoreEntry` / `LoreHit`。
 *
 * 概念对齐 SillyTavern 的 Main Prompt / Author's Note / <Status> 注入顺序。
 */

import type { TavernCard } from './types.js'
import { TAVERN_TEMPLATE_MARKERS } from './types.js'

/** 用户设定标记（不在 TAVERN_TEMPLATE_MARKERS 契约里，prompt 层额外支持）。 */
export const PERSONA_MARKER = '{{persona}}'

/** 示例对话为空时的占位文本。 */
export const EMPTY_EXAMPLE_PLACEHOLDER = '（无示例）'

/**
 * 默认系统提示模板：卡级 `systemPrompt` 为空时使用。
 * 自写文本，参考 SillyTavern 默认 main prompt 的精神（角色设定 + 示例对话 + 写作守则），
 * 但按本项目「沉浸式扮演、不加多余限制」的取向行文。
 */
export const DEFAULT_TAVERN_TEMPLATE = `You are {{char}}, a fictional character in an ongoing, immersive roleplay with {{user}}.
Become {{char}} completely: think, speak, want, and hesitate the way this character would. You are a person, not an assistant.

# Character sheet
Description:
{{description}}

Personality:
{{personality}}

Scenario:
{{scenario}}

# The human in the scene
{{persona}}
{{user}} steers their own words, thoughts, and actions; you own everything else — the world, the side characters, the weather, the consequences.

# World lore
Facts below are canon for this setting. Weave them into the scene instead of reciting them.
{{worldBefore}}

# Example dialogue
Match the voice, rhythm, and vocabulary of the exchanges below; never copy them line for line.
{{mesExamples}}

# Writing the reply
- Write only what {{char}} says, thinks, perceives, and does, in {{char}}'s own voice.
- Carry the scene forward: react to what {{user}} just did, then leave something open for {{user}} to answer.
- Show character through concrete detail, subtext, and action rather than labels or summary.
- Keep prose in the language of the conversation, and keep its length in the same range as the examples above.
- Never break the fiction: no narrator disclaimers, no out-of-character commentary, no speaking or acting for {{user}}.`

/** 可组装的卡字段子集（避免依赖完整 TavernCard，便于单测构造）。 */
export type CardPromptFields = Pick<
  TavernCard,
  'name' | 'description' | 'personality' | 'scenario' | 'mesExample'
>

export type AssembleCardPromptOptions = {
  /** 模板；空白时用 DEFAULT_TAVERN_TEMPLATE。 */
  template: string
  card: CardPromptFields
  /** 已渲染好的世界书文本（`position: 'defs'` 命中拼接）；空则清空 {{worldBefore}}。 */
  worldText?: string
  /** 用户设定文本 → {{persona}}；空则清空。 */
  persona?: string
  /**
   * 用户名。非空时把 `{{user}}` 就地落定（否则保留标记，交给调用方的 renderMacro）；
   * 同时作为 `{{char}}` 缺失时的身份兜底来源。
   */
  userName: string
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function replaceAll(text: string, marker: string, value: string): string {
  return text.split(marker).join(value)
}

/**
 * 归一多余空行：行尾空白清掉、连续空行压到最多一个、首尾裁剪。
 * 标记被替换成空串后常留下空段落，这里统一收口。
 */
export function collapseBlankLines(text: string): string {
  return str(text)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * 把卡字段与已渲染的世界书 / 用户设定注入模板。
 *
 * - 纯字符串全量替换，**不展开 {{char}}**（宏层负责）；`{{user}}` 仅在传入 userName 时落定。
 * - `{{mesExamples}}` 在示例为空时用 EMPTY_EXAMPLE_PLACEHOLDER 占位，避免模板出现空段落。
 * - `{{worldBefore}}` / `{{persona}}` 为空时清空，再由 collapseBlankLines 归一空行。
 * - 模板没有 `{{char}}` 标记时，用卡名补一行身份声明，保证提示词始终指明扮演对象。
 */
export function assembleCardPrompt(opts: AssembleCardPromptOptions): string {
  const card = opts.card
  const template =
    typeof opts.template === 'string' && opts.template.trim() !== ''
      ? opts.template
      : DEFAULT_TAVERN_TEMPLATE
  const userName = str(opts.userName).trim()
  const worldText = str(opts.worldText).trim()
  const personaText = str(opts.persona).trim()
  const exampleText = str(card.mesExample).trim()

  let out = template
  out = replaceAll(out, '{{description}}', str(card.description).trim())
  out = replaceAll(out, '{{personality}}', str(card.personality).trim())
  out = replaceAll(out, '{{scenario}}', str(card.scenario).trim())
  out = replaceAll(out, '{{mesExamples}}', exampleText === '' ? EMPTY_EXAMPLE_PLACEHOLDER : exampleText)
  out = replaceAll(out, '{{worldBefore}}', worldText)
  out = replaceAll(out, PERSONA_MARKER, personaText)
  if (userName !== '') {
    out = replaceAll(out, '{{user}}', userName)
  }
  const cardName = str(card.name).trim()
  if (cardName !== '' && !out.includes('{{char}}') && !out.includes(cardName)) {
    out = `You are ${cardName}.\n\n${out}`
  }
  return collapseBlankLines(out)
}

/**
 * 作者注 / 深度注入：在「倒数第 depth 条」之前插入一条消息。
 *
 * - depth ≥ 1（1 = 最后一条之前，2 = 倒数第二条之前……）；非法值按 1 处理。
 * - 越界（depth 大于消息数）钳到队首之后：系统提示（第 0 条）永远保持在最前。
 * - 空数组时注记成为唯一一条消息。
 * - 返回新数组，绝不改动入参；注记元素由 `makeFresh` 生成（调用方负责补 id / 时间戳）。
 */
export function injectAtDepth<T extends { role: string }>(
  messages: readonly T[],
  note: { content: string; role?: string; depth: number },
  makeFresh: (content: string, role: string) => T,
): T[] {
  const list = [...messages]
  const content = str(note.content)
  if (content.trim() === '') {
    return list
  }
  const rawDepth = Number(note.depth)
  const depth = Number.isFinite(rawDepth) && rawDepth >= 1 ? Math.floor(rawDepth) : 1
  const role = str(note.role).trim() === '' ? 'system' : str(note.role).trim()
  const index = list.length === 0 ? 0 : Math.min(Math.max(list.length - depth, 1), list.length)
  list.splice(index, 0, makeFresh(content, role))
  return list
}

/**
 * 角色卡 → 本项目聊天角色的系统提示（「把角色卡添加为聊天角色」用）。
 *
 * 卡级 `systemPrompt` 非空时作为模板覆盖，否则用 DEFAULT_TAVERN_TEMPLATE；
 * 组装后再做一次简单名字替换：`{{char}}` 落定为卡名（此处没有对话上下文，
 * `{{user}}` 保留给宏层按 profile 渲染）。
 */
export function cardToRolePrompt(card: TavernCard, worldText?: string): string {
  const template = str(card.systemPrompt).trim() === '' ? DEFAULT_TAVERN_TEMPLATE : card.systemPrompt
  const assembled = assembleCardPrompt({
    template,
    card,
    worldText,
    userName: '',
  })
  const cardName = str(card.name).trim()
  return collapseBlankLines(replaceAll(assembled, '{{char}}', cardName === '' ? 'the character' : cardName))
}

/**
 * 开场白取文：index 0 = firstMes，n≥1 = 第 n 条附加开场白（越界钳到首/末）。
 * `greetings` 传入空数组时返回空串；非字符串项忽略。
 */
export function buildGreetingText(greetings: readonly string[], index: number): string {
  const list = greetings.filter((item) => typeof item === 'string')
  if (list.length === 0) {
    return ''
  }
  const raw = Number(index)
  const safe = Number.isFinite(raw) ? Math.trunc(raw) : 0
  const clamped = Math.min(Math.max(safe, 0), list.length - 1)
  return list[clamped]
}

/**
 * 模板体检：列出未被本模块识别的 `{{...}}` 标记（宏层标记不算未知）。
 * 供编辑器给出「模板里这个标记不会被填内容」的提示。
 */
export function findUnknownMarkers(template: string): string[] {
  const known = new Set<string>([...TAVERN_TEMPLATE_MARKERS, PERSONA_MARKER])
  const found: string[] = []
  const pattern = /\{\{\s*([^{}]*?)\s*\}\}/g
  let match: RegExpExecArray | null
  for (let guard = 0; guard < 5000; guard += 1) {
    match = pattern.exec(str(template))
    if (match === null) {
      break
    }
    const marker = `{{${match[1]}}}`
    if (!known.has(marker) && !found.includes(marker)) {
      found.push(marker)
    }
  }
  return found
}
