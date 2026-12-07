/**
 * Adapted from rolecard-editor (MIT, Copyright (c) 2026 axxdllw)
 * https://github.com/axxdllw/rolecard-editor
 *
 * 酒馆模式「小说转卡」的小说文件解析层。深度移植 rolecard-editor 的
 * `src/core/book/`：detect.ts（格式探测）、encoding.ts（解码回退，简化）、
 * chapters.ts（标题识别与切分）、html.ts + xml.ts（纯字符串 HTML/XML 抽取）、
 * epub.ts（ZIP 目录遍历 + OPF/spine）、parts.ts（多段 HTML 细分）、types.ts（收尾）。
 * 明确不移植 MOBI / AZW3 / PDB / FB2 / DOCX / KFX / PDF。
 *
 * 与源的有意差异（服务酒馆场景，纯前端无后端）：
 * - 无 DOM、无 DOMParser、无 fflate：ZIP 走自写中央目录遍历，deflate 条目走全局
 *   `DecompressionStream('deflate-raw')`；运行环境缺该 API 时抛中文错误。
 * - 类型收敛为 NovelChapter / ParsedNovel：不带 author / volume / warnings，
 *   每章额外给出 `words`（非空白字符数，对齐源里“正文字数不含章节标题”的口径）。
 * - 无章节标题时不再按 8000 字硬切，而是聚合成单章「全文」（转卡是一整篇素材）。
 * - EPUB 不做 TOC(nav/ncx) 锚点切分与 DRM 检查：按 spine 顺序取正文文件，
 *   每个文件 stripHtml 后再用 splitChapters 细化（源 chaptersFromHtmlParts 的路径）。
 * - 加了硬上限：单文件 32MB、章节 2000、总字符 4,000,000（超限截断并置 truncated）。
 */

// ---------- 类型与上限 ----------

export type NovelFormat = 'txt' | 'md' | 'html' | 'epub'

export type NovelChapter = {
  /** 章节标题；识别不出时是「全文」或「第 N 部分」 */
  title: string
  /** 纯正文（不含标题行）：一段一行，行内去首尾空白，无空行 */
  text: string
  /** 正文字数 = 非空白字符数 */
  words: number
}

export type ParsedNovel = {
  title: string
  chapters: NovelChapter[]
  /** 各章 words 之和 */
  totalWords: number
  format: NovelFormat
  /** 命中章节数或总字数上限被截断时为 true */
  truncated?: boolean
}

/** 单文件字节上限：32MB */
export const NOVEL_MAX_FILE_BYTES = 32 * 1024 * 1024
/** 章节数上限 */
export const NOVEL_MAX_CHAPTERS = 2000
/** 正文字符总量上限，超出即截断 */
export const NOVEL_MAX_TOTAL_CHARS = 4_000_000

// ---------- 实体 / 空白 / 行规范化（html.ts） ----------

const NAMED_ENTITIES: Record<string, string | undefined> = {
  nbsp: '\u00a0',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  hellip: '…',
  mdash: '—',
  ndash: '–',
  minus: '−',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  sbquo: '‚',
  bdquo: '„',
  laquo: '«',
  raquo: '»',
  middot: '·',
  bull: '•',
  sect: '§',
  para: '¶',
  emsp: '\u2003',
  ensp: '\u2002',
  thinsp: '\u2009',
  shy: '',
  copy: '©',
  reg: '®',
  trade: '™',
  times: '×',
  divide: '÷',
  plusmn: '±',
  deg: '°',
  euro: '€',
  pound: '£',
  yen: '¥',
  cent: '¢',
  iexcl: '¡',
  iquest: '¿',
  frac12: '½',
  frac14: '¼',
  frac34: '¾',
  larr: '←',
  rarr: '→',
  uarr: '↑',
  darr: '↓',
}

const BLOCK_TAGS = new Set([
  'p',
  'div',
  'br',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'tr',
  'blockquote',
  'section',
  'article',
  'hr',
  'pre',
  'dd',
  'dt',
  'figcaption',
  'header',
  'footer',
  'nav',
  'aside',
  'main',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'ul',
  'ol',
  'dl',
  'figure',
  'address',
])

const EDGE_WS_RE =
  /^[ \t\f\v\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]+|[ \t\f\v\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]+$/g

const ANY_WS_RE = /[\s\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]+/g

const ENTITY_RE = /&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]+);/g

const COMMENT_RE = /<!--[\s\S]*?-->/g

/** 不出现在正文里的块：script/style/head/rt/rp（header 等标签保留） */
const IGNORED_BLOCKS_RE = /<(script|style|head|rt|rp)(?:\s[^>]*)?>[\s\S]*?<\/\1\s*>/gi

