/**
 * 小说转卡 · 纯逻辑管线（分块计划 / 抽取请求与解析 / 实体合并 / 卡组装 / 世界书整理批次）。
 *
 * Adapted from rolecard-editor (MIT, Copyright (c) 2026 axxdllw)
 * https://github.com/axxdllw/rolecard-editor
 *
 * 只负责「构建请求 + 解析响应」的纯函数：不发网络请求、不碰 DOM、不依赖 UI 层。
 * 实际的 AI 调用由 UI 层用本项目 provider 完成；本模块把每步映射成
 * `{ system, user, json }` 请求描述与宽松的响应解析器（解析器坏输入不抛异常）。
 * 输出全部对齐本项目 TavernCard / LoreEntry 的「输入形态」，长度按 TAVERN_LIMITS 裁剪。
 */
import { TAVERN_LIMITS } from './types.js'
import type { LoreEntry, TavernCard } from './types.js'

// ============================================================================
// 章节最小形态（novelParse.ts 由另一并行任务提供；此处自定义以避免跨模块耦合）
// ============================================================================

/** 一章正文：只需标题、正文、字数；与 core/tavern/novelParse.ts 的 NovelChapter 结构兼容 */
export type ChapterLike = {
  title: string
  text: string
  words: number
}

// ============================================================================
// 公共类型
// ============================================================================

export type EntityKind = 'character' | 'place' | 'organization' | 'term'

export const ENTITY_KIND_LABELS: Record<EntityKind, string> = {
  character: '人物',
  place: '地点',
  organization: '组织',
  term: '名词',
}

const KINDS: EntityKind[] = ['character', 'place', 'organization', 'term']

/** 抽取到的单个实体（同一结构承载人物/地点/组织/名词，用 kind 区分） */
export type ExtractedEntity = {
  name: string
  kind: EntityKind
  aliases: string[]
  gender: string
  description: string
  traits: string[]
  relations: Array<{ name: string; relation: string }>
  notes: string[]
  /** 1～5，这一块里的重要程度（仅人物有意义，其余为 0） */
  importance: number
}

/** 一块正文的抽取结果 */
export type ChunkExtraction = {
  summary: string
  /** 本块出现的各类实体（含 kind） */
  characters: ExtractedEntity[]
  /** 世界观、时代背景、规则（每条一句） */
  world: string[]
  /** 解析失败原因；成功时缺省，坏输入时携带且不抛出 */
  error?: string
}

/** 一块已完成的抽取结果，合并时用 */
export type ChunkResult = {
  chunkId: string
  /** 书中先后（越小越靠前），用来排序与定「时间点」 */
  order: number
  label: string
  extraction: ChunkExtraction
}

/** 某个对象在某一块里的资料 */
export type EntityMention = {
  chunkId: string
  order: number
  label: string
  item: ExtractedEntity
}

/** 合并后的对象（同一实体在各块资料合在一起） */
export type MergedEntity = {
  /** 代表名字的键（kind:规范化名字） */
  id: string
  kind: EntityKind
  /** 显示名：用户改过名就用改的名，否则用出现最多的名字 */
  name: string
  /** 组里所有名字的键 */
  keys: string[]
  /** 其他称呼（不含 name），按出现次数排序 */
  aliases: string[]
  /** 按书中顺序 */
  mentions: EntityMention[]
  /** 出场块数（去重后的 chunkId 数量） */
  appearances: number
  /** 各块里重要程度的最大值（仅人物，其余为 0） */
  importance: number
  /** 排序权重 */
  weight: number
  /** 性别（各块出现最多的非空值） */
  gender: string
  /** 合并后的描述（取最长的一条） */
  description: string
  /** 合并后的特征（去重并集） */
  traits: string[]
  /** 合并后的关系（按对象名去重） */
  relations: Array<{ name: string; relation: string }>
  /** 合并后的补充资料（去重并集） */
  notes: string[]
}

/** 用户在「整理」步骤里的修改，全部记在名字键上 */
export type ReviewOverrides = {
  /** 手动合并：[a, b] 表示 a 和 b 是同一个对象 */
  merges: Array<[string, string]>
  /** 手动拆开：这些名字键不再通过别名自动合并 */
  splits: string[]
  /** 改名：名字键 → 显示名 */
  renames: Record<string, string>
  /** 删除（不显示、不进世界书） */
  hidden: string[]
  /** 勾选进世界书的名字键；null 表示用推荐勾选 */
  selected: string[] | null
}

export const EMPTY_OVERRIDES: ReviewOverrides = {
  merges: [],
  splits: [],
  renames: {},
  hidden: [],
  selected: null,
}

/** 请求描述：本项目 provider 消费形态 */
export type BuildRequest = {
  system: string
  user: string
  json: true
}

/** 世界书整理批次的输入项 */
export type ConsolidateItem = {
  id: string
  kind: EntityKind | 'world'
  name: string
  aliases: string[]
  notes: string
}

/** 整理后的条目（标题 + 关键词 + 正文） */
export type ConsolidatedEntry = {
  title: string
  keys: string[]
  content: string
}

/** 卡草稿：模型一次生成的卡字段 + 内联世界书条目 + 前情提要 */
export type NovelCardDraft = {
  name: string
  description: string
  personality: string
  scenario: string
  /** 主开场白 */
  greeting: string
  /** 备选开场白 */
  alternateGreetings: string[]
  mesExample: string
  creatorNotes: string
  tags: string[]
  /** 截至时间点的前情提要（进世界书常驻条目） */
  story_so_far: string
  /** 模型顺带产出的世界书条目 */
  worldEntries: ConsolidatedEntry[]
  /** 解析失败原因；坏输入时携带且不抛出 */
  error?: string
}

/** TavernCard 输入形态（不含 id / 时间戳 / 头像 / spec 等存储字段） */
export type CardInput = Pick<
  TavernCard,
  | 'name'
  | 'description'
  | 'personality'
  | 'scenario'
  | 'firstMes'
  | 'alternateGreetings'
  | 'mesExample'
  | 'systemPrompt'
  | 'creatorNotes'
  | 'tags'
>

/** LoreEntry 输入形态（不含 id；存储层补全触发字段默认值） */
export type LoreEntryInput = Pick<LoreEntry, 'keys' | 'comment' | 'content' | 'constant'>

// ============================================================================
// 长度裁剪工具（统一走 TAVERN_LIMITS）
// ============================================================================

function clampText(value: string, limit: number): string {
  return value.length > limit ? value.slice(0, limit) : value
}

function trimToLimit(value: string, limit: number): string {
  return clampText(value.trim(), limit)
}

function clampKeys(keys: readonly string[], limit: number): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of keys) {
    const key = trimToLimit(raw, TAVERN_LIMITS.KEY)
    if (!key || seen.has(key)) {
      continue
    }
    seen.add(key)
    out.push(key)
    if (out.length >= limit) {
      break
    }
  }
  return out
}

function clampTags(tags: readonly string[]): string[] {
  return clampKeys(tags, TAVERN_LIMITS.TAGS)
}

// ============================================================================
// 一、分块计划（port core/novel/chunk.ts）
// ============================================================================

/** 块大小下限，防止误设得太小导致请求数爆炸 */
export const MIN_CHUNK_CHARS = 2000
/** 中文大约每字 0.75 个 token（源项目实测口径） */
export const TOKENS_PER_CHAR = 0.75

/** 切块允许超出的比例：剩下不多就并进当前块 */
const OVERSHOOT = 0.2
/** 当前块已填到这个比例时，下一章放不下就另起一块，不把章节切开 */
const CLOSE_RATIO = 0.5
/** 句子边界对齐时最多往回找这么多字 */
const SNAP_RANGE = 2000
/** 每次抽取请求的提示词与已知名单开销（估算用） */
const EXTRACT_OVERHEAD_TOKENS = 1500

const DEFAULT_TARGET_TOKENS = 12000
/** 描述「足长」阈值：合并后描述超过此字数即推荐进世界书 */
export const MIN_RECOMMEND_DESC_CHARS = 40

/** 一个分块：从某章某处到某章某处的连续正文 */
export type ChunkPlan = {
  /** 给人看的位置，如「第 3～5 章」「第 12 章（2）」 */
  label: string
  chapterStart: number
  chapterEnd: number
  /** 起始章正文里的起点（字符下标） */
  startOffset: number
  /** 结束章正文里的终点（不含） */
  endOffset: number
  /** 正文字数（不含拼进去的章节标题） */
  chars: number
  /** 估算输入 token（chars × TOKENS_PER_CHAR，不含提示词开销） */
  estTokens: number
}

export interface ChunkOptions {
  /** 目标每块 token 数（换算成 chars）；缺省 DEFAULT_TARGET_TOKENS */
  targetTokens?: number
  /** 单块硬上限 token 数：超此值的块强制再切；缺省不额外限制 */
  maxTokens?: number
}

