/**
 * GenUI：模型用一段 JSON 描述界面，客户端用白名单组件原生渲染。
 * 语法参考 dsh-genui（https://github.com/omdsh-dev/dsh-genui）的声明式组件树，
 * 这里保留浏览器里最常用的一组块，并兼容 dsh-genui 的常见字段名（content / pairs /
 * headers / items 等），所有内容都是纯文本，不执行任意 HTML。
 *
 * 安全边界：链接与图片只接受 http(s)；mermaid 走既有的 strict + DOMPurify 渲染；
 * 色块只接受 #hex 与 var(--…)，避免把 CSS 注入带进界面。
 */

export type GenuiTone = 'info' | 'success' | 'warn' | 'error' | 'neutral'

export type GenuiStepState = 'done' | 'active' | 'pending'

export type GenuiBlock =
  | { type: 'heading'; text: string }
  | { type: 'text'; text: string }
  | { type: 'divider'; label?: string }
  | { type: 'badge'; text: string; tone?: GenuiTone }
  | { type: 'callout'; tone?: GenuiTone; title?: string; text: string }
  | { type: 'list'; items: string[] }
  | { type: 'keyValue'; items: { key: string; value: string }[] }
  | { type: 'stat'; label: string; value: string; delta?: string; hint?: string }
  | { type: 'progress'; label: string; value: number; hint?: string }
  | { type: 'rating'; label?: string; value: number; max?: number }
  | { type: 'code'; text: string; lang?: string }
  | { type: 'table'; caption?: string; columns: string[]; rows: string[][] }
  | {
      type: 'chart'
      kind: 'line' | 'bar' | 'donut'
      caption?: string
      labels: string[]
      series: { name: string; data: number[] }[]
    }
  | {
      type: 'steps'
      steps: { title: string; desc?: string; state?: GenuiStepState }[]
      current?: number
    }
  | { type: 'timeline'; items: { title: string; desc?: string; time?: string }[] }
  | { type: 'quote'; text: string; author?: string }
  | { type: 'chips'; items: { label: string; tone?: GenuiTone }[] }
  | { type: 'link'; label: string; href: string }
  | { type: 'image'; src: string; alt?: string; caption?: string }
  | { type: 'mermaid'; code: string }
  | {
      type: 'blocks'
      rows: { label?: string; cells: { text: string; color?: string }[] }[]
      columns?: number
      caption?: string
      title?: string
    }
  | {
      type: 'hero'
      title: string
      subtitle?: string
      value?: string
      label?: string
      delta?: string
      tone?: GenuiTone
    }
  | { type: 'accordion'; items: { title: string; blocks: GenuiBlock[] }[] }
  | { type: 'card'; title?: string; blocks: GenuiBlock[] }
  | { type: 'grid'; columns?: number; items: GenuiBlock[] }

export type GenuiSpec = { title?: string; blocks: GenuiBlock[] }

export const GENUI_MAX_BLOCKS = 80
const MAX_DEPTH = 3
const MAX_TEXT = 4000
const MAX_ROWS = 100
const MAX_COLUMNS = 12
const MAX_SERIES = 4
const MAX_POINTS = 60
const MAX_CHIPS = 24
const MAX_STEPS = 20
const MAX_BLOCK_CELLS = 12
const MAX_MERMAID = 4000
/** 只放行 http(s)，避免 javascript: / data: 之类被塞进界面 */
const SAFE_URL = /^https?:\/\//i
/** 色块只接受 #hex 或 var(--…)，其余一律忽略 */
const SAFE_COLOR = /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{6})|var\(--[a-z0-9-]+\))$/i

const tones: GenuiTone[] = ['info', 'success', 'warn', 'error', 'neutral']
const stepStates: GenuiStepState[] = ['done', 'active', 'pending']

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

const asText = (value: unknown, limit = MAX_TEXT): string =>
  typeof value === 'string' ? value.slice(0, limit) : typeof value === 'number' ? String(value) : ''

const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

const asNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

const readTone = (value: unknown): GenuiTone | undefined =>
  typeof value === 'string' && (tones as string[]).includes(value)
    ? (value as GenuiTone)
    : undefined

const readUrl = (value: unknown): string => {
  const text = asText(value, 2000).trim()
  return SAFE_URL.test(text) ? text : ''
}

const readColor = (value: unknown): string | undefined => {
  const text = asText(value, 80).trim()
  return SAFE_COLOR.test(text) ? text : undefined
}