const TAG_RE = /<\/?([a-zA-Z][a-zA-Z0-9:-]*)(?:\s(?:"[^"]*"|'[^']*'|[^>"'])*)?\/?>/g

const XML_DECL_OR_DOCTYPE_RE = /<(?:!DOCTYPE|\?xml)[^>]*>/gi

const HEADING_RE = /<h([1-3])(?:\s[^>]*)?>([\s\S]*?)<\/h\1\s*>/gi

const TITLE_RE = /<title(?:\s[^>]*)?>([\s\S]*?)<\/title\s*>/i

/** 解码 HTML/XML 实体：数字实体（十进制 + 十六进制）与常用命名实体，未知实体原样保留 */
export function decodeEntities(text: string): string {
  if (!text.includes('&')) {
    return text
  }
  return text.replace(ENTITY_RE, (full, body: string) => {
    if (body.charCodeAt(0) === 35 /* '#' */) {
      const code =
        body.charCodeAt(1) === 120 || body.charCodeAt(1) === 88
          ? Number.parseInt(body.slice(2), 16)
          : Number.parseInt(body.slice(1), 10)
      if (
        Number.isFinite(code) &&
        code >= 0 &&
        code <= 0x10ffff &&
        (code < 0xd800 || code > 0xdfff)
      ) {
        return String.fromCodePoint(code)
      }
      return full
    }
    const mapped = NAMED_ENTITIES[body] ?? NAMED_ENTITIES[body.toLowerCase()]
    return mapped !== undefined ? mapped : full
  })
}

/** 去掉单行首尾空白（含全角空格 U+3000、不换行空格 U+00A0 等） */
export function trimNovelLine(line: string): string {
  return line.replace(EDGE_WS_RE, '')
}

/** 任意连续空白合并为单个普通空格并去首尾空白 */
function collapseInlineSpace(text: string): string {
  return text.replace(ANY_WS_RE, ' ').trim()
}

/** 规范化正文：统一换行、每行去首尾空白、丢掉空行（一段一行） */
function normalizeLines(text: string): string {
  if (!text) {
    return ''
  }
  const lines = text
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .split('\n')
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const cleaned = trimNovelLine(lines[i])
    if (cleaned.length > 0) {
      out.push(cleaned)
    }
  }
  return out.join('\n')
}

function tagLocalName(rawTag: string): string {
  const colon = rawTag.lastIndexOf(':')
  return (colon >= 0 ? rawTag.slice(colon + 1) : rawTag).toLowerCase()
}

/**
 * HTML/XHTML → 规范化纯文本（html.ts 的 htmlToText）：
 * 去注释与 script/style/head/rt/rp 块，块级标签转换行，其余标签剥离，最后解码实体。
 */
export function stripHtml(html: string): string {
  if (!html) {
    return ''
  }
  const stripped = html
    .replace(COMMENT_RE, '')
    .replace(IGNORED_BLOCKS_RE, '')
    .replace(XML_DECL_OR_DOCTYPE_RE, '')
    .replace(TAG_RE, (_full, rawTag: string) => (BLOCK_TAGS.has(tagLocalName(rawTag)) ? '\n' : ''))

  return normalizeLines(decodeEntities(stripped))
}

/** 单行清洗：去注释、剔掉拼音注音 rt/rp、行内标签换成空格 */
function cleanInlineHtml(fragment: string): string {
  const withoutRuby = fragment
    .replace(COMMENT_RE, '')
    .replace(/<(rt|rp)(?:\s[^>]*)?>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(TAG_RE, ' ')
  return collapseInlineSpace(decodeEntities(withoutRuby))
}

/** 第一个非空 h1～h3 的纯文本，用作章节标题 */
function firstHeading(html: string): string {
  if (!html) {
    return ''
  }
  const cleaned = html.replace(COMMENT_RE, '').replace(IGNORED_BLOCKS_RE, '')
  const re = new RegExp(HEADING_RE.source, 'gi')
  let match: RegExpExecArray | null
  while ((match = re.exec(cleaned)) !== null) {
    const text = cleanInlineHtml(match[2])
    if (text) {
      return text
    }
  }
  return ''
}

/** `<title>` 的纯文本 */
function htmlTitle(html: string): string {
  if (!html) {
    return ''
  }
  const match = html.replace(COMMENT_RE, '').match(TITLE_RE)
  if (!match) {
    return ''
  }
  return cleanInlineHtml(match[1])
}

// ---------- 编码（encoding.ts 简化版） ----------

function countReplacements(text: string): number {
  let n = 0
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 0xfffd) {
      n++
    }
  }
  return n
}

/**
 * 字节 → 文本。BOM 优先（UTF-8 / UTF-16LE / UTF-16BE），其次 UTF-8 严格解码，
 * 失败回退 TextDecoder('gbk')（GBK/GB2312 小说常见），再失败回退非 fatal 的 UTF-8。
 * 对齐源 encoding.ts 的择优思路：替换符更少者胜，运行环境不认 gbk 时退到 UTF-8。
 */
export function decodeText(bytes: Uint8Array): string {
  if (bytes.length === 0) {
    return ''
  }

  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3))
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    // 不是合法 UTF-8，继续按中文编码猜
  }

  try {
    const gbk = new TextDecoder('gbk').decode(bytes)
    if (!gbk.includes('\uFFFD')) {
      return gbk
    }
    const loose = new TextDecoder('utf-8').decode(bytes)
    return countReplacements(gbk) <= countReplacements(loose) ? gbk : loose
  } catch {
    // 运行环境不支持 gbk
  }

  return new TextDecoder('utf-8').decode(bytes)
}

// ---------- 章节识别（chapters.ts） ----------

const SENTENCE_END_RE = /(?:[。！？…?!]|\.{3})$/

const NUM_CHARS = '0-9０-９零〇一二两兩三四五六七八九十百千万萬'