type RawSpan = {
  chapterStart: number
  startOffset: number
  chapterEnd: number
  endOffset: number
  chars: number
}

function spanChars(chapters: ChapterLike[], span: RawSpan): number {
  let total = 0
  for (let ch = span.chapterStart; ch <= span.chapterEnd; ch++) {
    const text = chapters[ch]?.text
    if (!text) {
      continue
    }
    const from = ch === span.chapterStart ? span.startOffset : 0
    const to = ch === span.chapterEnd ? span.endOffset : text.length
    if (to > from) {
      total += to - from
    }
  }
  return total
}

/** 把一段连续章节（带窗口）切块 */
function packWindow(
  chapters: ChapterLike[],
  chStart: number,
  chEnd: number,
  from: number,
  to: number,
  chunkChars: number
): RawSpan[] {
  const spans: RawSpan[] = []
  let cur: RawSpan | null = null
  const close = (): void => {
    if (cur && cur.chars > 0) {
      spans.push(cur)
    }
    cur = null
  }
  for (let ch = chStart; ch <= chEnd; ch++) {
    const len = chapters[ch]?.text.length ?? 0
    const lo = ch === chStart ? from : 0
    const hi = ch === chEnd ? to : len
    let pos = lo
    while (pos < hi) {
      const filled = cur ? cur.chars : 0
      const cap = chunkChars - filled
      const rest = hi - pos
      if (rest <= cap + chunkChars * OVERSHOOT) {
        if (!cur) {
          cur = { chapterStart: ch, startOffset: pos, chapterEnd: ch, endOffset: hi, chars: 0 }
        }
        cur.chapterEnd = ch
        cur.endOffset = hi
        cur.chars += rest
        pos = hi
        if (cur.chars >= chunkChars * (1 - OVERSHOOT / 2)) {
          close()
        }
      } else if (cur && filled >= chunkChars * CLOSE_RATIO) {
        close()
      } else {
        if (!cur) {
          cur = { chapterStart: ch, startOffset: pos, chapterEnd: ch, endOffset: pos, chars: 0 }
        }
        cur.chapterEnd = ch
        cur.endOffset = pos + cap
        cur.chars += cap
        pos += cap
        close()
      }
    }
  }
  close()
  return spans
}

/** 连续的下标分成一段一段 */
function toRuns(indices: number[]): number[][] {
  const runs: number[][] = []
  for (const i of indices) {
    const last = runs[runs.length - 1]
    if (last && last[last.length - 1] === i - 1) {
      last.push(i)
    } else {
      runs.push([i])
    }
  }
  return runs
}

const SENTENCE_END = /[。！？!?…\n]/

/**
 * 切点往回对齐到句子边界（句末标点或换行之后）；SNAP_RANGE 内找不到就原样切。
 * 相邻两块用同一规则回退，落点确定；纯函数，无 rng 依赖。
 */
export function snapOffset(text: string, offset: number): number {
  if (offset <= 0) {
    return 0
  }
  if (offset >= text.length) {
    return text.length
  }
  const floor = Math.max(0, offset - SNAP_RANGE)
  for (let i = offset - 1; i >= floor; i--) {
    if (SENTENCE_END.test(text[i] ?? '')) {
      return i + 1
    }
  }
  return offset
}

/** 对齐一个块的边界并回填 chars（同一块的起止用同一章文本做 snap，保证首尾相接的确定性） */
function snapSpan(chapters: ChapterLike[], span: RawSpan): RawSpan {
  const startText = chapters[span.chapterStart]?.text ?? ''
  const endText = chapters[span.chapterEnd]?.text ?? ''
  const startOffset = snapOffset(startText, span.startOffset)
  const endOffset = snapOffset(endText, span.endOffset)
  const snapped: RawSpan = {
    chapterStart: span.chapterStart,
    startOffset,
    chapterEnd: span.chapterEnd,
    endOffset,
    chars: span.chars,
  }
  if (snapped.chapterStart === snapped.chapterEnd && snapped.endOffset <= snapped.startOffset) {
    // snap 过度回退导致空块时退回原始边界
    snapped.startOffset = span.startOffset
    snapped.endOffset = span.endOffset
  }
  snapped.chars = spanChars(chapters, snapped)
  return snapped
}

/** 把超长块再切成 <= maxChars 的几段（句子边界） */
function splitToMax(chapters: ChapterLike[], span: RawSpan, maxChars: number): RawSpan[] {
  if (span.chars <= maxChars) {
    return [span]
  }
  const pieces = packWindow(
    chapters,
    span.chapterStart,
    span.chapterEnd,
    span.startOffset,
    span.endOffset,
    maxChars
  )
  const snapped = pieces.map((p) => snapSpan(chapters, p)).filter((p) => p.chars > 0)
  return snapped.length > 0 ? snapped : [span]
}

const NUMBERED_HEADING = /^(第[0-9０-９零〇一二两三四五六七八九十百千万]+[章回节集话幕卷部篇])/

/** 标题简短写法：「第三章 牺牲与阴谋」取「第三章」；无编号取前 10 字 */
function shortTitle(raw: string): string {
  const t = raw.trim()
  const m = t.match(NUMBERED_HEADING)
  if (m && m[1]) {
    return m[1]
  }
  const head = t.split(/[\s:：·—-]/)[0] ?? ''
  if (head && [...head].length <= 10) {
    return head
  }
  return [...t].length > 10 ? `${[...t].slice(0, 10).join('')}…` : t
}

export interface ChapterTitle {
  title: string
  volume?: string
}

/** 一章简称：有卷名时带上卷；无标题按序号 */
function chapterName(chapters: ChapterLike[], ch: number, titles?: ChapterTitle[]): string {
  const provided = titles?.[ch]?.title?.trim()
  const raw = provided || chapters[ch]?.title?.trim() || ''
  if (!raw) {
    return `第 ${ch + 1} 章`
  }
  const volume = titles?.[ch]?.volume?.trim() || ''
  const name = shortTitle(raw)
  return volume ? `${shortTitle(volume)}·${name}` : name
}

/** 给块命名，产出 ChunkPlan */
function labelSpans(
  chapters: ChapterLike[],
  spans: RawSpan[],
  titles?: ChapterTitle[]
): ChunkPlan[] {
  const piecesByChapter = new Map<number, RawSpan[]>()
  for (const s of spans) {
    const len = chapters[s.chapterStart]?.text.length ?? 0
    if (s.chapterStart === s.chapterEnd && (s.startOffset > 0 || s.endOffset < len)) {
      const list = piecesByChapter.get(s.chapterStart) ?? []
      list.push(s)
      piecesByChapter.set(s.chapterStart, list)
    }
  }
  return spans.map((s) => {
    let label: string
    if (s.chapterStart !== s.chapterEnd) {
      const start = chapterName(chapters, s.chapterStart, titles)
      const end = chapterName(chapters, s.chapterEnd, titles)
      label = `${start}～${end}`
    } else {
      const base = chapterName(chapters, s.chapterStart, titles)
      const pieces = piecesByChapter.get(s.chapterStart)
      if (pieces && pieces.length > 1) {
        const sorted = [...pieces].sort((a, b) => a.startOffset - b.startOffset)
        const idx = sorted.findIndex((p) => p === s)
        label = idx >= 0 ? `${base}（${idx + 1}）` : base
      } else {
        label = base
      }
    }
    return {
      label,
      chapterStart: s.chapterStart,
      chapterEnd: s.chapterEnd,
      startOffset: s.startOffset,
      endOffset: s.endOffset,
      chars: s.chars,
      estTokens: Math.round(s.chars * TOKENS_PER_CHAR),
    }
  })
}

/**
 * 规划分块：把用户选中的章节切成大小相近的块，块尽量在章节边界切开，
 * 单章太长时在句子边界切开。targetTokens 决定目标块大小，maxTokens 是硬上限。
 */
export function planChunks(
  chapters: ChapterLike[],
  selected: Iterable<number>,
  opts: ChunkOptions = {},
  titles?: ChapterTitle[]
): ChunkPlan[] {
  const targetTokens =
    opts.targetTokens && opts.targetTokens > 0 ? opts.targetTokens : DEFAULT_TARGET_TOKENS
  const chunkChars = Math.max(MIN_CHUNK_CHARS, Math.round(targetTokens / TOKENS_PER_CHAR))
  const hardMax =
    opts.maxTokens && opts.maxTokens > 0
      ? Math.max(MIN_CHUNK_CHARS, Math.round(opts.maxTokens / TOKENS_PER_CHAR))
      : Infinity

  const picked = [...new Set(selected)]
    .filter(
      (i) =>
        Number.isInteger(i) && i >= 0 && i < chapters.length && (chapters[i]?.text.length ?? 0) > 0
    )
    .sort((a, b) => a - b)

  const spans: RawSpan[] = []
  for (const run of toRuns(picked)) {
    const chStart = run[0] ?? 0
    const chEnd = run[run.length - 1] ?? chStart
    for (const span of packWindow(
      chapters,
      chStart,
      chEnd,
      0,
      chapters[chEnd]?.text.length ?? 0,
      chunkChars
    )) {
      spans.push(snapSpan(chapters, span))
    }
  }
  const capped: RawSpan[] = []
  for (const span of spans) {
    for (const piece of splitToMax(chapters, span, hardMax)) {
      capped.push(piece)
    }
  }
  return labelSpans(chapters, capped, titles)
}

