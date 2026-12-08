import { create } from 'zustand'
import { TAVERN_LIMITS } from './types.js'
import type {
  ContextTemplate,
  LoreBook,
  LoreEntry,
  Persona,
  RegexScript,
  TavernCard,
  TavernPreset,
} from './types.js'
import { normalizeTemplate } from './contextTemplate.js'
import { normalizeRegexScript } from './regex.js'
import { STATUS_MAX_CHARS } from './tavernStatus.js'

/**
 * 酒馆模式数据层：角色卡 / 世界书 / 采样预设 / 上下文模板 / 正则脚本 / 用户人设 + 视图开合状态。
 *
 * - 持久化：localStorage `chat-demo:tavern`，整库 JSON（`{ v:1, cards, books, presets, templates, regexScripts, personas, persona, userName }`）。
 *   角色卡 avatar 允许直接存 PNG 导入的 data URL（由上层写入）；本层只在 save 前把
 *   超限（> AVATAR_MAX_CHARS）的 avatar 降级为空串并 console.warn。
 *   setItem 抛错（配额炸掉）时按「清全部 avatar → 只存 meta（name/id）」两级降级重试；
 *   内存态永不回滚，本层只返回 boolean（是否完整持久化成功），toast 由调用方做。
 * - 依赖方向：依赖 ./types.js、./contextTemplate.js、./regex.js（均为纯逻辑，不反向依赖本 store）。
 *   禁止 import src/services/chat/*（防循环）与 settings.ts。
 * - 风格对齐 companion.ts：宽松 normalize 兜底、初始 state 用 function 声明（提升规避 TDZ）。
 */

/** 整库持久化 / 导出用的数据结构 */
export type TavernDb = {
  ready: boolean
  cards: TavernCard[]
  books: LoreBook[]
  presets: TavernPreset[]
  /** 上下文模板（ST Prompt Manager）；空表时组装回落内置默认模板 */
  templates: ContextTemplate[]
  /** 全局正则脚本（对出站提示 / 入站回复做替换） */
  regexScripts: RegexScript[]
  /** 用户人设集合（可存多套并切换） */
  personas: Persona[]
  /** {{persona}} 注入文本（全局默认，会话可覆盖） */
  persona: string
  /** {{user}} 宏的全局用户名 */
  userName: string
}

export type TavernImportResult = { ok: boolean; reason?: string }

/** 整库存储 key */
export const TAVERN_STORAGE_KEY = 'chat-demo:tavern'

/** avatar data URL 的持久化上限（字符数）：超限降级为空串 */
export const AVATAR_MAX_CHARS = 3_000_000

/** 存储格式版本号；导入时容错缺失 */
export const TAVERN_DB_VERSION = 1

const LIMITS = TAVERN_LIMITS

type PlainObject = Record<string, unknown>

/** 主键 id：优先 crypto.randomUUID，环境缺失时退化为时间+随机 */
function id(): string {
  let uuid = ''
  try {
    uuid = typeof crypto !== 'undefined' ? (crypto.randomUUID?.() ?? '') : ''
  } catch {
    uuid = ''
  }
  return uuid || `t${Date.now()}${Math.random()}`
}

/** 宽松字符串：非字符串一律 ''，截断到上限 */
function str(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : ''
}