/** 同时接受 dsh-genui 的 content 别名与本项目原有的 text */
const readBody = (item: Record<string, unknown>, limit = MAX_TEXT): string =>
  asText(item.text, limit) || asText(item.content, limit)

const readStringList = (value: unknown, limit: number, max: number): string[] =>
  asList(value)
    .map((entry) => asText(entry, limit))
    .filter(Boolean)
    .slice(0, max)

/** 解析并裁剪一个块；不认识的类型返回 null（调用方忽略），坏数据只丢这一块 */
const readBlock = (value: unknown, depth: number): GenuiBlock | null => {
  if (depth > MAX_DEPTH) {
    return null
  }
  const item = asRecord(value)
  if (!item) {
    return null
  }
  switch (item.type) {
    case 'heading': {
      const text = asText(item.text)
      return text ? { type: 'heading', text } : null
    }
    case 'text': {
      const text = readBody(item)
      return text ? { type: 'text', text } : null
    }
    case 'divider':
      return {
        type: 'divider',
        ...(asText(item.label, 80) ? { label: asText(item.label, 80) } : {}),
      }
    case 'badge': {
      const text = asText(item.text, 80) || asText(item.label, 80)
      return text ? { type: 'badge', text, tone: readTone(item.tone) } : null
    }
    case 'callout': {
      const text = readBody(item)
      if (!text) {
        return null
      }
      return {
        type: 'callout',
        text,
        tone: readTone(item.tone) ?? 'info',
        ...(asText(item.title, 120) ? { title: asText(item.title, 120) } : {}),
      }
    }
    case 'list': {
      const items = readStringList(item.items, 600, 30)
      return items.length > 0 ? { type: 'list', items } : null
    }
    case 'keyValue': {
      const raw = item.items ?? item.pairs ?? item.rows ?? item.entries
      const items = asList(raw)
        .map((entry) => {
          const row = asRecord(entry)
          return row ? { key: asText(row.key, 120), value: asText(row.value, 600) } : null
        })
        .filter((row): row is { key: string; value: string } => !!row && !!row.key)
        .slice(0, 30)
      return items.length > 0 ? { type: 'keyValue', items } : null
    }
    case 'stat': {
      const label = asText(item.label, 120)
      const statValue = asText(item.value, 80)
      if (!label || !statValue) {
        return null
      }
      return {
        type: 'stat',
        label,
        value: statValue,
        ...(asText(item.delta, 40) ? { delta: asText(item.delta, 40) } : {}),
        ...(asText(item.hint, 160) ? { hint: asText(item.hint, 160) } : {}),
      }
    }
    case 'progress': {
      const label = asText(item.label, 120)
      const progressValue = asNumber(item.value)
      if (!label || progressValue === null) {
        return null
      }
      return {
        type: 'progress',
        label,
        value: Math.min(1, Math.max(0, progressValue > 1 ? progressValue / 100 : progressValue)),
        ...(asText(item.hint, 160) ? { hint: asText(item.hint, 160) } : {}),
      }
    }
    case 'rating': {
      const ratingValue = asNumber(item.value)
      if (ratingValue === null) {
        return null
      }
      const max = asNumber(item.max) ?? 5
      return {
        type: 'rating',
        value: Math.min(max, Math.max(0, ratingValue)),
        max,
        ...(asText(item.label, 120) ? { label: asText(item.label, 120) } : {}),
      }
    }
    case 'code': {
      const text = asText(item.text, 20000) || asText(item.code, 20000)
      return text
        ? { type: 'code', text, ...(asText(item.lang, 20) ? { lang: asText(item.lang, 20) } : {}) }
        : null
    }
    case 'table': {
      const columns = readStringList(item.columns ?? item.headers, 80, MAX_COLUMNS)
      if (columns.length === 0) {
        return null
      }
      const rows = asList(item.rows ?? item.data)
        .map((row) =>
          asList(row)
            .map((cell) => asText(cell, 400))
            .slice(0, columns.length)
        )
        .slice(0, MAX_ROWS)
      return {
        type: 'table',
        columns,
        rows,
        ...(asText(item.caption, 160) ? { caption: asText(item.caption, 160) } : {}),
      }
    }
    case 'chart': {
      const rawKind = asText(item.kind, 20)
      const kind: 'line' | 'bar' | 'donut' =
        rawKind === 'bar' || rawKind === 'bars' ? 'bar' : rawKind === 'donut' ? 'donut' : 'line'
      const labels = readStringList(item.labels, 40, MAX_POINTS)
      const series = asList(item.series)
        .map((entry) => {
          const row = asRecord(entry)
          if (!row) {
            return null
          }
          const data = asList(row.data)
            .map((value) => asNumber(value))
            .filter((value): value is number => value !== null)
            .slice(0, MAX_POINTS)
          const name = asText(row.name, 60) || '数据'
          return data.length > 0 ? { name, data } : null
        })
        .filter((entry): entry is { name: string; data: number[] } => entry !== null)
        .slice(0, MAX_SERIES)
      // dsh-genui 的单系列 donut 用 data；这里也接受顶层 data 作为一条序列
      const merged =
        series.length > 0
          ? series
          : (() => {
              const data = asList(item.data)
                .map((value) => asNumber(value))
                .filter((value): value is number => value !== null)
                .slice(0, MAX_POINTS)
              return data.length > 0 ? [{ name: asText(item.name, 60) || '数据', data }] : []
            })()
      const chartLabels =
        kind === 'donut' && labels.length === 0
          ? merged[0].data.map((_, index) => String(index + 1))
          : labels
      if (merged.length === 0 || (kind !== 'donut' && chartLabels.length === 0)) {
        return null
      }
      return {
        type: 'chart',
        kind,
        labels: chartLabels,
        series: merged,
        ...(asText(item.caption, 160) ? { caption: asText(item.caption, 160) } : {}),
      }
    }
    case 'steps': {
      const raw = item.steps ?? item.items
      const steps = asList(raw)
        .map((entry) => {
          const row = asRecord(entry)
          if (!row) {
            return null
          }
          const title = asText(row.title, 160)
          if (!title) {
            return null
          }
          const state = asText(row.state, 12)
          return {
            title,
            ...(asText(row.desc, 400) ? { desc: asText(row.desc, 400) } : {}),
            ...(stepStates.includes(state as GenuiStepState)
              ? { state: state as GenuiStepState }
              : {}),
          }
        })
        .filter(
          (entry): entry is { title: string; desc?: string; state?: GenuiStepState } =>
            entry !== null
        )
        .slice(0, MAX_STEPS)
      if (steps.length === 0) {
        return null
      }
      const current = asNumber(item.current)
      return {
        type: 'steps',
        steps,
        ...(current === null ? {} : { current: Math.max(0, Math.round(current)) }),
      }
    }
    case 'timeline': {
      const items = asList(item.items)
        .map((entry) => {
          const row = asRecord(entry)
          if (!row) {
            return null
          }
          const title = asText(row.title, 160)
          return title
            ? {
                title,
                ...(asText(row.desc, 400) ? { desc: asText(row.desc, 400) } : {}),
                ...(asText(row.time, 60) ? { time: asText(row.time, 60) } : {}),
              }
            : null
        })
        .filter((entry): entry is { title: string; desc?: string; time?: string } => entry !== null)
        .slice(0, MAX_STEPS)
      return items.length > 0 ? { type: 'timeline', items } : null
    }
    case 'quote': {
      const text = readBody(item)
      return text
        ? {
            type: 'quote',
            text,
            ...(asText(item.author, 80) ? { author: asText(item.author, 80) } : {}),
          }
        : null
    }
    case 'chips': {
      const items = asList(item.items)
        .map((entry) => {
          const row = asRecord(entry)
          const label = row ? asText(row.label, 60) || asText(row.text, 60) : asText(entry, 60)
          return label ? { label, ...(row ? { tone: readTone(row.tone) } : {}) } : null
        })
        .filter((entry): entry is { label: string; tone?: GenuiTone } => entry !== null)
        .slice(0, MAX_CHIPS)
      return items.length > 0 ? { type: 'chips', items } : null
    }
    case 'link': {
      const label = asText(item.label, 120) || asText(item.text, 120)
      const href = readUrl(item.href ?? item.url)
      return label && href ? { type: 'link', label, href } : null
    }
    case 'image': {
      const src = readUrl(item.src ?? item.url ?? item.link)
      return src
        ? {
            type: 'image',
            src,
            ...(asText(item.alt, 160) ? { alt: asText(item.alt, 160) } : {}),
            ...(asText(item.caption, 160) ? { caption: asText(item.caption, 160) } : {}),
          }
        : null
    }
    case 'mermaid': {
      const code = asText(item.code, MAX_MERMAID) || asText(item.text, MAX_MERMAID)
      return code ? { type: 'mermaid', code } : null
    }
    case 'blocks': {
      const raw = item.rows ?? item.items ?? item.data
      const rows = asList(raw)
        .map((entry) => {
          const row = asRecord(entry)
          if (!row) {
            return null
          }
          const cells = asList(row.cells)
            .map((cell) => {
              const record = asRecord(cell)
              if (record) {
                const text = asText(record.text, 80)
                return text
                  ? { text, ...(readColor(record.color) ? { color: readColor(record.color) } : {}) }
                  : null
              }
              const text = asText(cell, 80)
              return text ? { text } : null
            })
            .filter((cell): cell is { text: string; color?: string } => cell !== null)
            .slice(0, MAX_BLOCK_CELLS)
          return cells.length > 0
            ? {
                cells,
                ...(asText(row.label, 80) ? { label: asText(row.label, 80) } : {}),
              }
            : null
        })
        .filter(
          (row): row is { label?: string; cells: { text: string; color?: string }[] } =>
            row !== null
        )
        .slice(0, 20)
      if (rows.length === 0) {
        return null
      }
      const columns = asNumber(item.columns)
      return {
        type: 'blocks',
        rows,
        ...(columns
          ? { columns: Math.min(MAX_BLOCK_CELLS, Math.max(1, Math.round(columns))) }
          : {}),
        ...(asText(item.caption, 160) ? { caption: asText(item.caption, 160) } : {}),
        ...(asText(item.title, 160) ? { title: asText(item.title, 160) } : {}),
      }
    }
    case 'hero': {
      const title = asText(item.title, 160)
      if (!title) {
        return null
      }
      return {
        type: 'hero',
        title,
        ...(asText(item.subtitle, 200) ? { subtitle: asText(item.subtitle, 200) } : {}),
        ...(asText(item.value, 80) ? { value: asText(item.value, 80) } : {}),
        ...(asText(item.label, 120) ? { label: asText(item.label, 120) } : {}),
        ...(asText(item.delta, 60) ? { delta: asText(item.delta, 60) } : {}),
        ...(readTone(item.tone) ? { tone: readTone(item.tone) } : {}),
      }
    }
    case 'accordion': {
      const items = asList(item.items)
        .map((entry) => {
          const row = asRecord(entry)
          if (!row) {
            return null
          }
          const title = asText(row.title, 160)
          const blocks = asList(row.blocks ?? row.items)
            .map((child) => readBlock(child, depth + 1))
            .filter((child): child is GenuiBlock => child !== null)
          return title && blocks.length > 0 ? { title, blocks } : null
        })
        .filter((entry): entry is { title: string; blocks: GenuiBlock[] } => entry !== null)
        .slice(0, 12)
      return items.length > 0 ? { type: 'accordion', items } : null
    }
    case 'card': {
      const blocks = asList(item.blocks ?? item.items).map((entry) => readBlock(entry, depth + 1))
      const clean = blocks.filter((entry): entry is GenuiBlock => entry !== null)
      return clean.length > 0
        ? {
            type: 'card',
            blocks: clean,
            ...(asText(item.title, 120) ? { title: asText(item.title, 120) } : {}),
          }
        : null
    }
    case 'grid': {
      const items = asList(item.items).map((entry) => readBlock(entry, depth + 1))
      const clean = items.filter((entry): entry is GenuiBlock => entry !== null)
      const columns = asNumber(item.columns ?? item.cols)
      return clean.length > 0
        ? {
            type: 'grid',
            items: clean,
            columns: columns ? Math.min(3, Math.max(1, Math.round(columns))) : 2,
          }
        : null
    }
    default:
      return null
  }
}

export const parseGenuiSpec = (raw: string): { spec: GenuiSpec } | { error: string } => {
  const text = raw.trim()
  if (!text) {
    return { error: 'spec 不能为空' }
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { error: 'spec 不是合法 JSON，请检查引号、逗号与括号' }
  }
  const item = asRecord(value)
  if (!item) {
    return { error: 'spec 必须是对象，例如 {"title":"…","blocks":[…]}' }
  }
  const blocks = asList(item.blocks ?? item.items)
    .map((entry) => readBlock(entry, 0))
    .filter((entry): entry is GenuiBlock => entry !== null)
    .slice(0, GENUI_MAX_BLOCKS)
  if (blocks.length === 0) {
    return { error: 'spec.blocks 里没有可渲染的块，请检查 type 是否为支持的组件' }
  }
  return {
    spec: {
      blocks,
      ...(asText(item.title, 120) ? { title: asText(item.title, 120) } : {}),
    },
  }
}

/** 把模型给的 spec 规范化，产物里只保存白名单字段 */
export const normalizeGenuiSpec = (spec: GenuiSpec): string => JSON.stringify(spec)