/** 取出一块的正文：每章前面加【章节标题】，从章节中间开始标注「接上文」 */
export function chunkText(chapters: ChapterLike[], plan: ChunkPlan): string {
  const parts: string[] = []
  for (let ch = plan.chapterStart; ch <= plan.chapterEnd; ch++) {
    const chapter = chapters[ch]
    if (!chapter) {
      continue
    }
    const text = chapter.text
    const start = ch === plan.chapterStart ? snapOffset(text, plan.startOffset) : 0
    const end = ch === plan.chapterEnd ? snapOffset(text, plan.endOffset) : text.length
    if (end <= start) {
      continue
    }
    parts.push(
      `【${chapter.title || `第 ${ch + 1} 章`}${start > 0 ? '（接上文）' : ''}】\n${text.slice(start, end).trim()}`
    )
  }
  return parts.join('\n\n')
}

/** 块在书中的先后，用来排序和定「时间点」 */
export function chunkOrder(plan: Pick<ChunkPlan, 'chapterStart' | 'startOffset'>): number {
  return plan.chapterStart * 1e8 + plan.startOffset
}

export interface ExtractionEstimate {
  /** 块数 */
  chunks: number
  /** 总字数 */
  chars: number
  /** 估算输入 token（含提示词开销） */
  estTokens: number
  /** 预计抽取调用次数（每块一次） */
  calls: number
}

/** 估算抽取的请求数、字数与 token（只是量级，界面标「约」） */
export function estimateExtraction(plans: readonly Pick<ChunkPlan, 'chars'>[]): ExtractionEstimate {
  let chars = 0
  let estTokens = 0
  for (const p of plans) {
    chars += p.chars
    estTokens += p.chars * TOKENS_PER_CHAR + EXTRACT_OVERHEAD_TOKENS
  }
  return { chunks: plans.length, chars, estTokens: Math.round(estTokens), calls: plans.length }
}

// ============================================================================
// 二、逐块抽取（port core/novel/extract.ts）—— 宽松 JSON 解析，坏输入不抛
// ============================================================================

const EXTRACT_SYSTEM = `你是小说资料整理员，帮用户把小说做成 SillyTavern（酒馆）角色卡和世界书。现在给你小说的一段原文，请把这一段里出现的人物、地点、组织、名词和世界观设定整理成结构化资料。

规则：
1. 只记录这一段原文里明确写到的信息，不要推测后文，不要用你对这本书的已有了解补充。
2. 每个实体用最完整、最常用的名字作 name，其他称呼（字、号、外号、昵称、头衔、简称）放进 aliases；同一实体只出一条。如果「已知人物」名单里有这个人，name 必须和名单里的写法一致。
3. kind 取 character（人物）、place（地点）、organization（组织）、term（物品、功法、种族、官职制度、专有概念等名词）。只收录有名字、在这段里说话或做了事的人物；只被顺口提到一句的路人不收。
4. 每个字段写短句或短语，不写长段落；没有信息的字段留空字符串或空数组，不要写「未知」「无」「未提及」。
5. description 写这个实体是什么、有什么特点；traits 列性格或属性标签；notes 写这一段里的重要经历、状态变化、秘密（每条一句，最多 5 条）；relations 列和其他实体的关系。
6. importance 是这一段里的重要程度（仅人物有意义）：5 主角或核心人物，4 重要角色，3 有戏份的配角，2 次要，1 几乎不重要。
7. world 写这一段明确交代的世界观、时代背景、社会规则、力量体系（每条一句；没有就空数组）。
8. 只输出一个 JSON 对象，不要任何解释，不要用代码块包裹。结构：
{"summary":"","characters":[{"name":"","kind":"character","aliases":[],"gender":"","description":"","traits":[],"relations":[{"name":"","relation":""}],"notes":[],"importance":3}],"world":[]}`

/** 已知人物名单最多带这么多人 / 这么多字 */
const ROSTER_LIMIT = 80
const ROSTER_CHARS = 2000

/** 已知人物名单：按权重取前若干人，「陈恭（文礼、黑帝）」一行一个 */
export function formatRoster(entities: readonly MergedEntity[]): string {
  const lines: string[] = []
  let chars = 0
  const people = entities.filter((e) => e.kind === 'character').sort((a, b) => b.weight - a.weight)
  for (const e of people.slice(0, ROSTER_LIMIT)) {
    const aliases = e.aliases.slice(0, 4)
    const line = aliases.length ? `${e.name}（${aliases.join('、')}）` : e.name
    if (chars + line.length > ROSTER_CHARS) {
      break
    }
    lines.push(line)
    chars += line.length + 1
  }
  return lines.join('\n')
}

export interface ExtractInput {
  bookTitle: string
  /** 块的正文（chunkText 的结果） */
  chunkText: string
  /** 已知人物名单（formatRoster 的结果），空表示还没有 */
  roster?: string
  /** 块的位置说明，如「第 3～5 章」 */
  world?: string
}

/** 构建一块的抽取请求 */
export function buildExtractRequest(input: ExtractInput): BuildRequest {
  const roster = input.roster?.trim()
  const where = input.world?.trim()
  const head = `# 书名：《${input.bookTitle.trim() || '未命名'}》`
  const parts = [
    head,
    `# 已知人物（前面几段整理出的，同一人请沿用这里的名字）\n${roster || '（还没有）'}`,
    `# 原文${where ? `（${where}）` : ''}\n<原文>\n${input.chunkText}\n</原文>`,
    '请输出这一段的 JSON。',
  ]
  return { system: EXTRACT_SYSTEM, user: parts.join('\n\n'), json: true }
}

// ---------- 宽松 JSON 提取（port core/ai/json.ts，内联不抛版本） ----------

function stripTrailingCommas(json: string): string {
  let out = ''
  let inString = false
  let escaped = false
  for (let i = 0; i < json.length; i++) {
    const ch = json[i] ?? ''
    if (inString) {
      out += ch
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
      out += ch
      continue
    }
    if (ch === ',') {
      let next = i + 1
      while (
        next < json.length &&
        (json[next] === ' ' || json[next] === '\t' || json[next] === '\n' || json[next] === '\r')
      ) {
        next++
      }
      const nx = json[next]
      if (nx === '}' || nx === ']') {
        continue
      }
    }
    out += ch
  }
  return out
}

function findMatchingSlice(text: string, start: number): string | null {
  const open = text[start]
  if (open !== '{' && open !== '[') {
    return null
  }
  const stack: string[] = [open === '{' ? '}' : ']']
  let inString = false
  let escaped = false
  for (let i = start + 1; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
    } else if (ch === '{') {
      stack.push('}')
    } else if (ch === '[') {
      stack.push(']')
    } else if (ch === '}' || ch === ']') {
      if (stack[stack.length - 1] !== ch) {
        return null
      }
      stack.pop()
      if (stack.length === 0) {
        return text.slice(start, i + 1)
      }
    }
  }
  return null
}