/** 卷标题：第X卷/部/篇，或 卷X */
const VOLUME_RE_1 = new RegExp(`^第[${NUM_CHARS}]+[卷部篇]`)
const VOLUME_RE_2 = new RegExp(`^卷[${NUM_CHARS}]+`)

/** 章节标题：第X章/回/节/集/话/幕 */
const CHAPTER_RE_CN = new RegExp(`^第[${NUM_CHARS}]+[章回节節集话話幕]`)

/** 英文章节标题：Chapter 1 / CHAPTER IV / chapter 3.2 */
const CHAPTER_RE_EN = /^chapter\s*[0-9IVXLC]+(?=$|[\s:：.\-—·,，(（【[])/i

/** 特殊章节词：后跟行尾、分隔符、或数字/篇/之，防止“序言中他说……”误判 */
const CHAPTER_RE_SPECIAL = new RegExp(
  `^(?:序章|序言|序幕|序|楔子|引子|引言|前言|尾声|尾聲|后记|後記|终章|終章|番外|外传|外傳|完本感言)(?=$|[\\s:：·—\\-、.，,(（【\\[《\\u3000]|[${NUM_CHARS}篇之])`
)

/** 独立成行的纯数字标题：12 / 007（只认阿拉伯数字，避免把“一”“二”这类正文短句误判成章） */
const TITLE_NUM_RE = /^[0-9０-９]{1,4}$/

/** 数字加分隔符的标题行：1. 起风 / 02、雨后 */
const TITLE_NUM_DOT_RE = /^[0-9０-９]{1,3}[.、．]\s*(?![0-9])[^\s。，,！!？?]{1,20}$/

/** markdown 井号标题（.md 与部分 EPUB 标题页） */
const MARKDOWN_HEADING_RE = /^#{1,6}[ \t]+(\S[^\n]{0,38})$/

function markdownHeadingTitle(line: string): string {
  const match = line.match(MARKDOWN_HEADING_RE)
  return match ? trimNovelLine(match[1]) : ''
}

/** 判断单行是否为章节标题 / 卷标题（含 markdown 井号写法） */
export function isChapterHeading(line: string): 'chapter' | 'volume' | null {
  const raw = trimNovelLine(line)
  if (raw.length === 0 || raw.length > 40) {
    return null
  }
  if (SENTENCE_END_RE.test(raw)) {
    return null
  }

  const md = markdownHeadingTitle(raw)
  if (md) {
    // markdown 井号标题是显式结构标记：一律成章（卷写法除外）
    if (md.length > 40 || SENTENCE_END_RE.test(md)) {
      return null
    }
    if (VOLUME_RE_1.test(md) || VOLUME_RE_2.test(md)) {
      return 'volume'
    }
    return 'chapter'
  }

  const s = raw

  if (VOLUME_RE_1.test(s) || VOLUME_RE_2.test(s)) {
    return 'volume'
  }
  if (
    CHAPTER_RE_CN.test(s) ||
    CHAPTER_RE_EN.test(s) ||
    CHAPTER_RE_SPECIAL.test(s) ||
    TITLE_NUM_RE.test(s) ||
    TITLE_NUM_DOT_RE.test(s)
  ) {
    return 'chapter'
  }
  return null
}

/** 字数 = 非空白字符数（JS 的 \s 覆盖半角/全角/不换行空格） */
export function countWords(text: string): number {
  return text.replace(/\s+/g, '').length
}

function makeChapter(title: string, text: string): NovelChapter {
  const body = normalizeLines(text)
  const cleanTitle = collapseInlineSpace(title.replace(/^#{1,6}[ \t]+/, ''))
  return { title: cleanTitle || '（未命名章节）', text: body, words: countWords(body) }
}

/**
 * 纯文本 → 章节列表（chapters.ts 的 splitTextIntoChapters，切分口径按本项目调整）：
 * - 标题行独立成界；第一个标题之前的内容作为「（开头）」
 * - 卷标题只在自身带 ≥200 字正文时成章，否则仅作为分隔不产出空章
 * - 一个标题都没命中 → 按空行分段聚合为单章「全文」
 * - titleHint（通常是书名）与首行一致时剔除该行，避免书名混进正文
 */
export function splitChapters(text: string, titleHint?: string): NovelChapter[] {
  const normalized = normalizeLines(text)
  if (!normalized) {
    return []
  }

  let lines = normalized.split('\n')
  const hint = titleHint ? collapseInlineSpace(titleHint) : ''
  if (hint && lines.length > 1 && collapseInlineSpace(lines[0]) === hint) {
    lines = lines.slice(1)
  }

  const headings: Array<{ index: number; kind: 'chapter' | 'volume' }> = []
  for (let i = 0; i < lines.length; i++) {
    const kind = isChapterHeading(lines[i])
    if (kind) {
      headings.push({ index: i, kind })
    }
  }

  if (headings.length === 0) {
    return [makeChapter('全文', lines.join('\n'))]
  }

  const chapters: NovelChapter[] = []
  if (headings[0].index > 0) {
    const preface = lines.slice(0, headings[0].index).join('\n')
    if (preface.trim()) {
      chapters.push(makeChapter('（开头）', preface))
    }
  }

  for (let i = 0; i < headings.length; i++) {
    const h = headings[i]
    const nextIndex = i + 1 < headings.length ? headings[i + 1].index : lines.length
    const title = lines[h.index]
    const body = lines.slice(h.index + 1, nextIndex).join('\n')
    if (h.kind === 'volume') {
      if (body.length >= 200) {
        chapters.push(makeChapter(title, body))
      }
      continue
    }
    if (body.length > 0) {
      chapters.push(makeChapter(title, body))
    }
  }

  if (chapters.length === 0) {
    return [makeChapter('全文', normalized)]
  }
  return chapters
}

// ---------- 格式探测（detect.ts） ----------

const SNIFF_PREFIX_BYTES = 4096

function extensionOf(name: string): string {
  const lower = name.replace(/\\/g, '/').toLowerCase()
  const slash = lower.lastIndexOf('/')
  const dot = lower.lastIndexOf('.')
  if (dot <= slash) {
    return ''
  }
  return lower.slice(dot)
}

/** 文件名去掉目录与扩展名后的书名兜底 */
export function fileBaseName(fileName: string): string {
  const normalized = fileName.replace(/\\/g, '/')
  const base = normalized.slice(normalized.lastIndexOf('/') + 1)
  const dot = base.lastIndexOf('.')
  const name = dot > 0 ? base.slice(0, dot) : base
  return name.trim() || '未命名小说'
}

/** 读头部 ASCII 预览：跳过 BOM 与 0 字节（兼容无 BOM 的 UTF-16） */
function readAsciiPrefix(bytes: Uint8Array): string {
  const limit = Math.min(bytes.length, SNIFF_PREFIX_BYTES)
  if (limit === 0) {
    return ''
  }
  if (limit >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3, limit))
  }
  let out = ''
  for (let i = 0; i < limit; i++) {
    const b = bytes[i]
    if (b !== 0) {
      out += String.fromCharCode(b)
    }
  }
  return out
}

/** 头部像不像 HTML：doctype/html 标签，或标签密度足够 */
function looksLikeHtml(prefix: string): boolean {
  const head = prefix.trimStart().slice(0, 2048)
  if (!head) {
    return false
  }
  if (/^<!doctype\s+html\b/i.test(head) || /<html(?:\s|>)/i.test(head)) {
    return true
  }
  const tags = head.replace(COMMENT_RE, '').match(/<[a-zA-Z][^>]*>/g)
  if (!tags || tags.length < 5) {
    return false
  }
  return /<\/(?:p|div|h[1-6]|body|html|article|section)>/i.test(head)
}

/**
 * 探测格式：ZIP 魔数（PK\x03\x04）一律按 epub；其次扩展名；最后嗅探 HTML 标签密度。
 * docx/zip 等其它 ZIP 容器同样返回 epub，交给 parseEpub 抛“找不到 OPF”的中文错误。
 * 识别不出来返回 null。
 */
export function detectFormat(name: string, bytes: Uint8Array): NovelFormat | null {
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  ) {
    return 'epub'
  }

  switch (extensionOf(name)) {
    case '.epub':
      return 'epub'
    case '.txt':
      return 'txt'
    case '.md':
    case '.markdown':
      return 'md'
    case '.html':
    case '.htm':
    case '.xhtml':
      return 'html'
    default:
      break
  }

  if (looksLikeHtml(readAsciiPrefix(bytes))) {
    return 'html'
  }
  return null
}

// ---------- 轻量 XML / 路径辅助（xml.ts） ----------

const ATTR_RE = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

/** 解析标签属性：同时保留原名、小写名与去命名空间前缀的名 */
function parseXmlAttrs(attrStr: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const re = new RegExp(ATTR_RE.source, 'g')
  let match: RegExpExecArray | null
  while ((match = re.exec(attrStr)) !== null) {
    const rawKey = match[1]
    const value = decodeEntities(match[2] ?? match[3] ?? '')
    attrs[rawKey] = value
    const lower = rawKey.toLowerCase()
    if (!(lower in attrs)) {
      attrs[lower] = value
    }
    const colon = lower.lastIndexOf(':')
    if (colon >= 0) {
      const local = lower.slice(colon + 1)
      if (!(local in attrs)) {
        attrs[local] = value
      }
    }
  }
  return attrs
}

function safeDecodeUri(value: string): string {
  if (!value.includes('%')) {
    return value
  }
  try {
    return decodeURIComponent(value)
  } catch {
    // 非法百分号序列，原样使用
  }
  return value
}

/** 分离 href 的路径与 #fragment，顺带去掉 ?query */
function splitHref(href: string): string {
  const trimmed = href.trim()
  const hashIdx = trimmed.indexOf('#')
  let pathPart = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed
  const queryIdx = pathPart.indexOf('?')
  if (queryIdx >= 0) {
    pathPart = pathPart.slice(0, queryIdx)
  }
  return pathPart
}

function normalizeZipPath(path: string): string {
  const parts = path.replace(/\\/g, '/').split('/')
  const stack: string[] = []
  for (const part of parts) {
    if (!part || part === '.') {
      continue
    }
    if (part === '..') {
      stack.pop()
    } else {
      stack.push(part)
    }
  }
  return stack.join('/')
}

/** 相对 baseDir 解析 href（URL 解码 + `../` 归一化；绝对路径按包内根算） */
function resolveRelativePath(baseDir: string, href: string): string {
  const decoded = safeDecodeUri(href.replace(/\\/g, '/'))
  if (decoded.startsWith('/')) {
    return normalizeZipPath(decoded.slice(1))
  }
  const combined = baseDir ? `${baseDir}/${decoded}` : decoded
  return normalizeZipPath(combined)
}

function dirnameOf(path: string): string {
  const normalized = normalizeZipPath(path)
  const idx = normalized.lastIndexOf('/')
  return idx >= 0 ? normalized.slice(0, idx) : ''
}

// ---------- ZIP：自写中央目录遍历 + DecompressionStream ----------

const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50
const ZIP64_EOCD_SIGNATURE = 0x06064b50
const ZIP64_EXTRA_ID = 0x0001
const EOCD_MIN_SIZE = 22
const ZIP_COMMENT_MAX = 65_535
const ZIP_MAX_ENTRIES = 200_000
const UINT32_MAX = 0xffffffff
const UINT16_MAX = 0xffff

type ZipEntry = {
  name: string
  method: number
  compressedSize: number
  localOffset: number
}

/** 当前运行环境是否具备 deflate-raw 解压能力 */
export function hasInflateSupport(): boolean {
  return typeof DecompressionStream === 'function'
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('当前运行环境缺少 DecompressionStream，无法解压 EPUB 中的压缩内容')
  }
  const source = new ReadableStream({
    start(controller) {
      controller.enqueue(data)
      controller.close()
    },
  })
  const buffer = await new Response(
    source.pipeThrough(new DecompressionStream('deflate-raw'))
  ).arrayBuffer()
  return new Uint8Array(buffer)
}

