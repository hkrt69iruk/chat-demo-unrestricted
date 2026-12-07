/**
 * 多候选回复（Swipe，2.7.47 移植 SillyTavern 的 swipes / swipe_id 机制）。
 *
 * 数据规格（与 chat/types.AssistantMessage 对齐）：
 * - `swipes?: string[]`：候选正文列表；缺省 = 旧数据，视为单候选（只有当前正文）；
 * - `swipeIndex?: number`：当前选中下标；缺省/越界按 0 处理；
 * - 消息正文（blocks 里的文本）始终是「当前选中候选」，所以历史请求、复制、导出全部零改动复用旧链路。
 *
 * 本模块只做纯数组逻辑，不认识 blocks / chat 类型：写回消息由 chat/store 用 rewriteReplyBlocks 完成。
 * 语义对齐 ST：左/右切换在下标内钳位（不循环）；在最右候选再向右即「请求新候选」，
 * 由调用方触发补一次生成（{@link canSwipeForward} 判定），新候选追加而不是覆盖旧的。
 */

/** 单条消息最多保留几个候选（超出丢弃最早的，防 localStorage 炸库） */
export const MAX_SWIPES = 12

export type SwipeState = { swipes: string[]; swipeIndex: number }

/** 宽松读数组：非数组 / 非字符串项 / 空串逐项剔除 */
const readList = (value: unknown): string[] => {
  if (!Array.isArray(value)) {
    return []
  }
  const out: string[] = []
  for (const item of value) {
    if (typeof item === 'string' && item.trim() !== '') {
      out.push(item)
    }
  }
  return out
}

/** 下标夹到 [0, count-1]；count 非法时归 0 */
const clampIndex = (value: unknown, count: number): number => {
  if (count <= 0) {
    return 0
  }
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 0
  return Math.min(count - 1, Math.max(0, n))
}

/**
 * 规范化任意消息上的 swipe 字段：脏数据（越界下标、非字符串项）收敛成可用状态。
 * `fallback` 是消息当前正文——没有候选列表时用它构成单候选。
 */
export const normalizeSwipes = (
  swipes: unknown,
  swipeIndex: unknown,
  fallback = ''
): SwipeState | null => {
  const list = readList(swipes)
  if (list.length === 0) {
    const text = typeof fallback === 'string' ? fallback.trim() : ''
    if (text === '') {
      return null
    }
    return { swipes: [text], swipeIndex: 0 }
  }
  return { swipes: list, swipeIndex: clampIndex(swipeIndex, list.length) }
}

/** 是否已经处于多候选状态（界面只在为真时显示 ◀N/M▶） */
export const hasSwipes = (swipes: unknown): boolean => readList(swipes).length > 1

/** 取当前选中的候选正文 */
export const currentSwipeText = (state: SwipeState | null): string => {
  if (!state) {
    return ''
  }
  return state.swipes[clampIndex(state.swipeIndex, state.swipes.length)] ?? ''
}

/** 把当前正文登记为候选 1（首次重生成时调用；已有列表时原样返回） */
export const seedSwipes = (state: SwipeState | null, currentText: string): SwipeState | null => {
  if (state && state.swipes.length > 0) {
    return state
  }
  return normalizeSwipes(null, 0, currentText)
}

/** 切换候选：delta 为 ±1（也可跳多格），越界钳位；无候选列表返回 null */
export const shiftSwipe = (state: SwipeState | null, delta: number): SwipeState | null => {
  if (!state || state.swipes.length === 0) {
    return null
  }
  const step = Number.isFinite(delta) ? Math.round(delta) : 0
  const index = Math.min(state.swipes.length - 1, Math.max(0, state.swipeIndex + step))
  if (index === state.swipeIndex) {
    return state
  }
  return { swipes: state.swipes, swipeIndex: index }
}

/** 直接选中某个下标 */
export const pickSwipe = (state: SwipeState | null, index: number): SwipeState | null => {
  if (!state || state.swipes.length === 0) {
    return null
  }
  return { swipes: state.swipes, swipeIndex: clampIndex(index, state.swipes.length) }
}

/** 是否已经在最右候选——此时「向右」应改为请求一次新候选（ST 的 swipe-right-to-generate） */
export const canSwipeForward = (state: SwipeState | null): boolean =>
  state !== null && state.swipes.length > 0 && state.swipeIndex >= state.swipes.length - 1

/**
 * 追加新候选并把它设为当前选中。
 * - 与当前候选文本相同（模型复读）时不增长，只回写正文；
 * - 超过 {@link MAX_SWIPES} 时丢弃最早的候选，保持下标可用。
 */
export const appendSwipe = (
  state: SwipeState | null,
  text: string,
  base = ''
): SwipeState | null => {
  const value = typeof text === 'string' ? text.trim() : ''
  if (value === '') {
    return state
  }
  const list = state ? state.swipes.slice() : readList([base])
  const at = state ? state.swipeIndex : Math.max(0, list.length - 1)
  if (list[at] !== undefined && list[at].trim() === value) {
    return state
  }
  list.push(value)
  while (list.length > MAX_SWIPES) {
    list.shift()
  }
  return { swipes: list, swipeIndex: list.length - 1 }
}

/** 当前候选是否还有下一个（界面用于决定 ▶ 的提示文案与是否触发补生成） */
export const swipeCount = (state: SwipeState | null): number => (state ? state.swipes.length : 0)