/** 名称类字段：trim 后截断到上限 */
function trimStr(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

/** 宽松数字：接受数字数字符串，NaN/Infinity 走 fallback，结果夹到 [min,max] */
function num(value: unknown, fallback: number, min: number, max: number): number {
  const n =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : NaN
  if (!Number.isFinite(n)) {
    return fallback
  }
  return Math.min(max, Math.max(min, n))
}

/** 整数版 num */
function intOf(value: unknown, fallback: number, min: number, max: number): number {
  return Math.round(num(value, fallback, min, max))
}

/** 时间戳：非法或 ≤0 时取当前时间 */
function stamp(value: unknown): number {
  const n = intOf(value, 0, 0, Number.MAX_SAFE_INTEGER)
  return n > 0 ? n : Date.now()
}

/**
 * 字符串数组兜底：接受数组或逗号/换行分隔串；逐项 trim+截断，去空去重，截到上限。
 * 用于 tags / keys / secondaryKeys。
 */
function strList(value: unknown, maxCount: number, itemMax: number): string[] {
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,，\n]/) : []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    const s = trimStr(item, itemMax)
    if (!s || seen.has(s)) {
      continue
    }
    seen.add(s)
    out.push(s)
    if (out.length >= maxCount) {
      break
    }
  }
  return out
}

/** 仅持久化/导出时调用：avatar data URL 超限降级为空串并告警（内存态不在此处动） */
function clampAvatarForSave(avatar: string): string {
  if (avatar.length <= AVATAR_MAX_CHARS) {
    return avatar
  }
  // eslint-disable-next-line no-console
  console.warn(`[tavern] avatar data URL 超过 ${AVATAR_MAX_CHARS} 字符，持久化时降级为空串`)
  return ''
}

/** 删除可选的 bookId 键（而不是置 undefined），保证内存态与落盘 JSON 完全一致 */
function withClearedBook(card: TavernCard): TavernCard {
  const next = { ...card }
  delete next.bookId
  return next
}

/**
 * 角色卡入参宽松兜底（对齐 chara spec 字段，见 types.ts 注释）：
 * 非对象返回 null；name 缺失用「未命名角色卡」；spec 非法归 'json'；
 * 长文本截到 FIELD，开场白截到 GREETINGS 条，tags 截到 TAGS×TAG；
 * avatar 原样保留（save 时才裁剪）；greetingIndex 夹到 [0, alternateGreetings.length]。
 */
export function normalizeCardInput(value: unknown): TavernCard | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const item = value as PlainObject
  const name = trimStr(item.name, LIMITS.NAME) || '未命名角色卡'
  const spec = item.spec
  const alternateGreetings = Array.isArray(item.alternateGreetings)
    ? item.alternateGreetings
        .map((greeting) => str(greeting, LIMITS.FIELD).trim())
        .filter((greeting) => greeting !== '')
        .slice(0, LIMITS.GREETINGS)
    : []
  const card: TavernCard = {
    id: trimStr(item.id, LIMITS.NAME) || id(),
    spec: spec === 'v1' || spec === 'v2' || spec === 'v3' ? spec : 'json',
    name,
    description: str(item.description, LIMITS.FIELD),
    personality: str(item.personality, LIMITS.FIELD),
    scenario: str(item.scenario, LIMITS.FIELD),
    firstMes: str(item.firstMes, LIMITS.FIELD),
    alternateGreetings,
    mesExample: str(item.mesExample, LIMITS.FIELD),
    systemPrompt: str(item.systemPrompt, LIMITS.FIELD),
    creatorNotes: str(item.creatorNotes, LIMITS.FIELD),
    tags: strList(item.tags, LIMITS.TAGS, LIMITS.TAG),
    avatar: typeof item.avatar === 'string' ? item.avatar : '',
    createdAt: stamp(item.createdAt),
    updatedAt: stamp(item.updatedAt),
  }
  const gi = item.greetingIndex
  if (typeof gi === 'number' && Number.isFinite(gi)) {
    card.greetingIndex = Math.min(Math.max(0, Math.round(gi)), alternateGreetings.length)
  }
  const bookId = trimStr(item.bookId, LIMITS.NAME)
  if (bookId) {
    card.bookId = bookId
  }
  // 状态条（2.7.47）：只在有值时落字段，保持旧数据「无 status」的字节形状
  const status = str(item.status, LIMITS.FIELD).trim()
  if (status !== '') {
    card.status = status
  }
  return card
}