/** 截断 JSON 尽力恢复：定位最后一个结构性逗号，回退到该完整元素后按真实栈补齐混合闭合符 */
function recoverTruncated(text: string): string | null {
  const start = text.search(/[{[]/)
  if (start < 0) {
    return null
  }
  const stack: string[] = []
  let depth = 0
  let inString = false
  let escaped = false
  let bestCut = -1
  let bestStack: string[] | null = null
  for (let i = start; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
      continue
    }
    if (ch === '{' || ch === '[') {
      stack.push(ch === '{' ? '}' : ']')
      depth++
    } else if (ch === '}' || ch === ']') {
      stack.pop()
      depth--
      if (depth === 0) {
        return text.slice(start, i + 1)
      }
    } else if (ch === ',') {
      bestCut = i
      bestStack = stack.slice()
    }
  }
  if (bestCut < 0 || bestStack === null) {
    return null
  }
  const body = text.slice(start, bestCut)
  return `${stripTrailingCommas(body)}${bestStack.slice().reverse().join('')}`
}

function tryParseJson(raw: string): { ok: boolean; value: unknown } {
  try {
    return { ok: true, value: JSON.parse(stripTrailingCommas(raw)) }
  } catch {
    return { ok: false, value: null }
  }
}

/** 提取文本里的 Markdown 代码块（json 优先） */
function extractCodeBlocks(text: string): string[] {
  const jsonBlocks: string[] = []
  const otherBlocks: string[] = []
  const pattern =
    /(?:^|\r?\n)[ \t]*```([^\r\n]*)\r?\n([\s\S]*?)\r?\n?[ \t]*```(?=[ \t]*(?:\r?\n|$))/g
  for (const match of text.matchAll(pattern)) {
    const lang = (match[1] ?? '').trim().toLowerCase()
    const body = (match[2] ?? '').trim()
    if (!body) {
      continue
    }
    if (lang === 'json' || lang === 'jsonc') {
      jsonBlocks.push(body)
    } else {
      otherBlocks.push(body)
    }
  }
  return [...jsonBlocks, ...otherBlocks]
}

function tryExtractFromText(text: string): { ok: boolean; value: unknown } {
  const direct = tryParseJson(text)
  if (direct.ok) {
    return direct
  }
  let attempts = 0
  for (let i = 0; i < text.length && attempts < 100; i++) {
    const ch = text[i]
    if (ch !== '{' && ch !== '[') {
      continue
    }
    attempts++
    const slice = findMatchingSlice(text, i)
    if (!slice) {
      continue
    }
    const parsed = tryParseJson(slice)
    if (parsed.ok) {
      return parsed
    }
  }
  return { ok: false, value: null }
}

/** 从模型输出里取出并解析 JSON；支持代码块、前后废话、末尾逗号、截断恢复。失败返回 ok:false */
function extractJsonSafe(text: string): { ok: boolean; value: unknown } {
  const trimmed = text.trim()
  if (!trimmed) {
    return { ok: false, value: null }
  }
  const direct = tryParseJson(trimmed)
  if (direct.ok) {
    return direct
  }
  for (const block of extractCodeBlocks(trimmed)) {
    const parsed = tryExtractFromText(block)
    if (parsed.ok) {
      return parsed
    }
  }
  // 外层括号优先：从第一个结构括号起——平衡则取，未闭合则先截断恢复，避免误取子对象
  const first = trimmed.search(/[{[]/)
  if (first >= 0) {
    const slice = findMatchingSlice(trimmed, first)
    if (slice) {
      const parsed = tryParseJson(slice)
      if (parsed.ok) {
        return parsed
      }
    } else {
      const recovered = recoverTruncated(trimmed)
      if (recovered) {
        const parsed = tryParseJson(recovered)
        if (parsed.ok) {
          return parsed
        }
      }
    }
  }
  // 末位兜底：贪婪内层扫描，处理首括号前有杂散括号的散文
  const fromFull = tryExtractFromText(trimmed)
  if (fromFull.ok) {
    return fromFull
  }
  const recoveredTail = recoverTruncated(trimmed)
  if (recoveredTail) {
    const parsed = tryParseJson(recoveredTail)
    if (parsed.ok) {
      return parsed
    }
  }
  return { ok: false, value: null }
}

// ---------- 抽取解析 ----------

const EMPTY_VALUES = /^(无|没有|未知|不详|未提及|暂无|空|n\/?a|none|null|unknown|-+|—+)$/i

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown): string {
  if (typeof value === 'number') {
    return String(value)
  }
  if (typeof value !== 'string') {
    return ''
  }
  const s = value.trim()
  return EMPTY_VALUES.test(s) ? '' : s
}

function strList(value: unknown, limit = 50): string[] {
  const raw: unknown[] = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[,，、;；]+/)
      : []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    const s = str(item)
    if (!s || seen.has(s)) {
      continue
    }
    seen.add(s)
    out.push(s)
    if (out.length >= limit) {
      break
    }
  }
  return out
}

function listOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function intImportance(value: unknown): number {
  const n =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number.parseFloat(value)
        : Number.NaN
  if (!Number.isFinite(n)) {
    return 0
  }
  return Math.min(5, Math.max(0, Math.round(n)))
}

const KIND_SET = new Set<EntityKind>(KINDS)

function normalizeKind(value: unknown): EntityKind {
  const k = str(value).toLowerCase()
  if (k === 'place' || k === 'location') {
    return 'place'
  }
  if (k === 'organization' || k === 'org' || k === 'faction') {
    return 'organization'
  }
  if (k === 'term' || k === 'item' || k === 'concept') {
    return 'term'
  }
  if (KIND_SET.has(k as EntityKind)) {
    return k as EntityKind
  }
  return 'character'
}

function parseEntity(v: unknown): ExtractedEntity | null {
  if (!isRecord(v)) {
    return null
  }
  const name = str(v.name)
  if (!name) {
    return null
  }
  const relations: Array<{ name: string; relation: string }> = []
  const relSeen = new Set<string>()
  for (const r of listOf(v.relations)) {
    if (isRecord(r)) {
      const rn = str(r.name)
      const rel = str(r.relation)
      if (rn && rn !== name && !relSeen.has(normalizeName(rn))) {
        relSeen.add(normalizeName(rn))
        relations.push({ name: rn, relation: rel })
      }
    } else {
      const rn = str(r)
      if (rn && rn !== name && !relSeen.has(normalizeName(rn))) {
        relSeen.add(normalizeName(rn))
        relations.push({ name: rn, relation: '' })
      }
    }
  }
  return {
    name,
    kind: normalizeKind(v.kind),
    aliases: strList(v.aliases).filter((a) => a !== name),
    gender: str(v.gender),
    description: str(v.description) || str(v.summary),
    traits: strList(v.traits),
    relations,
    notes: strList(v.notes, 8),
    importance: intImportance(v.importance),
  }
}

/** 同名的实体（模型偶尔写两条）合成一条 */
function dedupeEntities(items: ExtractedEntity[]): ExtractedEntity[] {
  const byName = new Map<string, ExtractedEntity>()
  for (const item of items) {
    const key = `${item.kind}:${normalizeName(item.name)}`
    const prev = byName.get(key)
    if (!prev) {
      byName.set(key, item)
      continue
    }
    byName.set(key, {
      ...prev,
      aliases: [...new Set([...prev.aliases, ...item.aliases])].filter((a) => a !== prev.name),
      gender: prev.gender || item.gender,
      description:
        item.description.length > prev.description.length ? item.description : prev.description,
      traits: [...new Set([...prev.traits, ...item.traits])],
      relations: [
        ...prev.relations,
        ...item.relations.filter(
          (r) => !prev.relations.some((p) => normalizeName(p.name) === normalizeName(r.name))
        ),
      ],
      notes: [...new Set([...prev.notes, ...item.notes])],
      importance: Math.max(prev.importance, item.importance),
    })
  }
  return [...byName.values()]
}

/**
 * 解析一块的抽取结果。宽松容错：代码围栏、前后废话、截断 JSON 尽力恢复；
 * 坏输入返回空结果并带上 error 字段，绝不抛出。
 */
export function parseExtraction(text: string): ChunkExtraction {
  const empty: ChunkExtraction = { summary: '', characters: [], world: [] }
  const parsed = extractJsonSafe(text)
  if (!parsed.ok) {
    return { ...empty, error: explainBadExtraction(text) }
  }
  if (!isRecord(parsed.value)) {
    return { ...empty, error: '模型返回的不是整理结果的格式（不是 JSON 对象）' }
  }
  const json = parsed.value
  const characters = dedupeEntities(
    listOf(json.characters)
      .concat(listOf(json.entities))
      .map(parseEntity)
      .filter((e): e is ExtractedEntity => e !== null)
  )
  const summary = str(json.summary_of_chunk) || str(json.summary)
  const world = strList(json.world, 30)
  if (!summary && characters.length === 0 && world.length === 0) {
    return { ...empty, error: '模型没有整理出任何内容，可以重试' }
  }
  return { summary, characters, world }
}