function findEocd(view: DataView, size: number): number {
  const lowest = Math.max(0, size - ZIP_COMMENT_MAX - EOCD_MIN_SIZE)
  for (let i = size - EOCD_MIN_SIZE; i >= lowest; i--) {
    if (view.getUint32(i, true) === EOCD_SIGNATURE) {
      return i
    }
  }
  return -1
}

/** 读 ZIP64 EOCD（存在时覆盖条目数与中央目录偏移） */
function readZip64Eocd(
  view: DataView,
  size: number,
  eocd: number
): { count: number; cdOffset: number } | null {
  const locatorAt = eocd - 20
  if (locatorAt < 0 || view.getUint32(locatorAt, true) !== ZIP64_LOCATOR_SIGNATURE) {
    return null
  }
  const low = view.getUint32(locatorAt + 8, true)
  const high = view.getUint32(locatorAt + 12, true)
  if (high !== 0 || low + 56 > size || view.getUint32(low, true) !== ZIP64_EOCD_SIGNATURE) {
    return null
  }
  return {
    count: Number(view.getBigUint64(low + 32, true)),
    cdOffset: Number(view.getBigUint64(low + 48, true)),
  }
}

/** 从条目的 extra 字段里按 ZIP64 规范顺序补齐 64 位尺寸与偏移 */
function readZip64Extra(
  view: DataView,
  extraStart: number,
  extraLen: number,
  needSizes: boolean,
  needOffset: boolean
): { compressedSize?: number; uncompressedSize?: number; localOffset?: number } {
  const out: { compressedSize?: number; uncompressedSize?: number; localOffset?: number } = {}
  let p = extraStart
  const end = extraStart + extraLen
  while (p + 4 <= end) {
    const id = view.getUint16(p, true)
    const len = view.getUint16(p + 2, true)
    const body = p + 4
    if (id === ZIP64_EXTRA_ID && body + len <= end) {
      let at = body
      if (needSizes) {
        out.uncompressedSize = Number(view.getBigUint64(at, true))
        at += 8
        out.compressedSize = Number(view.getBigUint64(at, true))
        at += 8
      }
      if (needOffset && at + 8 <= end) {
        out.localOffset = Number(view.getBigUint64(at, true))
      }
      return out
    }
    p = body + len
  }
  return out
}