/** 世界书条目兜底：wholeWord/enabled 默认 true；depth 夹 [0,DEPTH_MAX]；position 非法归 'depth' */
function normalizeLoreEntry(value: unknown): LoreEntry | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const item = value as PlainObject
  const position = item.position
  const entry: LoreEntry = {
    id: trimStr(item.id, LIMITS.NAME) || id(),
    keys: strList(item.keys, LIMITS.KEYS_PER_ENTRY, LIMITS.KEY),
    secondaryKeys: strList(item.secondaryKeys, LIMITS.KEYS_PER_ENTRY, LIMITS.KEY),
    comment: trimStr(item.comment, LIMITS.NAME),
    content: str(item.content, LIMITS.ENTRY_CONTENT),
    constant: item.constant === true,
    selective: item.selective === true,
    caseSensitive: item.caseSensitive === true,
    wholeWord: item.wholeWord !== false,
    useRegex: item.useRegex === true,
    order: intOf(item.order, 0, -1000, 1000),
    depth: intOf(item.depth, 0, 0, LIMITS.DEPTH_MAX),
    position: position === 'defs' || position === 'depth' ? position : 'depth',
    enabled: item.enabled !== false,
  }
  // 触发模拟扩展（2.7.46）：仅落非默认值，旧数据行为不变
  const probability = intOf(item.probability, 100, 0, 100)
  if (probability < 100) {
    entry.probability = probability
  }
  const group = trimStr(item.group, LIMITS.NAME)
  if (group !== '') {
    entry.group = group
    const gw = intOf(item.groupWeight, 100, 0, 100)
    if (gw !== 100) {
      entry.groupWeight = gw
    }
  }
  for (const key of ['sticky', 'cooldown', 'delay'] as const) {
    const value = intOf(item[key], 0, 0, 100)
    if (value > 0) {
      entry[key] = value
    }
  }
  return entry
}

/** 世界书入参宽松兜底：entries 截到 ENTRIES_PER_BOOK（逐条 normalize，坏条目丢弃）；scanDepth 1–10 默认 2 */
export function normalizeBookInput(value: unknown): LoreBook | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const item = value as PlainObject
  const name = trimStr(item.name, LIMITS.BOOK_NAME) || '未命名世界书'
  const entries = Array.isArray(item.entries)
    ? item.entries.slice(0, LIMITS.ENTRIES_PER_BOOK).flatMap((entry) => {
        const normalized = normalizeLoreEntry(entry)
        return normalized ? [normalized] : []
      })
    : []
  return {
    id: trimStr(item.id, LIMITS.NAME) || id(),
    name,
    entries,
    recursive: item.recursive === true,
    scanDepth: intOf(item.scanDepth, 2, 1, 10),
    budgetTokens: intOf(item.budgetTokens, 1024, 0, 200_000),
  }
}

/** 预设入参宽松兜底：temperature 夹 [-1,2]（-1=沿用全局）；topP 夹 [-1,1]；惩罚夹 [-2,2] */
export function normalizePresetInput(value: unknown): TavernPreset | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const item = value as PlainObject
  const name = trimStr(item.name, LIMITS.NAME) || '未命名预设'
  return {
    id: trimStr(item.id, LIMITS.NAME) || id(),
    name,
    temperature: num(item.temperature, -1, -1, 2),
    topP: num(item.topP, -1, -1, 1),
    frequencyPenalty: num(item.frequencyPenalty, 0, -2, 2),
    presencePenalty: num(item.presencePenalty, 0, -2, 2),
  }
}

/** 用户人设兜底：name 空→'未命名人设'；description 裁到 PERSONA；avatar 原样（save 时裁剪） */
function normalizePersonaInput(value: unknown): Persona | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const item = value as PlainObject
  return {
    id: trimStr(item.id, LIMITS.NAME) || id(),
    name: trimStr(item.name, LIMITS.NAME) || '未命名人设',
    description: str(item.description, LIMITS.PERSONA),
    avatar: typeof item.avatar === 'string' ? item.avatar : '',
  }
}