const REFUSAL_TEXT =
  /抱歉|对不起|很遗憾|无法(?:为你|为您|帮|提供|处理|协助|完成|满足|生成|回答)|不能(?:为你|为您|帮|提供|处理|协助|完成|生成)|违反|违规|不当内容|敏感内容|sorry|apologi[sz]e|I (?:can(?:no|'|’)t|am unable|'m unable|won't)|unable to (?:help|assist|comply|process)|against .{0,30}polic/i

function explainBadExtraction(text: string): string {
  const t = text.trim()
  if (!t) {
    return '模型没有返回内容'
  }
  if (!t.includes('{')) {
    if (t.length <= 1500 && REFUSAL_TEXT.test(t)) {
      return '模型拒绝处理这一段（可能触发了内容审核），可以换个模型再试'
    }
    return '模型没按要求输出 JSON，回了一段普通文字，可以重试或换个模型'
  }
  return '模型输出的 JSON 不完整或有语法错误（可能写到一半被中断了），可以重试'
}

// ============================================================================
// 三、实体合并（port core/novel/merge.ts）
// ============================================================================

/** 规范化名字：全半角统一、去空白和间隔点、拉丁字母小写 */
export function normalizeName(name: string): string {
  return name
    .normalize('NFKC')
    .replace(/[\s·•・‧]/g, '')
    .toLowerCase()
}

export function nameKey(kind: EntityKind, name: string): string {
  return `${kind}:${normalizeName(name)}`
}

/** 多人共用的称呼，不能用来判断是同一个人 */
const GENERIC_TERMS = new Set(
  (
    '大人 将军 公子 小姐 姑娘 先生 老爷 夫人 太太 少爷 少主 主人 主公 陛下 殿下 王爷 娘娘 皇上 圣上 大王 ' +
    '师父 师傅 师尊 师兄 师姐 师弟 师妹 师叔 师伯 徒弟 弟子 前辈 晚辈 道友 长老 掌门 宗主 ' +
    '大哥 二哥 三哥 大姐 二姐 哥哥 姐姐 弟弟 妹妹 父亲 母亲 爹 娘 爸爸 妈妈 爷爷 奶奶 叔叔 阿姨 ' +
    '老者 老人 少年 少女 青年 男子 女子 汉子 妇人 孩子 小孩 老头 老太 掌柜 小二 伙计 店家 老板 ' +
    '老师 同学 医生 大夫 郎中 侍卫 丫鬟 丫头 仆人 管家 士兵 将士 官员 大臣 皇帝 太子 公主 ' +
    '他 她 它 我 你 某人 那人 此人 对方 众人 小子 丫头片子 美人 佳人 恩公 恩人 贵人 客人 客官'
  ).split(/\s+/)
)

/** 姓氏/单字 + 称谓，同一本书里往往不止一个人这么叫 */
const SURNAME_TITLE =
  /^.{1,2}(大人|将军|公子|小姐|姑娘|先生|老爷|夫人|太太|少爷|大哥|大姐|兄|弟|姐|妹|哥|叔|伯|婶|姨|爷|老|师兄|师姐|师弟|师妹|师父|师傅|师叔|前辈|道友|掌柜|太守|刺史|校尉|都尉|都督|主簿|主记|从事|大师|真人|长老|宗主|阁下|同学|老师|总|董|经理|队长|局长|医生|大夫|捕头|县令|知县|知府|大夫人|二爷|三爷)$/

/** 姓加客套称呼：做世界书关键词会在提到同姓的人时误触发 */
const SURNAME_HONORIFIC =
  /^.{1,2}(大人|先生|公子|小姐|姑娘|老爷|夫人|太太|少爷|大哥|大姐|兄|弟|姐|妹|哥|叔|伯|婶|姨|爷|老|前辈|道友|阁下|将军|师兄|师姐|师弟|师妹)$/

/** 单字或纯泛称 */
export function isGenericTerm(text: string): boolean {
  const n = normalizeName(text)
  return [...n].length < 2 || GENERIC_TERMS.has(n)
}

export function isHonorificKey(text: string): boolean {
  return SURNAME_HONORIFIC.test(normalizeName(text))
}

/** 不能用来判断是同一个人的称呼：纯泛称，或姓加称谓 */
export function isGenericAlias(alias: string): boolean {
  return isGenericTerm(alias) || SURNAME_TITLE.test(normalizeName(alias))
}

class UnionFind {
  private parent = new Map<string, string>()

  find(x: string): string {
    let root = x
    for (;;) {
      const p = this.parent.get(root)
      if (p === undefined || p === root) {
        break
      }
      root = p
    }
    let cur = x
    while (cur !== root) {
      const next = this.parent.get(cur) ?? root
      this.parent.set(cur, root)
      cur = next
    }
    if (!this.parent.has(root)) {
      this.parent.set(root, root)
    }
    return root
  }

  union(a: string, b: string): void {
    const ra = this.find(a)
    const rb = this.find(b)
    if (ra !== rb) {
      this.parent.set(rb, ra)
    }
  }
}

function mostCommon(values: string[]): string {
  const counts = new Map<string, number>()
  for (const v of values) {
    if (v) {
      counts.set(v, (counts.get(v) ?? 0) + 1)
    }
  }
  let best = ''
  let bestCount = 0
  for (const [v, c] of counts) {
    if (c > bestCount) {
      best = v
      bestCount = c
    }
  }
  return best
}

type RawMention = { kind: EntityKind; key: string; mention: EntityMention }

function buildGroup(
  kind: EntityKind,
  members: RawMention[],
  overrides: ReviewOverrides,
  rootKeys: string[]
): MergedEntity {
  const counts = new Map<string, number>()
  for (const m of members) {
    counts.set(m.key, (counts.get(m.key) ?? 0) + 1)
  }
  let id = members[0]?.key ?? ''
  for (const m of members) {
    if ((counts.get(m.key) ?? 0) > (counts.get(id) ?? 0)) {
      id = m.key
    }
  }

  const mentions = members.map((m) => m.mention).sort((a, b) => a.order - b.order)

  const nameForms = new Map<string, string[]>()
  const aliasCounts = new Map<string, { text: string; count: number }>()
  const traits: string[] = []
  const notes: string[] = []
  const relations: Array<{ name: string; relation: string }> = []
  const relSeen = new Set<string>()
  let description = ''
  for (const m of members) {
    const list = nameForms.get(m.key) ?? []
    list.push(m.mention.item.name)
    nameForms.set(m.key, list)
    for (const text of [m.mention.item.name, ...m.mention.item.aliases]) {
      const nk = normalizeName(text)
      const prev = aliasCounts.get(nk)
      if (prev) {
        prev.count++
      } else {
        aliasCounts.set(nk, { text, count: 1 })
      }
    }
    for (const t of m.mention.item.traits) {
      if (!traits.includes(t)) {
        traits.push(t)
      }
    }
    for (const n of m.mention.item.notes) {
      if (!notes.includes(n)) {
        notes.push(n)
      }
    }
    for (const rel of m.mention.item.relations) {
      const rk = normalizeName(rel.name)
      if (!rk || relSeen.has(rk)) {
        continue
      }
      relSeen.add(rk)
      relations.push(rel)
    }
    if (m.mention.item.description.length > description.length) {
      description = m.mention.item.description
    }
  }

  const autoName = mostCommon(nameForms.get(id) ?? [])
  const renamed =
    overrides.renames[id] ?? rootKeys.map((k) => overrides.renames[k]).find((v) => v && v.trim())
  const name = (renamed ?? '').trim() || autoName
  const nameNorm = normalizeName(name)
  const aliases = [...aliasCounts.entries()]
    .filter(([nk]) => nk !== nameNorm)
    .sort((a, b) => b[1].count - a[1].count)
    .map(([, v]) => v.text)

  const importance =
    kind === 'character' ? Math.max(0, ...mentions.map((m) => m.item.importance)) : 0
  const perChunk = new Map<string, number>()
  for (const m of mentions) {
    perChunk.set(
      m.chunkId,
      Math.max(perChunk.get(m.chunkId) ?? 0, kind === 'character' ? m.item.importance : 1)
    )
  }
  const weight = [...perChunk.values()].reduce((a, b) => a + b, 0)
  const gender = kind === 'character' ? mostCommon(mentions.map((m) => m.item.gender)) : ''
  const appearances = new Set(mentions.map((m) => m.chunkId)).size

  return {
    id,
    kind,
    name,
    keys: rootKeys,
    aliases,
    mentions,
    appearances,
    importance,
    weight,
    gender,
    description,
    traits,
    relations,
    notes,
  }
}

/**
 * 合并所有块的抽取结果。返回全部对象（包括用户删掉的，用 isHidden 判断）；
 * 人物在前，同类按权重从高到低排。跨块去重合并、别名归并、统计出场块数。
 */
export function mergeEntities(
  results: readonly ChunkResult[],
  overrides: ReviewOverrides = EMPTY_OVERRIDES
): MergedEntity[] {
  const sorted = [...results].sort((a, b) => a.order - b.order)
  const splits = new Set(overrides.splits)
  const out: MergedEntity[] = []

  for (const kind of KINDS) {
    const raws: RawMention[] = []
    for (const r of sorted) {
      for (const item of r.extraction.characters) {
        if (item.kind !== kind) {
          continue
        }
        raws.push({
          kind,
          key: nameKey(kind, item.name),
          mention: { chunkId: r.chunkId, order: r.order, label: r.label, item },
        })
      }
    }
    if (raws.length === 0) {
      continue
    }

    const primaryKeys = new Set(raws.map((r) => r.key))
    const aliasOwners = new Map<string, Set<string>>()
    for (const r of raws) {
      for (const alias of r.mention.item.aliases) {
        const ak = nameKey(kind, alias)
        if (ak === r.key) {
          continue
        }
        const owners = aliasOwners.get(ak) ?? new Set<string>()
        owners.add(r.key)
        aliasOwners.set(ak, owners)
      }
    }

    const uf = new UnionFind()
    for (const r of raws) {
      uf.find(r.key)
    }
    for (const r of raws) {
      if (splits.has(r.key)) {
        continue
      }
      for (const alias of r.mention.item.aliases) {
        const ak = nameKey(kind, alias)
        if (ak === r.key || splits.has(ak) || isGenericAlias(alias)) {
          continue
        }
        const isName = primaryKeys.has(ak)
        const owners = aliasOwners.get(ak)
        if (isName || (owners && owners.size === 1)) {
          uf.union(r.key, ak)
        }
      }
    }
    for (const [a, b] of overrides.merges) {
      if (a.startsWith(`${kind}:`) && b.startsWith(`${kind}:`)) {
        uf.union(a, b)
      }
    }

    const groups = new Map<string, RawMention[]>()
    for (const r of raws) {
      const root = uf.find(r.key)
      const list = groups.get(root) ?? []
      list.push(r)
      groups.set(root, list)
    }

    const groupKeys = new Map<string, Set<string>>()
    const allKeys = new Set<string>([...primaryKeys, ...aliasOwners.keys()])
    for (const [a, b] of overrides.merges) {
      if (a.startsWith(`${kind}:`)) {
        allKeys.add(a)
      }
      if (b.startsWith(`${kind}:`)) {
        allKeys.add(b)
      }
    }
    for (const k of allKeys) {
      const root = uf.find(k)
      if (!groups.has(root)) {
        continue
      }
      const set = groupKeys.get(root) ?? new Set<string>()
      set.add(k)
      groupKeys.set(root, set)
    }

    const entities: MergedEntity[] = []
    for (const [root, members] of groups) {
      const keys = [...(groupKeys.get(root) ?? new Set<string>())]
      entities.push(
        buildGroup(kind, members, overrides, keys.length > 0 ? keys : [members[0]?.key ?? ''])
      )
    }
    entities.sort(
      (a, b) => b.weight - a.weight || (a.mentions[0]?.order ?? 0) - (b.mentions[0]?.order ?? 0)
    )
    out.push(...entities)
  }
  return out
}

// ---------- 用户修改（纯函数） ----------

export function isHidden(entity: MergedEntity, overrides: ReviewOverrides): boolean {
  return entity.keys.some((k) => overrides.hidden.includes(k))
}

/** 默认勾选进世界书：出场≥2 块、或描述足长、或重要人物；块数极少时全选 */
export function isRecommended(entity: MergedEntity, chunkCount: number): boolean {
  const descChars = [...entity.description].length
  if (entity.appearances >= 2) {
    return true
  }
  if (descChars >= MIN_RECOMMEND_DESC_CHARS) {
    return true
  }
  if (entity.kind === 'character') {
    return entity.importance >= 3 || entity.weight >= 6
  }
  return chunkCount <= 2
}

export function isSelected(
  entity: MergedEntity,
  overrides: ReviewOverrides,
  chunkCount: number
): boolean {
  if (overrides.selected === null) {
    return isRecommended(entity, chunkCount)
  }
  const selected = overrides.selected
  return entity.keys.some((k) => selected.includes(k))
}

/** 勾选/取消；第一次改动时先把推荐勾选展开成具体名字键 */
export function setSelected(
  overrides: ReviewOverrides,
  entities: readonly MergedEntity[],
  targets: readonly MergedEntity[],
  on: boolean,
  chunkCount: number
): ReviewOverrides {
  const base =
    overrides.selected ??
    entities.filter((e) => isRecommended(e, chunkCount)).flatMap((e) => e.keys)
  const current = new Set(base)
  for (const t of targets) {
    for (const k of t.keys) {
      if (on) {
        current.add(k)
      } else {
        current.delete(k)
      }
    }
  }
  return { ...overrides, selected: [...current] }
}

export function setHidden(
  overrides: ReviewOverrides,
  targets: readonly MergedEntity[],
  hidden: boolean
): ReviewOverrides {
  const set = new Set(overrides.hidden)
  for (const t of targets) {
    for (const k of t.keys) {
      if (hidden) {
        set.add(k)
      } else {
        set.delete(k)
      }
    }
  }
  return { ...overrides, hidden: [...set] }
}

/** 把几个对象合成一个（第一个的名字作显示名，除非已改过名） */
export function mergeOverride(
  overrides: ReviewOverrides,
  targets: readonly MergedEntity[]
): ReviewOverrides {
  if (targets.length < 2) {
    return overrides
  }
  const first = targets[0]
  if (!first) {
    return overrides
  }
  const rest = targets.slice(1)
  const merges = [...overrides.merges]
  for (const t of rest) {
    if (t.kind !== first.kind) {
      continue
    }
    merges.push([first.id, t.id])
  }
  const restKeys = new Set(rest.flatMap((t) => t.keys))
  const splits = overrides.splits.filter((k) => !restKeys.has(k) && !first.keys.includes(k))
  const renames = { ...overrides.renames }
  if (!first.keys.some((k) => renames[k])) {
    for (const k of first.keys) {
      renames[k] = first.name
    }
  }
  return { ...overrides, merges, splits, renames }
}

/** 从对象里拆出一个名字：不再通过别名合并，撤掉相关手动合并 */
export function splitOverride(overrides: ReviewOverrides, key: string): ReviewOverrides {
  const renames = Object.fromEntries(Object.entries(overrides.renames).filter(([k]) => k !== key))
  return {
    ...overrides,
    splits: overrides.splits.includes(key) ? overrides.splits : [...overrides.splits, key],
    merges: overrides.merges.filter(([a, b]) => a !== key && b !== key),
    renames,
  }
}

/** 改名：把显示名写进对象的所有名字键 */
export function renameOverride(
  overrides: ReviewOverrides,
  entity: MergedEntity,
  name: string
): ReviewOverrides {
  const trimmed = name.trim()
  const entries = Object.entries(overrides.renames).filter(([k]) => !entity.keys.includes(k))
  if (trimmed) {
    for (const k of entity.keys) {
      entries.push([k, trimmed])
    }
  }
  return { ...overrides, renames: Object.fromEntries(entries) }
}

// ============================================================================
// 四、卡生成（port core/novel/generate.ts）
// ============================================================================

const COMMON_RULES = `- 没有特别要求时用简体中文写。
- 只输出一个 JSON 对象，不要任何解释，不要用代码块包裹。`

const CHARACTER_SYSTEM = `你是 SillyTavern（酒馆）角色卡的作者，根据整理好的小说资料，把书中的一个人物做成可以直接聊天的角色卡。

写作要求：
- 用 {{char}} 指代这个角色，{{user}} 指代用户扮演的人；不要写死用户的名字和性别。
- 忠于原著：身份、性格、说话方式、经历、人际关系都要和资料一致；可以合理补全细节，但不要和资料冲突，也不要编造重大设定。
- 描述（description）写清身份、外貌、性格、背景经历、能力、说话方式、重要人际关系，具体、可演，不写空话。
- 开场白（greeting）在当前情境里展开，用叙述加对话呈现 {{char}} 的言行，模仿原著文风；不要替 {{user}} 说话、做决定或描写 {{user}} 的心理。
- worldEntries 是这个人之外的人物、地点、组织、名词，各写成一条世界书条目（title 用实体名，keys 用实体名加别名，content 用简洁设定式写法）。story_so_far 写截至当前的前情提要（300～600 字）。
${COMMON_RULES}`

const WORLD_SYSTEM = `你是 SillyTavern（酒馆）角色卡的作者，根据整理好的小说资料，把这本书的世界做成一张「世界卡」：{{char}} 不是书中某个人，而是这个世界的叙述者，负责描写环境、扮演书中的所有人物、推进剧情；{{user}} 以指定身份进入这个世界。

写作要求：
- 用 {{user}} 指代用户扮演的人，不要写死用户的名字和性别。
- 描述（description）写清：世界观总述、时代背景、主要势力格局、叙述规则（{{char}} 第三人称叙述，扮演除 {{user}} 以外所有人物，人物言行忠于原著；不替 {{user}} 说话、做决定或描写心理）。
- name 用世界或书的名字；personality 写叙述风格；scenario 写当前局势；creator_notes 说明出自哪本书和玩法建议。
- worldEntries 是书中人物、地点、组织、名词，各写成一条世界书条目（title 用实体名，keys 用实体名加别名，content 用简洁设定式写法）。story_so_far 写截至当前的前情提要（300～600 字）。
${COMMON_RULES}`

/** 资料上限（字），防止整本长书撑爆请求 */
const CARD_LIMITS = { entity: 30000, world: 16000 }

function clipForPrompt(text: string, limit: number): string {
  const t = text.trim()
  return t.length > limit ? `${t.slice(0, limit)}\n……（后面省略 ${t.length - limit} 字）` : t
}

/** 把一个实体的资料拼成给模型看的文本 */
export function formatEntityNotes(entity: MergedEntity, maxChars = CARD_LIMITS.entity): string {
  const lines: string[] = []
  if (entity.gender) {
    lines.push(`性别：${entity.gender}`)
  }
  if (entity.description) {
    lines.push(`简介：${entity.description}`)
  }
  if (entity.traits.length) {
    lines.push(`特征：${entity.traits.join('、')}`)
  }
  if (entity.relations.length) {
    lines.push(
      `关系：${entity.relations.map((r) => (r.relation ? `${r.name}（${r.relation}）` : r.name)).join('；')}`
    )
  }
  for (const n of entity.notes) {
    lines.push(`- ${n}`)
  }
  return clipForPrompt(lines.join('\n'), maxChars)
}

const CARD_OUTPUT_SCHEMA = [
  '{',
  '  "name": "名字",',
  '  "description": "描述",',
  '  "personality": "性格摘要",',
  '  "scenario": "场景",',
  '  "greeting": "主开场白",',
  '  "alternate_greetings": ["备选开场白 1"],',
  '  "mes_example": "<START>\\n{{user}}: ……\\n{{char}}: ……",',
  '  "creator_notes": "创作者备注",',
  '  "tags": ["3～6 个标签"],',
  '  "story_so_far": "前情提要",',
  '  "worldEntries": [{"title":"","keys":[],"content":""}]',
  '}',
].join('\n')

export type NovelCardInput = {
  mode: 'character' | 'world'
  bookTitle: string
  /** character 模式的主角实体 */
  entity?: MergedEntity
  /** world 模式的世界观总述文本 */
  worldText?: string
  /** 书中其他人物一览 */
  cast?: string
  /** 世界卡名字（world 模式；空则用书名） */
  worldName?: string
  /** 作者（写进 creator_notes） */
  author?: string
  /** 时间点说明，如「第 30 章之后」；状态/认知/关系以此为准 */
  timePoint?: string
  /** 截至时间点的分段剧情概要（按顺序） */
  story?: string
  /** {{user}} 的身份 */
  userRole?: string
  /** 描述的写法（标签 + 骨架示例） */
  style?: { label: string; skeleton?: string }
  /** 开场白总数（含主开场白），1–5 */
  greetings?: number
  /** 用户附加要求 */
  instruction?: string
}

/** 构建生成角色卡 / 世界卡的请求 */
export function buildNovelCardRequest(input: NovelCardInput): BuildRequest {
  const parts: string[] = []
  parts.push(`# 书名：《${input.bookTitle.trim() || '未命名'}》`)
  if (input.mode === 'character') {
    const entity = input.entity
    if (entity) {
      const aliases = entity.aliases.length ? `（别名：${entity.aliases.join('、')}）` : ''
      parts.push(
        `# {{char}}：${entity.name}${aliases}\n名字必须用「${entity.name}」。下面是各段整理出的资料：\n<资料>\n${clipForPrompt(formatEntityNotes(entity), CARD_LIMITS.entity)}\n</资料>`
      )
    }
    parts.push('# 任务\n把 {{char}} 做成单角色卡，并把相关人物/地点/组织/名词写进 worldEntries。')
  } else {
    parts.push(
      `# 世界卡的名字\n${(input.worldName && input.worldName.trim()) || input.bookTitle.trim() || '未命名'}（name 必须用这个）`
    )
    parts.push(
      `# 世界观总述\n${clipForPrompt(input.worldText ?? '', CARD_LIMITS.world) || '（暂无）'}`
    )
    parts.push(
      '# 任务\n把这个世界做成叙述者世界卡：{{char}} 不是书中某个人，而是这个世界的叙述者，负责描写环境、扮演书中的所有人物、推进剧情；{{user}} 以指定身份进入这个世界。人物/地点/组织/名词全部写进 worldEntries。'
    )
  }
  if (input.cast && input.cast.trim()) {
    parts.push(`# 书中人物一览\n${clipForPrompt(input.cast, 6000)}`)
  }
  if (input.author && input.author.trim()) {
    parts.push(`# 作者\n原著作者：${input.author.trim().slice(0, 80)}，creator_notes 里注明。`)
  }
  if (input.timePoint && input.timePoint.trim()) {
    parts.push(
      `# 时间点\n${input.timePoint.trim().slice(0, 80)}——{{char}} 的状态、知道的事、人际关系都以当前时间点为准，不要写进之后的剧情。`
    )
  }
  if (input.story && input.story.trim()) {
    parts.push(`# 截至时间点的剧情概要\n${clipForPrompt(input.story, 8000)}`)
  }
  if (input.userRole && input.userRole.trim()) {
    parts.push(`# {{user}} 的身份\n${input.userRole.trim().slice(0, 200)}（开场白里 {{user}} 以这个身份出场）`)
  }
  if (input.style && input.style.label) {
    const skeleton = input.style.skeleton?.trim()
    parts.push(
      `# 描述的写法：${input.style.label.slice(0, 40)}${skeleton ? `\n参考下面的骨架组织 description（可以增加小节）：\n${clipForPrompt(skeleton, 2000)}` : ''}`
    )
  }
  const greetCount = Math.min(5, Math.max(1, Math.round(input.greetings ?? 1)))
  parts.push(
    greetCount > 1
      ? `# 开场白数量\n输出 1 条主开场白（greeting）+ ${greetCount - 1} 条备选（alternate_greetings），每条给出不同的开局情境。`
      : '# 开场白数量\n只需 1 条主开场白（greeting），alternate_greetings 可为空。'
  )
  if (input.instruction && input.instruction.trim()) {
    parts.push(`# 用户附加要求（必须遵守）\n${input.instruction.trim().slice(0, 1000)}`)
  }
  parts.push(`# 输出格式\n只输出下面结构的 JSON 对象：\n${CARD_OUTPUT_SCHEMA}`)
  return {
    system: input.mode === 'character' ? CHARACTER_SYSTEM : WORLD_SYSTEM,
    user: parts.join('\n\n'),
    json: true,
  }
}

function parseWorldEntry(v: unknown): ConsolidatedEntry | null {
  if (!isRecord(v)) {
    return null
  }
  const title = str(v.title) || str(v.name) || str(v.comment)
  const content = str(v.content)
  if (!content) {
    return null
  }
  return { title, keys: strList(v.keys), content }
}

/**
 * 解析卡生成结果。缺字段用空串/空数组兜底；坏 JSON 不抛，返回空草稿带 error。
 */
export function parseNovelCard(text: string): NovelCardDraft {
  const empty: NovelCardDraft = {
    name: '',
    description: '',
    personality: '',
    scenario: '',
    greeting: '',
    alternateGreetings: [],
    mesExample: '',
    creatorNotes: '',
    tags: [],
    story_so_far: '',
    worldEntries: [],
  }
  const parsed = extractJsonSafe(text)
  if (!parsed.ok || !isRecord(parsed.value)) {
    return { ...empty, error: parsed.ok ? '模型返回的不是角色卡格式' : explainBadExtraction(text) }
  }
  const o = parsed.value
  const worldEntries = listOf(o.worldEntries)
    .map(parseWorldEntry)
    .filter((e): e is ConsolidatedEntry => e !== null)
  const greeting = str(o.greeting) || str(o.first_mes)
  const draft: NovelCardDraft = {
    name: str(o.name),
    description: str(o.description),
    personality: str(o.personality),
    scenario: str(o.scenario),
    greeting,
    alternateGreetings: strList(o.alternate_greetings).slice(0, TAVERN_LIMITS.GREETINGS),
    mesExample: str(o.mes_example),
    creatorNotes: str(o.creator_notes),
    tags: [...new Set(strList(o.tags))],
    story_so_far: str(o.story_so_far),
    worldEntries,
  }
  if (!draft.description && !draft.greeting) {
    return { ...draft, error: '模型没有生成描述和开场白，可以重新生成试试' }
  }
  return draft
}

/** 前情提要条目名（作为世界书第一条常量条目） */
export const STORY_ENTRY = '前情提要'

/**
 * 拼成最终卡与世界书条目输入形态：
 * 世界书 = 前情提要（第一条常量，可选）+ 整理批次条目 + 草稿内联条目。
 * 所有长度按 TAVERN_LIMITS 裁剪。
 */
export function toDraftCard(
  draft: NovelCardDraft,
  lorebook: readonly ConsolidatedEntry[] = [],
  options: { storyEntry: boolean } = { storyEntry: true }
): { card: CardInput; entries: LoreEntryInput[] } {
  const card: CardInput = {
    name: trimToLimit(draft.name, TAVERN_LIMITS.NAME) || '未命名角色卡',
    description: clampText(draft.description, TAVERN_LIMITS.FIELD),
    personality: clampText(draft.personality, TAVERN_LIMITS.FIELD),
    scenario: clampText(draft.scenario, TAVERN_LIMITS.FIELD),
    firstMes: clampText(draft.greeting, TAVERN_LIMITS.FIELD),
    alternateGreetings: draft.alternateGreetings
      .slice(0, TAVERN_LIMITS.GREETINGS)
      .map((g) => clampText(g.trim(), TAVERN_LIMITS.FIELD))
      .filter((g) => g !== ''),
    mesExample: clampText(draft.mesExample, TAVERN_LIMITS.FIELD),
    systemPrompt: '',
    creatorNotes: clampText(draft.creatorNotes, TAVERN_LIMITS.FIELD),
    tags: clampTags(draft.tags),
  }

  const entries: LoreEntryInput[] = []
  if (options.storyEntry && draft.story_so_far) {
    entries.push({
      comment: STORY_ENTRY,
      keys: [],
      content: clampText(draft.story_so_far.trim(), TAVERN_LIMITS.ENTRY_CONTENT),
      constant: true,
    })
  }
  const pushEntry = (e: ConsolidatedEntry, constant: boolean): void => {
    const content = clampText(e.content.trim(), TAVERN_LIMITS.ENTRY_CONTENT)
    if (!content) {
      return
    }
    entries.push({
      comment: trimToLimit(e.title, TAVERN_LIMITS.NAME),
      keys: clampKeys(e.keys, TAVERN_LIMITS.KEYS_PER_ENTRY),
      content,
      constant,
    })
  }
  for (const e of lorebook) {
    pushEntry(e, false)
  }
  for (const e of draft.worldEntries) {
    pushEntry(e, false)
  }
  return { card, entries }
}

// ============================================================================
// 五、世界书整理批次（port core/novel/consolidate.ts）
// ============================================================================

const CONSOLIDATE_SYSTEM = `你是 SillyTavern（酒馆）世界书的编写者。下面是从一本小说里逐段整理出的资料，请把每个对象合并成一条世界书条目。

规则：
1. 每个对象输出一条，不要漏，也不要合并不同对象。
2. title：对象最常用的名字。
3. keys：2～6 个触发关键词，用书里实际出现、能明确指向这个对象的称呼（全名、字号、外号、简称）。不要用「大人」「将军」「师兄」「少女」这类多人共用的泛称，不要用单个字。
4. content 用简洁的设定式写法，分行，每行「项目：内容」。人物建议：姓名、身份、外貌、性格、能力、人际关系、经历、说话风格；地点、组织、名词按名称、类型、简介、特点组织。没有资料的项直接省略。
5. 资料前后有变化时以靠后的为准；不要编造资料里没有的信息。{{char}}、{{user}} 等宏原样保留。
6. 人物每条不超过 400 字，其他每条不超过 200 字；类型为「世界观」的对象写成世界观总述，不超过 600 字，keys 留空数组。
7. 只输出一个 JSON 对象，不要任何解释，不要用代码块包裹：{"entries":[{"title":"","keys":[],"content":""}]}`

/** 单个对象的资料最多带这么多字 */
export const ITEM_NOTES_LIMIT = 6000
/** 一批请求的资料总字数 */
export const BATCH_CHARS = 14000

const KIND_PREFIX: Record<EntityKind | 'world', string> = {
  character: 'c',
  place: 'p',
  organization: 'o',
  term: 't',
  world: 'w',
}

export function entityToItem(entity: MergedEntity, index: number): ConsolidateItem {
  return {
    id: `${KIND_PREFIX[entity.kind]}${index}`,
    kind: entity.kind,
    name: entity.name,
    aliases: entity.aliases.slice(0, 12),
    notes: formatEntityNotes(entity, ITEM_NOTES_LIMIT),
  }
}

/** 世界观：各块的世界观条目汇总成一个对象，合成一条常驻条目 */
export function worldToItem(world: readonly string[]): ConsolidateItem {
  let notes = ''
  for (const w of world) {
    const line = `- ${w}\n`
    if (notes.length + line.length > ITEM_NOTES_LIMIT) {
      break
    }
    notes += line
  }
  return { id: 'w0', kind: 'world', name: '世界观', aliases: [], notes: notes.trim() }
}

/** 按资料字数分批；单个对象超过一批的也单独成一批 */
export function batchItems(
  items: readonly ConsolidateItem[],
  maxChars = BATCH_CHARS
): ConsolidateItem[][] {
  const batches: ConsolidateItem[][] = []
  let cur: ConsolidateItem[] = []
  let size = 0
  for (const item of items) {
    const len = item.notes.length + item.name.length + 40
    if (cur.length > 0 && size + len > maxChars) {
      batches.push(cur)
      cur = []
      size = 0
    }
    cur.push(item)
    size += len
  }
  if (cur.length) {
    batches.push(cur)
  }
  return batches
}

function kindLabel(kind: EntityKind | 'world'): string {
  return kind === 'world' ? '世界观' : ENTITY_KIND_LABELS[kind]
}

/** 构建一批对象的整理请求 */
export function buildConsolidateRequest(input: {
  bookTitle: string
  items: readonly ConsolidateItem[]
}): BuildRequest {
  const blocks = input.items.map((item) => {
    const aliases = item.aliases.length ? `（别名：${item.aliases.join('、')}）` : ''
    return `## ${kindLabel(item.kind)}：${item.name}${aliases}\n${item.notes || '（没有更多资料）'}`
  })
  const content = [
    `# 书名：《${input.bookTitle.trim() || '未命名'}》`,
    `# 资料\n${blocks.join('\n\n')}`,
    `请为上面 ${input.items.length} 个对象各输出一条，输出 JSON。`,
  ].join('\n\n')
  return { system: CONSOLIDATE_SYSTEM, user: content, json: true }
}

/** 关键词清理：去掉泛称和单字；name 本身一定保留 */
function cleanKeys(raw: unknown, name: string): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const push = (k: string): void => {
    const key = k.trim()
    if (!key || seen.has(key)) {
      return
    }
    seen.add(key)
    out.push(key)
  }
  push(name)
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,，、]+/) : []
  for (const k of list) {
    if (typeof k !== 'string') {
      continue
    }
    if (isGenericTerm(k) || isHonorificKey(k)) {
      continue
    }
    push(k)
  }
  return out.slice(0, TAVERN_LIMITS.KEYS_PER_ENTRY)
}