function corrupt(message: string): Error {
  return new Error(`ZIP 压缩包已损坏，无法解压（${message}）`)
}

/** 遍历中央目录得到条目表（不校验 CRC：EPUB 正文以能解出文本为准） */
function readCentralEntries(bytes: Uint8Array, view: DataView): ZipEntry[] {
  const size = bytes.length
  if (size < EOCD_MIN_SIZE) {
    throw corrupt('文件过小')
  }

  const eocd = findEocd(view, size)
  if (eocd < 0) {
    throw corrupt('缺少中央目录结束标记')
  }

  let count = view.getUint16(eocd + 10, true)
  let cdOffset = view.getUint32(eocd + 16, true)
  if (count === UINT16_MAX || cdOffset === UINT32_MAX) {
    const z64 = readZip64Eocd(view, size, eocd)
    if (z64) {
      count = z64.count
      cdOffset = z64.cdOffset
    }
  }
  if (count === 0 || count > ZIP_MAX_ENTRIES) {
    throw corrupt('条目数量异常')
  }
  if (cdOffset + 46 > size) {
    throw corrupt('中央目录偏移越界')
  }

  const entries: ZipEntry[] = []
  let cursor = cdOffset
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > size || view.getUint32(cursor, true) !== CENTRAL_SIGNATURE) {
      throw corrupt('中央目录条目错位')
    }
    const method = view.getUint16(cursor + 10, true)
    let compressedSize = view.getUint32(cursor + 20, true)
    const sizesTruncated =
      compressedSize === UINT32_MAX || view.getUint32(cursor + 24, true) === UINT32_MAX
    const nameLen = view.getUint16(cursor + 28, true)
    const extraLen = view.getUint16(cursor + 30, true)
    const commentLen = view.getUint16(cursor + 32, true)
    let localOffset = view.getUint32(cursor + 42, true)

    const nameStart = cursor + 46
    const extraStart = nameStart + nameLen
    if (extraStart + extraLen + commentLen > size) {
      throw corrupt('条目名称越界')
    }

    if (sizesTruncated || localOffset === UINT32_MAX) {
      const z64 = readZip64Extra(
        view,
        extraStart,
        extraLen,
        sizesTruncated,
        localOffset === UINT32_MAX
      )
      if (z64.compressedSize !== undefined) {
        compressedSize = z64.compressedSize
      }
      if (z64.localOffset !== undefined) {
        localOffset = z64.localOffset
      }
    }

    // EPUB 规范要求文件名用 UTF-8；这里统一宽松解码，坏字节退化为替换符而不中断整包
    const name = new TextDecoder('utf-8').decode(bytes.subarray(nameStart, extraStart))
    entries.push({ name, method, compressedSize, localOffset })
    cursor = extraStart + extraLen + commentLen
  }
  return entries
}