/**
 * 「设置 → 角色」导入成酒馆人设（2.7.47 需求3）：name = 角色昵称，description = 角色 prompt，
 * avatar 沿用角色头像；gender 拼进描述首行（酒馆人设没有独立性别字段）。
 * 纯函数、不落库：prompt 为空（如默认角色 deepseek）返回 null，由调用方提示。
 */
export function personaFromRoleInput(role: unknown): Persona | null {
  if (typeof role !== 'object' || role === null) {
    return null
  }
  const item = role as PlainObject
  const name = trimStr(item.name, LIMITS.NAME)
  const prompt = str(item.prompt, LIMITS.PERSONA).trim()
  if (name === '' || prompt === '') {
    return null
  }
  const gender = trimStr(item.gender, 30)
  const description = gender === '' ? prompt : `性别：${gender}\n${prompt}`
  const sourceId = trimStr(item.id, LIMITS.NAME) || name
  return {
    // rp: = role persona（导入快照），与实时绑定的 `role:<id>` 命名空间分开；
    // 同一角色重复导入覆盖同一条，不会堆重复人设。
    id: `rp:${sourceId}`,
    name,
    description: str(description, LIMITS.PERSONA),
    avatar: typeof item.avatar === 'string' ? item.avatar : '',
  }
}

/**
 * 开场白候选表（2.7.49 需求1）：索引 0 = 主开场白 firstMes，n≥1 = alternateGreetings[n-1]，
 * 与 chara spec 的 greeting_index 口径一致。脏卡（缺字段）回落到只有一条空文本。
 */
export function greetingChoices(
  card: Pick<TavernCard, 'firstMes' | 'alternateGreetings'> | null | undefined
): string[] {
  const first = typeof card?.firstMes === 'string' ? card.firstMes : ''
  const alts = Array.isArray(card?.alternateGreetings) ? card.alternateGreetings : []
  return [first, ...alts.map((item) => (typeof item === 'string' ? item : ''))]
}

/**
 * 会话开场白下标钳制（2.7.49 需求1）：非法/缺省回落到卡默认 greetingIndex ?? 0，
 * 再夹到 [0, 备选数]——与 startTavernChatSeed 的取文口径一致，UI 预选与服务端兜底同一把尺。
 */
export function clampGreetingIndex(
  card: Pick<TavernCard, 'firstMes' | 'alternateGreetings' | 'greetingIndex'> | null | undefined,
  requested?: unknown
): number {
  const max = Array.isArray(card?.alternateGreetings) ? card.alternateGreetings.length : 0
  const numeric =
    typeof requested === 'number' && Number.isFinite(requested)
      ? requested
      : typeof requested === 'string' && requested.trim() !== ''
        ? Number(requested)
        : NaN
  const wanted = Number.isFinite(numeric)
    ? Math.round(numeric as number)
    : (card?.greetingIndex ?? 0)
  return Math.min(Math.max(wanted, 0), max)
}

/**
 * 群聊介绍钳制（2.7.49 需求2）：非字符串归空串；trim 后裁到 GROUP_INTRO（2000）字符。
 * 写入会话元数据与组装注入共用同一口径，避免超长文本把 system 撑爆。
 */
export function clampGroupIntro(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, LIMITS.GROUP_INTRO) : ''
}

/** 数组逐项 normalize + 按 id 去重（后者覆盖前者）；非数组回退空表 */
function listNormalized<T extends { id: string }>(
  value: unknown,
  normalize: (item: unknown) => T | null
): T[] {
  if (!Array.isArray(value)) {
    return []
  }
  const map = new Map<string, T>()
  for (const item of value) {
    const normalized = normalize(item)
    if (normalized) {
      map.set(normalized.id, normalized)
    }
  }
  return [...map.values()]
}