/**
 * 解析整理结果 → 条目数组。宽松容错；坏输入返回空数组，不抛。
 */
export function parseConsolidation(text: string): ConsolidatedEntry[] {
  const parsed = extractJsonSafe(text)
  if (!parsed.ok) {
    return []
  }
  let raw: unknown[] | null = null
  if (Array.isArray(parsed.value)) {
    raw = parsed.value
  } else if (isRecord(parsed.value) && Array.isArray(parsed.value.entries)) {
    raw = parsed.value.entries
  }
  if (!raw) {
    return []
  }

  const out: ConsolidatedEntry[] = []
  for (const e of raw) {
    if (!isRecord(e)) {
      continue
    }
    const content = str(e.content)
    if (!content) {
      continue
    }
    const title = str(e.title) || str(e.name) || str(e.comment)
    // 无 items 上下文时按 kind 字段或固定的世界观标题（worldToItem 产出的 '世界观'）识别，世界观条目 keys 留空
    const t = normalizeName(title)
    const isWorld = str(e.kind).toLowerCase() === 'world' || t === '世界观' || t === 'world'
    const keys = isWorld ? [] : cleanKeys(e.keys, title)
    out.push({ title, keys, content })
  }
  return out
}

/**
 * 去掉几个条目共用的关键词（如两个人都叫「马大人」）：只留在名字正好是这个词的条目里，
 * 没有这样的条目就都去掉。合成是分批的，要在所有批次合完之后再调用。
 */
export function dropSharedKeys<T extends { comment: string; keys: string[] }>(
  entries: readonly T[]
): T[] {
  const owners = new Map<string, number>()
  for (const e of entries) {
    for (const k of new Set(e.keys)) {
      owners.set(k, (owners.get(k) ?? 0) + 1)
    }
  }
  return entries.map((e) => {
    const keys = e.keys.filter((k) => (owners.get(k) ?? 0) <= 1 || k === e.comment)
    return keys.length === e.keys.length ? e : { ...e, keys }
  })
}

/** 把整理条目数组按标题去重（同名保留最后一条）——dropSharedKeys 之后可选收口 */
export function uniqueByTitle(entries: readonly ConsolidatedEntry[]): ConsolidatedEntry[] {
  const byTitle = new Map<string, ConsolidatedEntry>()
  for (const e of entries) {
    const key = e.title.trim()
    if (!key) {
      continue
    }
    byTitle.set(key, e)
  }
  return [...byTitle.values()]
}
