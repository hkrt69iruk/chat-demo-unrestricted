/**
 * 输出正则替换（issue #13）：纯客户端规则，作用于助手回复的展示、复制与朗读。
 * 不改动已保存的正文——关掉规则原文立刻回来；零 token 成本、不影响提示词缓存。
 */
export type OutputRegexRule = {
  id: string
  /** 正则原文（JS 语法）；空或超过 500 字符视为无效 */
  pattern: string
  /** 标志位；始终补上 g（全局替换），只允许 d g i m s u y 组合 */
  flags: string
  replacement: string
  enabled: boolean
}

const FLAG_RE = /^[dgimsuy]*$/

/** 校验并规范化一条来自存储/输入的规则；不合法返回 null */
export const normalizeOutputRegexRule = (value: unknown): OutputRegexRule | null => {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const rule = value as Record<string, unknown>
  if (typeof rule.pattern !== 'string' || typeof rule.replacement !== 'string') {
    return null
  }
  if (rule.pattern === '' || rule.pattern.length > 500 || rule.replacement.length > 2000) {
    return null
  }
  const rawFlags = typeof rule.flags === 'string' && FLAG_RE.test(rule.flags) ? rule.flags : ''
  return {
    id: typeof rule.id === 'string' ? rule.id : '',
    pattern: rule.pattern,
    flags: rawFlags.includes('g') ? rawFlags : rawFlags + 'g',
    replacement: rule.replacement,
    enabled: rule.enabled !== false,
  }
}

/** 编译缓存：规则对每个流式分帧都会用到，避免逐帧重新构造 RegExp */
const compiled = new Map<string, RegExp | null>()

const compile = (pattern: string, flags: string): RegExp | null => {
  const key = `${flags} ${pattern}`
  const hit = compiled.get(key)
  if (hit !== undefined) {
    return hit
  }
  let re: RegExp | null = null
  try {
    re = new RegExp(pattern, flags)
  } catch {
    re = null
  }
  if (compiled.size > 200) {
    compiled.clear()
  }
  compiled.set(key, re)
  return re
}

/** 依次应用启用的规则；无效正则与抛错的规则跳过，其余照常生效 */
export const applyOutputRegexes = (
  text: string,
  rules: readonly OutputRegexRule[]
): string => {
  if (text === '' || rules.length === 0) {
    return text
  }
  let out = text
  for (const rule of rules) {
    if (!rule.enabled || rule.pattern === '') {
      continue
    }
    const re = compile(rule.pattern, rule.flags)
    if (re === null) {
      continue
    }
    try {
      out = out.replace(re, rule.replacement)
    } catch {
      // 单条规则运行期抛错不拖垮整段展示
    }
  }
  return out
}