/** 按条目定位本地文件头，取原始压缩数据并解压；未知压缩方式返回 null 跳过 */
async function readEntryData(
  bytes: Uint8Array,
  view: DataView,
  entry: ZipEntry
): Promise<Uint8Array | null> {
  const off = entry.localOffset
  if (off < 0 || off + 30 > bytes.length || view.getUint32(off, true) !== LOCAL_SIGNATURE) {
    throw corrupt('本地文件头缺失')
  }
  const nameLen = view.getUint16(off + 26, true)
  const extraLen = view.getUint16(off + 28, true)
  const start = off + 30 + nameLen + extraLen
  const end = start + entry.compressedSize
  if (start > bytes.length || end > bytes.length) {
    throw corrupt('条目数据越界')
  }

  const raw = bytes.subarray(start, end)
  if (entry.method === 0) {
    return raw
  }
  if (entry.method === 8) {
    return inflateRaw(raw)
  }
  return null
}

const SKIP_EPUB_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.bmp',
  '.ico',
  '.tif',
  '.tiff',
  '.avif',
  '.psd',
  '.svg',
  '.ttf',
  '.otf',
  '.woff',
  '.woff2',
  '.eot',
  '.mp3',
  '.mp4',
  '.m4a',
  '.m4v',
  '.ogg',
  '.oga',
  '.ogv',
  '.wav',
  '.flac',
  '.webm',
  '.mov',
  '.avi',
  '.mkv',
  '.aac',
  '.css',
  '.js',
  '.map',
  '.swf',
  '.pdf',
])

function getExtLower(path: string): string {
  const slash = path.lastIndexOf('/')
  const dot = path.lastIndexOf('.')
  if (dot <= slash) {
    return ''
  }
  return path.slice(dot).toLowerCase()
}

/** EPUB 解压白名单：跳过图片/字体/音视频/样式脚本，省下大书的内存 */
function shouldExtractEpubFile(name: string): boolean {
  if (!name || name.endsWith('/')) {
    return false
  }
  const ext = getExtLower(name)
  return !ext || !SKIP_EPUB_EXTENSIONS.has(ext)
}

async function readZipEntries(
  bytes: Uint8Array,
  accept?: (name: string) => boolean
): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const entries = readCentralEntries(bytes, view)
  const out = new Map<string, Uint8Array>()
  for (const entry of entries) {
    if (entry.name.endsWith('/')) {
      continue
    }
    const norm = normalizeZipPath(entry.name)
    if (!norm) {
      continue
    }
    if (accept && !accept(norm)) {
      continue
    }
    const data = await readEntryData(bytes, view, entry)
    if (data && !out.has(norm)) {
      out.set(norm, data)
    }
  }
  return out
}

/**
 * 解压 ZIP 全部条目（stored + deflate，其余压缩方式跳过）。
 * 供测试断言与后续 docx 扩展复用；坏包抛中文错误。
 */
export async function unzipEntries(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  return readZipEntries(bytes)
}

type ZipLookup = {
  get: (path: string) => Uint8Array | undefined
  paths: string[]
}

/** 精确路径优先、整包小写兜底的包内查找器 */
function createZipLookup(files: Map<string, Uint8Array>): ZipLookup {
  let lower: Map<string, Uint8Array> | null = null
  return {
    get(path: string): Uint8Array | undefined {
      const norm = normalizeZipPath(path)
      const exact = files.get(norm)
      if (exact) {
        return exact
      }
      if (!lower) {
        lower = new Map<string, Uint8Array>()
        for (const [key, value] of files) {
          const low = key.toLowerCase()
          if (!lower.has(low)) {
            lower.set(low, value)
          }
        }
      }
      return lower.get(norm.toLowerCase())
    },
    paths: [...files.keys()],
  }
}