/**
 * 整库兜底：v 字段容错缺失/非法（统一按当前版本读取）；
 * 各表 normalize+去重+上限裁剪；卡引用了不存在的 bookId 时清掉引用。
 */
function normalizeDb(value: unknown): Omit<TavernDb, 'ready'> {
  const db =
    value && typeof value === 'object' && !Array.isArray(value) ? (value as PlainObject) : {}
  const books = listNormalized(db.books, normalizeBookInput).slice(0, LIMITS.BOOKS)
  const bookIds = new Set(books.map((book) => book.id))
  const cards = listNormalized(db.cards, normalizeCardInput)
    .slice(0, LIMITS.CARDS)
    .map((card) => (card.bookId && !bookIds.has(card.bookId) ? withClearedBook(card) : card))
  const presets = listNormalized(db.presets, normalizePresetInput).slice(0, LIMITS.PRESETS)
  const templates = listNormalized(db.templates, normalizeTemplate).slice(0, LIMITS.TEMPLATES)
  const regexScripts = listNormalized(db.regexScripts, normalizeRegexScript).slice(
    0,
    LIMITS.REGEX_SCRIPTS
  )
  const personas = listNormalized(db.personas, normalizePersonaInput)
    .slice(0, LIMITS.PERSONAS)
    .map((persona) => ({ ...persona, avatar: clampAvatarForSave(persona.avatar) }))
  return {
    cards,
    books,
    presets,
    templates,
    regexScripts,
    personas,
    persona: str(db.persona, LIMITS.PERSONA),
    userName: trimStr(db.userName, LIMITS.USER_NAME),
  }
}

type DbData = Omit<TavernDb, 'ready'>

/** 落盘/导出载荷：full=裁剪超长 avatar；dropAvatars=全清；metaOnly=只存 name/id */
function buildDbPayload(data: DbData, options: { dropAvatars?: boolean; metaOnly?: boolean } = {}) {
  if (options.metaOnly) {
    return {
      v: TAVERN_DB_VERSION,
      metaOnly: true,
      cards: data.cards.map((card) => ({ id: card.id, name: card.name })),
      books: data.books.map((book) => ({ id: book.id, name: book.name, entries: [] })),
      presets: data.presets.map((preset) => ({ id: preset.id, name: preset.name })),
      templates: data.templates,
      regexScripts: data.regexScripts,
      personas: data.personas.map((persona) => ({ id: persona.id, name: persona.name })),
      persona: '',
      userName: data.userName,
    }
  }
  const dropAvatars = options.dropAvatars === true
  return {
    v: TAVERN_DB_VERSION,
    cards: data.cards.map((card) => ({
      ...card,
      avatar: dropAvatars ? '' : clampAvatarForSave(card.avatar),
    })),
    books: data.books,
    presets: data.presets,
    templates: data.templates,
    regexScripts: data.regexScripts,
    personas: data.personas.map((persona) => ({
      ...persona,
      avatar: dropAvatars ? '' : clampAvatarForSave(persona.avatar),
    })),
    persona: data.persona,
    userName: data.userName,
  }
}

/**
 * 全量落盘。返回是否「完整」持久化成功：
 * 走任何一级降级（清 avatar / 只存 meta）都返回 false，调用方据此 toast；
 * 内存态永不回滚，只影响磁盘上的内容。
 */
function persist(): boolean {
  const { cards, books, presets, templates, regexScripts, personas, persona, userName } =
    useTavern.getState()
  const data: DbData = {
    cards,
    books,
    presets,
    templates,
    regexScripts,
    personas,
    persona,
    userName,
  }
  try {
    localStorage.setItem(TAVERN_STORAGE_KEY, JSON.stringify(buildDbPayload(data)))
    return true
  } catch {
    // 配额炸掉 / 隐私模式：进入降级链
  }
  try {
    localStorage.setItem(
      TAVERN_STORAGE_KEY,
      JSON.stringify(buildDbPayload(data, { dropAvatars: true }))
    )
  } catch {
    try {
      localStorage.setItem(
        TAVERN_STORAGE_KEY,
        JSON.stringify(buildDbPayload(data, { metaOnly: true }))
      )
    } catch {
      return false
    }
  }
  return false
}

