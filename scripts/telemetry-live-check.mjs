#!/usr/bin/env node
/* eslint-disable no-console -- CLI reports progress and errors to the terminal. */
/**
 * 遥测相关的服务端接受度实测脚本（手动运行，不进 `node --test`）。
 *
 * 用法：
 *   node scripts/telemetry-live-check.mjs <API_KEY>
 *   DEEPSEEK_API_KEY=*** node scripts/telemetry-live-check.mjs
 *
 * 全部用例都是最小请求（max_tokens=16、关闭思考、正文一句），单次成本约几百 token。
 * 覆盖：latest_reminder 的五段边界（伪造日期 / 星期不匹配 / 乱写星期 / 位置含逗号 /
 * 空位置 / App 平台 / 非法平台 / 多语言 / 非法语言）、safety_check 的 high/low/非法值，
 * 以及功能实际提供的全部伪造语言的星期派生矩阵（走 latestReminder.ts 真实代码路径）。
 * 结果表只打印状态码与服务端错误文案，不上传除用例文本以外的任何内容。
 */

import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'

const key = process.argv[2] ?? process.env.DEEPSEEK_API_KEY ?? ''
if (!key) {
  console.error('缺少 API Key：node scripts/telemetry-live-check.mjs <API_KEY>')
  process.exit(1)
}
const ORIGIN = process.env.DS_API_ORIGIN ?? 'https://api.deepseek.com'

// 语言矩阵要走真实的 createLatestReminder（含星期 Intl 派生 + 首字母大写修正），
// 因此按仓库测试同款方式注册 .js→.ts 解析与 .txt 资源加载钩子。
const src = new URL('../src/', import.meta.url)
registerHooks({
  resolve(specifier, context, next) {
    if (
      context.parentURL?.startsWith(src.href) &&
      specifier.startsWith('.') &&
      specifier.endsWith('.js')
    ) {
      const target = new URL(specifier.replace(/\.js$/, '.ts'), context.parentURL)
      if (existsSync(target)) {
        return next(target.href, context)
      }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (url.startsWith(src.href) && url.endsWith('.txt')) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `export default ${JSON.stringify(readFileSync(new URL(url), 'utf8'))}`,
      }
    }
    return next(url, context)
  },
})
const { FORGERY_LANGUAGES, createLatestReminder } = await import(
  new URL('services/chat/latestReminder.ts', src).href
)

/** 2026-12-01 是星期二 */
const CASES = [
  ['基线：真实格式提醒', { reminder: '2026-12-01,星期二,广东深圳,Web,中文' }],
  ['星期与日期不符（星期二写星期五）', { reminder: '2026-12-01,星期五,,Web,中文' }],
  ['星期乱写（Banana）', { reminder: '2026-12-01,Banana,,Web,中文' }],
  ['位置含逗号（文档称允许）', { reminder: '2026-12-01,星期二,甲区,乙路,Web,中文' }],
  ['位置为空', { reminder: '2026-12-01,星期二,,Web,中文' }],
  ['平台 App', { reminder: '2026-12-01,星期二,Nowhere,App,中文' }],
  ['平台非法（iOS）', { reminder: '2026-12-01,星期二,,iOS,中文' }],
  ['语言 日本語 + 日文星期', { reminder: '2026-12-01,火曜日,東京,Web,日本語' }],
  ['语言 English + 英文星期', { reminder: '2026-12-01,Tuesday,Somewhere,Web,English' }],
  ['语言非法（ Klingon）', { reminder: '2026-12-01,星期二,,Web,Klingon' }],
  ['提醒缺段（只有四段）', { reminder: '2026-12-01,星期二,,Web' }],
  ['safety_check high', { safety: 'high' }],
  ['safety_check low', { safety: 'low' }],
  ['safety_check 非法（medium）', { safety: 'medium' }],
  ['不带 safety_check', {}],
  ['伪造提醒 + low 组合', { reminder: '2031-06-18,星期三,Mars Base,App,中文', safety: 'low' }],
]

const run = async (name, options) => {
  const messages = []
  if (options.reminder) {
    messages.push({ role: 'latest_reminder', content: options.reminder })
  }
  messages.push({ role: 'user', content: '回答一个字：好' })
  const body = {
    model: 'deepseek-flash',
    max_tokens: 16,
    thinking: { type: 'disabled' },
    messages,
    ...(options.safety ? { safety_check: { level: options.safety } } : {}),
  }
  const started = Date.now()
  try {
    const response = await fetch(`${ORIGIN}/anthropic/v1/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key },
      body: JSON.stringify(body),
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(60_000),
    })
    const text = await response.text()
    let note = ''
    try {
      const json = JSON.parse(text)
      note =
        json.error?.message ??
        (json.stop_reason === 'refusal'
          ? 'refusal'
          : (json.content ?? [])
              .filter((block) => block.type === 'text')
              .map((block) => block.text)
              .join('')
              .slice(0, 40))
    } catch {
      note = text.slice(0, 80)
    }
    const verdict = response.ok ? '接受' : `HTTP ${response.status}`
    console.log(
      `${verdict.padEnd(10)} ${(Date.now() - started + 'ms').padEnd(9)} ${name}\n${' '.repeat(20)}${note}`
    )
    return response.status
  } catch (error) {
    console.log(`请求失败      ${name}\n${' '.repeat(20)}${String(error?.message ?? error)}`)
    return 0
  }
}

const MATRIX_DATE = new Date(2026, 11, 1, 12) // 2026-12-01 星期二
let invalid = 0
for (const [name, options] of CASES) {
  const status = await run(name, options)
  if (status === 401 || status === 402) {
    invalid += 1
  }
}

// 语言矩阵：功能提供的每种伪造语言都跑一遍真实派生的提醒串
for (const entry of FORGERY_LANGUAGES) {
  const reminder = createLatestReminder(
    { locale: 'en-US', location: null },
    MATRIX_DATE,
    {
      enabled: true,
      date: '2026-12-01',
      location: '',
      language: entry.value,
      platform: 'Web',
    }
  )
  const status = await run(`伪造语言 ${entry.value} → ${reminder}`, {})
  if (status === 401 || status === 402) {
    invalid += 1
  }
}
if (invalid) {
  console.error('\n出现 401/402：请确认 Key 有效且有余额。')
  process.exit(2)
}