/** META-INF/container.xml → OPF 路径；缺失时兜底找 .opf */
function findOpfPath(lookup: ZipLookup): string {
  const containerBytes = lookup.get('META-INF/container.xml')
  if (containerBytes) {
    const xml = decodeText(containerBytes).replace(COMMENT_RE, '')
    const rootfileRe = /<(?:[a-zA-Z0-9_-]+:)?rootfile\b([^>]*?)\/?>/gi
    let match: RegExpExecArray | null
    while ((match = rootfileRe.exec(xml)) !== null) {
      const fullPath = parseXmlAttrs(match[1])['full-path']
      if (fullPath) {
        return resolveRelativePath('', fullPath)
      }
    }
  }
  const fallback = lookup.paths.find((p) => p.toLowerCase().endsWith('.opf'))
  if (!fallback) {
    throw new Error('EPUB 里找不到内容清单（OPF）')
  }
  return fallback
}

type ManifestItem = {
  id: string
  path: string
  mediaType: string
}

function isHtmlManifestItem(item: ManifestItem): boolean {
  const mt = item.mediaType.toLowerCase()
  if (mt === 'application/xhtml+xml' || mt === 'text/html' || mt === 'application/x-dtbook+xml') {
    return true
  }
  if (mt.startsWith('image/') || mt.startsWith('audio/') || mt.startsWith('video/')) {
    return false
  }
  if (!mt) {
    const ext = getExtLower(item.path)
    return ext === '.xhtml' || ext === '.html' || ext === '.htm' || ext === '.xhtm'
  }
  return false
}

/** OPF metadata 里的 dc:title 纯文本 */
function extractOpfTitle(opfXml: string): string {
  const metaMatch = opfXml.match(
    /<(?:[a-zA-Z0-9_-]+:)?metadata\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?metadata\s*>/i
  )
  const metaXml = metaMatch ? metaMatch[1] : opfXml
  const titleMatch = metaXml.match(
    /<(?:[a-zA-Z0-9_-]+:)?title\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?title\s*>/i
  )
  return titleMatch ? cleanInlineHtml(titleMatch[1]) : ''
}

// ---------- 多段 HTML 细分（parts.ts） ----------

/** 标题文字出现在正文前 200 字内时移除该行，避免标题与首行重复 */
function removeHeadingFromTop(text: string, heading: string): string {
  const normHeading = collapseInlineSpace(heading)
  if (!normHeading) {
    return text
  }
  const lines = text.split('\n')
  let offset = 0
  for (let i = 0; i < lines.length && offset < 200; i++) {
    const line = lines[i]
    if (collapseInlineSpace(line) === normHeading) {
      lines.splice(i, 1)
      return lines.join('\n')
    }
    offset += line.length + 1
  }
  return text
}

/** 若干 HTML 片段 → 章节列表：段内 ≥2 个标题则二次细分，否则整段一章 */
function chaptersFromHtmlParts(parts: Array<{ html: string; titleHint?: string }>): NovelChapter[] {
  const chapters: NovelChapter[] = []

  for (const part of parts) {
    const rawText = stripHtml(part.html)
    if (!rawText) {
      continue
    }

    const lines = rawText.split('\n')
    let headingCount = 0
    for (let i = 0; i < lines.length; i++) {
      if (isChapterHeading(lines[i]) === 'chapter') {
        headingCount++
        if (headingCount >= 2) {
          break
        }
      }
    }

    if (headingCount >= 2) {
      const sub = splitChapters(rawText, part.titleHint)
      for (let i = 0; i < sub.length; i++) {
        const ch = sub[i]
        // 首个标题前的内容并入上一章；没有上一章则保留为「（开头）」
        if (i === 0 && ch.title === '（开头）' && chapters.length > 0) {
          const prev = chapters[chapters.length - 1]
          const merged = `${prev.text}\n${ch.text}`
          prev.text = merged
          prev.words = countWords(merged)
          continue
        }
        chapters.push(ch)
      }
      continue
    }

    const heading = firstHeading(part.html)
    const bodyText = heading ? removeHeadingFromTop(rawText, heading) : rawText
    if (!bodyText) {
      continue
    }

    const hint = part.titleHint ? collapseInlineSpace(part.titleHint) : ''
    const title = heading || hint || `第 ${chapters.length + 1} 部分`
    chapters.push(makeChapter(title, bodyText))
  }

  return chapters
}

// ---------- 收尾与上限 ----------

function assembleNovel(title: string, chapters: NovelChapter[], format: NovelFormat): ParsedNovel {
  const kept: NovelChapter[] = []
  let budget = NOVEL_MAX_TOTAL_CHARS
  let truncated = false

  for (const ch of chapters) {
    if (!ch.text) {
      continue
    }
    if (kept.length >= NOVEL_MAX_CHAPTERS) {
      truncated = true
      break
    }
    if (ch.text.length <= budget) {
      kept.push(ch)
      budget -= ch.text.length
      continue
    }
    truncated = true
    if (budget > 0) {
      kept.push(makeChapter(ch.title, ch.text.slice(0, budget)))
    }
    break
  }

  if (kept.length === 0) {
    throw new Error('没有读到正文')
  }

  const totalWords = kept.reduce((sum, ch) => sum + ch.words, 0)
  const novel: ParsedNovel = {
    title: title.trim() || '未命名小说',
    chapters: kept,
    totalWords,
    format,
  }
  if (truncated) {
    novel.truncated = true
  }
  return novel
}