export type TavernState = TavernDb & {
  /** 从 localStorage 读回整库；坏 JSON / 非对象整段丢弃回默认；幂等，可重复调用 */
  hydrate: () => void
  /** 整卡替换语义（缺省字段按空兜底）；超限或 normalize 失败返回 false，不触内存 */
  upsertCard: (card: Partial<TavernCard>) => boolean
  /** 连带删除 bookId 恰属于它的书（其他卡还在引用则保留） */
  deleteCard: (cardId: string) => boolean
  upsertBook: (book: Partial<LoreBook>) => boolean
  /** 删书并清掉所有 card 上的 bookId 引用 */
  deleteBook: (bookId: string) => boolean
  upsertPreset: (preset: Partial<TavernPreset>) => boolean
  deletePreset: (presetId: string) => boolean
  upsertTemplate: (template: Partial<ContextTemplate>) => boolean
  deleteTemplate: (templateId: string) => boolean
  upsertRegexScript: (script: Partial<RegexScript>) => boolean
  deleteRegexScript: (scriptId: string) => boolean
  upsertPersona: (persona: Partial<Persona>) => boolean
  deletePersona: (personaId: string) => boolean
  /**
   * 从「设置 → 角色」导入一条酒馆人设（2.7.47）：name=角色名、description=prompt（带性别首行）。
   * 角色无 prompt（默认角色）或人设库已满返回 null。
   */
  importRolePersona: (role: unknown) => Persona | null
  /**
   * 写回卡状态条（回复里的 status 块抽取结果）；传空串清空。
   * 不 bump updatedAt：状态是运行时数据，不是用户编辑，不该改变卡片排序。
   */
  setCardStatus: (cardId: string, status: string) => boolean
  setPersona: (text: string) => boolean
  setUserName: (name: string) => boolean
  getCard: (cardId: string) => TavernCard | undefined
  getBook: (bookId: string) => LoreBook | undefined
  getPreset: (presetId: string) => TavernPreset | undefined
  getTemplate: (templateId: string) => ContextTemplate | undefined
  getPersona: (personaId: string) => Persona | undefined
  exportTavern: () => string
  /** 整库导入：normalize+上限裁剪后覆盖当前库；v 字段容错缺失 */
  importTavern: (json: string) => TavernImportResult
}

/** 初始 state 用 function 声明（提升语义，供下方 create 与测试重置引用） */
function initialTavernState(): TavernDb {
  return {
    ready: false,
    cards: [],
    books: [],
    presets: [],
    templates: [],
    regexScripts: [],
    personas: [],
    persona: '',
    userName: '',
  }
}

