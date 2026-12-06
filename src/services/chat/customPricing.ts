/**
 * 自定义计费策略（issue：允许用户自定义计费）。
 *
 * 官方价格表按模型 id 精确命中，自定义提供商 / 中转站的模型大多不在表里，
 * 会被按 Flash 价格误算。这里允许用户加规则：模型 id 命中某个模式就用这组单价。
 * 规则只影响「估算与展示」，不改任何请求。
 */

export type PricingRule = {
  id: string
  /** 匹配模型 id：小写子串；以 `^` 开头按正则处理（非法正则退化为子串） */
  pattern: string
  /** 未命中缓存的输入（元 / 百万 token） */
  cacheMiss: number
  /** 命中缓存的输入（元 / 百万 token） */
  cacheHit: number
  /** 输出（元 / 百万 token） */
  output: number
  /** 高峰倍率：1 = 不分时段；官方 DeepSeek 口径是高峰 ×2 */
  peak: number
  enabled: boolean
}

const clampPrice = (value: unknown, fallback = 0): number => {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n) || n < 0) {
    return fallback
  }
  return Math.min(100000, n)
}

/** 归一化：模式截 120 字符、单价 0–100000、倍率 0.1–10；坏输入丢规则或回默认 */
export const normalizePricingRule = (value: unknown, id: string): PricingRule | null => {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const item = value as Partial<PricingRule>
  const pattern = typeof item.pattern === 'string' ? item.pattern.trim().slice(0, 120) : ''
  if (!pattern) {
    return null
  }
  return {
    id,
    pattern,
    cacheMiss: clampPrice(item.cacheMiss),
    cacheHit: clampPrice(item.cacheHit),
    output: clampPrice(item.output),
    peak: Math.min(10, Math.max(0.1, Number(item.peak) || 1)),
    enabled: item.enabled !== false,
  }
}

export const normalizePricingRules = (raw: unknown): PricingRule[] => {
  if (!Array.isArray(raw)) {
    return []
  }
  const out: PricingRule[] = []
  for (const [index, item] of raw.entries()) {
    const rule = normalizePricingRule(item, `rule-${index}`)
    if (rule) {
      out.push(rule)
    }
  }
  return out.slice(0, 40)
}

/** 子串（小写）或 `^` 正则匹配；正则非法时回退子串，绝不抛错。 */
export const pricingRuleMatches = (rule: PricingRule, model: string): boolean => {
  const haystack = model.toLowerCase()
  if (rule.pattern.startsWith('^')) {
    try {
      return new RegExp(rule.pattern, 'i').test(model)
    } catch {
      // 非法正则按字面子串处理
    }
  }
  return haystack.includes(rule.pattern.toLowerCase())
}

/** 第一条命中且启用的规则优先。 */
export const findPricingRule = (
  rules: PricingRule[],
  model: string
): PricingRule | undefined => rules.find((rule) => rule.enabled && pricingRuleMatches(rule, model))

/**
 * 规则提供者由 settings store 绑定（避免 sessionStats → settings 的 import 链
 * 把 assets 等重型依赖拖进 node 测试环境）。未绑定时视为没有自定义规则。
 */
let rulesProvider: () => PricingRule[] = () => []

export const bindPricingRules = (provider: () => PricingRule[]) => {
  rulesProvider = provider
}

export const activePricingRules = (): PricingRule[] => rulesProvider()