// ---------- EPUB ----------

async function parseEpubWithTitle(bytes: Uint8Array, fallbackTitle: string): Promise<ParsedNovel> {
  if (bytes.length === 0) {
    throw new Error('EPUB 文件是空的，无法解析')
  }

  const files = await readZipEntries(bytes, shouldExtractEpubFile).catch(
    (error: unknown): never => {
      const message = error instanceof Error ? error.message : String(error)
      if (message.includes('DecompressionStream')) {
        throw error
      }
      throw new Error('EPUB 压缩包已损坏，无法解压')
    }
  )
  if (files.size === 0) {
    throw new Error('EPUB 压缩包已损坏，无法解压')
  }

  const lookup = createZipLookup(files)
  const opfPath = findOpfPath(lookup)
  const opfBytes = lookup.get(opfPath)
  if (!opfBytes) {
    throw new Error('EPUB 里找不到内容清单（OPF）')
  }

  const opfDir = dirnameOf(opfPath)
  const opfXml = decodeText(opfBytes).replace(COMMENT_RE, '')
  const bookTitle = extractOpfTitle(opfXml) || fallbackTitle

  const manifestById = new Map<string, ManifestItem>()
  const itemRe = /<(?:[a-zA-Z0-9_-]+:)?item\b([^>]*?)\/?>/gi
  let match: RegExpExecArray | null
  while ((match = itemRe.exec(opfXml)) !== null) {
    const attrs = parseXmlAttrs(match[1])
    const id = attrs['id']
    const href = attrs['href']
    if (!id || !href) {
      continue
    }
    const item: ManifestItem = {
      id,
      path: resolveRelativePath(opfDir, splitHref(href)),
      mediaType: attrs['media-type'] ?? '',
    }
    if (!manifestById.has(id)) {
      manifestById.set(id, item)
    }
  }

  const spineMatch = opfXml.match(
    /<(?:[a-zA-Z0-9_-]+:)?spine\b([^>]*)>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?spine\s*>/i
  )
  if (!spineMatch) {
    throw new Error('EPUB 的 OPF 里缺少阅读顺序（spine）')
  }

  const spineItems: ManifestItem[] = []
  const itemrefRe = /<(?:[a-zA-Z0-9_-]+:)?itemref\b([^>]*?)\/?>/gi
  while ((match = itemrefRe.exec(spineMatch[2])) !== null) {
    const idref = parseXmlAttrs(match[1])['idref']
    if (!idref) {
      continue
    }
    const item = manifestById.get(idref)
    if (!item || !isHtmlManifestItem(item)) {
      continue
    }
    spineItems.push(item)
  }
  if (spineItems.length === 0) {
    throw new Error('EPUB 的 OPF 里没有可读取的正文文件')
  }

  const parts: Array<{ html: string; titleHint?: string }> = []
  for (const item of spineItems) {
    const data = lookup.get(item.path)
    if (!data) {
      continue
    }
    const html = decodeText(data)
    if (!html.trim()) {
      continue
    }
    parts.push({ html, titleHint: htmlTitle(html) || undefined })
  }
  if (parts.length === 0) {
    throw new Error('EPUB 里没有读到正文，可能全是被加密或不支持的章节文件')
  }

  const chapters = chaptersFromHtmlParts(parts)
  if (chapters.length === 0) {
    throw new Error('EPUB 里没有读到正文')
  }

  return assembleNovel(bookTitle, chapters, 'epub')
}

/** 解析 EPUB 字节流：container.xml → OPF → spine 顺序 → stripHtml → splitChapters 细化 */
export async function parseEpub(bytes: Uint8Array): Promise<ParsedNovel> {
  return parseEpubWithTitle(bytes, '未命名小说')
}

// ---------- 总入口 ----------

/**
 * 解析小说文件（txt / md / html / epub）。
 * 超过 32MB 抛中文错误；章节数与总字符超限截断并置 `truncated`。
 */
export async function parseNovelFile(name: string, bytes: Uint8Array): Promise<ParsedNovel> {
  if (bytes.length > NOVEL_MAX_FILE_BYTES) {
    throw new Error(
      `小说文件超过 ${Math.floor(NOVEL_MAX_FILE_BYTES / (1024 * 1024))}MB 上限，请先拆分或精简后再导入`
    )
  }

  const format = detectFormat(name, bytes)
  if (!format) {
    throw new Error('不支持的小说文件格式，请选择 txt / md / html / epub 文件')
  }

  const base = fileBaseName(name)
  if (format === 'epub') {
    return parseEpubWithTitle(bytes, base)
  }

  const rawText = decodeText(bytes)
  if (!rawText.trim()) {
    throw new Error('没有读到正文，文件可能是空的或全是标记')
  }

  if (format === 'html') {
    const title = htmlTitle(rawText) || firstHeading(rawText) || base
    const text = stripHtml(rawText)
    if (!text.trim()) {
      throw new Error('没有读到正文，文件可能是空的或全是标记')
    }
    return assembleNovel(title, splitChapters(text, title === base ? undefined : title), 'html')
  }

  return assembleNovel(base, splitChapters(rawText, base), format)
}