export const useTavern = create<TavernState>((set, get) => ({
  ...initialTavernState(),

  hydrate: () => {
    let stored: unknown = null
    try {
      const raw = localStorage.getItem(TAVERN_STORAGE_KEY)
      stored = raw ? JSON.parse(raw) : null
    } catch {
      stored = null // 坏 JSON / 存储不可用：整段丢弃回默认
    }
    if (stored && typeof stored !== 'object') {
      stored = null
    }
    set({ ...normalizeDb(stored), ready: true })
  },

  upsertCard: (card) => {
    const normalized = normalizeCardInput(card)
    if (!normalized) {
      return false
    }
    const cards = get().cards
    const index = cards.findIndex((item) => item.id === normalized.id)
    if (index < 0 && cards.length >= LIMITS.CARDS) {
      return false
    }
    const now = Date.now()
    let next: TavernCard[]
    if (index >= 0) {
      next = cards.slice()
      next[index] = { ...normalized, createdAt: cards[index].createdAt, updatedAt: now }
    } else {
      next = [...cards, { ...normalized, updatedAt: now }]
    }
    set({ cards: next })
    return persist()
  },

  deleteCard: (cardId) => {
    const state = get()
    const target = state.cards.find((card) => card.id === cardId)
    if (!target) {
      return false
    }
    const cards = state.cards.filter((card) => card.id !== cardId)
    let books = state.books
    if (target.bookId) {
      const shared = cards.some((card) => card.bookId === target.bookId)
      if (!shared) {
        books = books.filter((book) => book.id !== target.bookId)
      }
    }
    set({ cards, books })
    return persist()
  },

  upsertBook: (book) => {
    const normalized = normalizeBookInput(book)
    if (!normalized) {
      return false
    }
    const books = get().books
    const index = books.findIndex((item) => item.id === normalized.id)
    if (index < 0 && books.length >= LIMITS.BOOKS) {
      return false
    }
    let next: LoreBook[]
    if (index >= 0) {
      next = books.slice()
      next[index] = normalized
    } else {
      next = [...books, normalized]
    }
    set({ books: next })
    return persist()
  },

  deleteBook: (bookId) => {
    const state = get()
    if (!state.books.some((book) => book.id === bookId)) {
      return false
    }
    const books = state.books.filter((book) => book.id !== bookId)
    const cards = state.cards.map((card) => (card.bookId === bookId ? withClearedBook(card) : card))
    set({ books, cards })
    return persist()
  },

  upsertPreset: (preset) => {
    const normalized = normalizePresetInput(preset)
    if (!normalized) {
      return false
    }
    const presets = get().presets
    const index = presets.findIndex((item) => item.id === normalized.id)
    if (index < 0 && presets.length >= LIMITS.PRESETS) {
      return false
    }
    let next: TavernPreset[]
    if (index >= 0) {
      next = presets.slice()
      next[index] = normalized
    } else {
      next = [...presets, normalized]
    }
    set({ presets: next })
    return persist()
  },

  deletePreset: (presetId) => {
    const state = get()
    if (!state.presets.some((preset) => preset.id === presetId)) {
      return false
    }
    set({ presets: state.presets.filter((preset) => preset.id !== presetId) })
    return persist()
  },

  upsertTemplate: (template) => {
    const normalized = normalizeTemplate(template)
    if (!normalized) {
      return false
    }
    const templates = get().templates
    const index = templates.findIndex((item) => item.id === normalized.id)
    if (index < 0 && templates.length >= LIMITS.TEMPLATES) {
      return false
    }
    let next: ContextTemplate[]
    if (index >= 0) {
      next = templates.slice()
      next[index] = normalized
    } else {
      next = [...templates, normalized]
    }
    set({ templates: next })
    return persist()
  },

  deleteTemplate: (templateId) => {
    const state = get()
    if (!state.templates.some((template) => template.id === templateId)) {
      return false
    }
    set({ templates: state.templates.filter((template) => template.id !== templateId) })
    return persist()
  },

  upsertRegexScript: (script) => {
    const normalized = normalizeRegexScript(script)
    if (!normalized) {
      return false
    }
    const scripts = get().regexScripts
    const index = scripts.findIndex((item) => item.id === normalized.id)
    if (index < 0 && scripts.length >= LIMITS.REGEX_SCRIPTS) {
      return false
    }
    let next: RegexScript[]
    if (index >= 0) {
      next = scripts.slice()
      next[index] = normalized
    } else {
      next = [...scripts, normalized]
    }
    set({ regexScripts: next })
    return persist()
  },

  deleteRegexScript: (scriptId) => {
    const state = get()
    if (!state.regexScripts.some((script) => script.id === scriptId)) {
      return false
    }
    set({ regexScripts: state.regexScripts.filter((script) => script.id !== scriptId) })
    return persist()
  },

  upsertPersona: (persona) => {
    const normalized = normalizePersonaInput(persona)
    if (!normalized) {
      return false
    }
    const personas = get().personas
    const index = personas.findIndex((item) => item.id === normalized.id)
    if (index < 0 && personas.length >= LIMITS.PERSONAS) {
      return false
    }
    let next: Persona[]
    if (index >= 0) {
      next = personas.slice()
      next[index] = { ...normalized, avatar: clampAvatarForSave(normalized.avatar) }
    } else {
      next = [...personas, { ...normalized, avatar: clampAvatarForSave(normalized.avatar) }]
    }
    set({ personas: next })
    return persist()
  },

  deletePersona: (personaId) => {
    const state = get()
    if (!state.personas.some((persona) => persona.id === personaId)) {
      return false
    }
    set({ personas: state.personas.filter((persona) => persona.id !== personaId) })
    return persist()
  },

  setPersona: (text) => {
    set({ persona: str(text, LIMITS.PERSONA) })
    return persist()
  },

  importRolePersona: (role) => {
    const persona = personaFromRoleInput(role)
    if (!persona) {
      return null
    }
    return get().upsertPersona(persona) ? persona : null
  },

  setCardStatus: (cardId, status) => {
    const cards = get().cards
    const index = cards.findIndex((card) => card.id === cardId)
    if (index < 0) {
      return false
    }
    const value = str(status, STATUS_MAX_CHARS).trim()
    const current = cards[index]
    if ((current.status ?? '') === value) {
      return true
    }
    const next = cards.slice()
    next[index] = { ...current, status: value }
    set({ cards: next })
    return persist()
  },

  setUserName: (name) => {
    set({ userName: trimStr(name, LIMITS.USER_NAME) })
    return persist()
  },

  getCard: (cardId) => get().cards.find((card) => card.id === cardId),

  getBook: (bookId) => get().books.find((book) => book.id === bookId),

  getPreset: (presetId) => get().presets.find((preset) => preset.id === presetId),

  getTemplate: (templateId) => get().templates.find((template) => template.id === templateId),

  getPersona: (personaId) => get().personas.find((persona) => persona.id === personaId),

  exportTavern: () => {
    const { cards, books, presets, templates, regexScripts, personas, persona, userName } = get()
    return JSON.stringify(
      buildDbPayload({
        cards,
        books,
        presets,
        templates,
        regexScripts,
        personas,
        persona,
        userName,
      })
    )
  },

  importTavern: (json) => {
    let parsed: unknown = json
    if (typeof json === 'string') {
      try {
        parsed = JSON.parse(json)
      } catch {
        return { ok: false, reason: 'JSON 解析失败' }
      }
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, reason: '数据格式不正确：应为 { cards, books, presets } 导出对象' }
    }
    const data = normalizeDb(parsed)
    if (
      !data.cards.length &&
      !data.books.length &&
      !data.presets.length &&
      !data.templates.length &&
      !data.regexScripts.length &&
      !data.personas.length
    ) {
      return { ok: false, reason: '没有可导入的角色卡、世界书或预设' }
    }
    set(data)
    persist()
    return { ok: true }
  },
}))

export type TavernViewTab =
  | 'cards'
  | 'books'
  | 'presets'
  | 'novel'
  | 'templates'
  | 'regex'
  | 'personas'
  | 'settings'

export type TavernViewState = {
  open: boolean
  tab: TavernViewTab
  openTavern: (tab?: TavernViewTab) => void
  closeTavern: () => void
  setTab: (tab: TavernViewTab) => void
}

/** 酒馆视图开合状态：纯内存、不持久化，模式同 docs 的视图 store */
export const useTavernView = create<TavernViewState>((set) => ({
  open: false,
  tab: 'cards',
  openTavern: (tab) => set(tab ? { open: true, tab } : { open: true }),
  closeTavern: () => set({ open: false }),
  setTab: (tab) => set({ tab }),
}))
