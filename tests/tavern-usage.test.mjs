import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { beforeEach, test } from 'node:test'

const src = new URL('../src/', import.meta.url)
const client = new URL('services/api/client.ts', src)
const localStream = new URL('services/local/stream.ts', src)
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
    if (url === client.href) {
      return {
        format: 'module',
        shortCircuit: true,
        source:
          'export const streamMessage = (...args) => globalThis.tavernUsageTestStream(...args)',
      }
    }
    if (url === localStream.href) {
      return {
        format: 'module',
        shortCircuit: true,
        source: [
          'export const generateLocalText = async (opts) => globalThis.tavernUsageTestLocal(opts)',
          'export async function* streamLocalMessage() {}',
        ].join('\n'),
      }
    }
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

// ---------- localStorage stub ----------

const storage = new Map()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  },
  configurable: true,
})

const {
  LEDGER_VERSION,
  clearLedger,
  createRequestUsageRecorder,
  emptyDay,
  ledgerSeries,
  ledgerTotals,
  noteTavernAiUsage,
  useLedger,
} = await import('../src/services/chat/usageLedger.ts')
const { resetDailyUsage, useDailyUsage } = await import('../src/services/chat/dailyUsage.ts')
const { estimateTokens } = await import('../src/services/chat/sessionStats.ts')
const { useSettings } = await import('../src/services/settings.ts')
const { runTavernAiJson } = await import('../src/services/tavern/aiRun.ts')

const LEDGER_KEY = 'chat-demo:usage-ledger'

/** 每个用例前重置账本与当日用量 */
const reset = () => {
  clearLedger()
  resetDailyUsage()
}

const today = () => ledgerSeries(useLedger.getState().days, 1)[0]

const mkUsage = (input, output, cacheRead = 0, cacheWrite = 0) => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: cacheRead,
  cache_creation_input_tokens: cacheWrite,
})

const messageDelta = (usage) => ({
  type: 'message_delta',
  delta: { stop_reason: 'end_turn' },
  usage,
})

beforeEach(() => {
  reset()
})

test('云端酒馆调用：usage 计入 tavern 类目，同时并入日总计与模型维度', async () => {
  globalThis.tavernUsageTestStream = async function* (_key, body) {
    assert.equal(body.model, 'deepseek-flash', '官方提供商下酒馆一次性调用固定 Flash')
    yield { type: 'message_start', message: { usage: mkUsage(100, 0) } }
    yield { type: 'content_block_start', content_block: { type: 'text', text: '{"ok":' } }
    yield { type: 'content_block_delta', delta: { type: 'text_delta', text: '1}' } }
    yield { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: mkUsage(100, 40) }
  }
  useSettings.setState({ apiProvider: 'deepseek', model: 'deepseek-flash', apiKey: 'test-key' })
  const output = await runTavernAiJson({ system: '抽取角色卡', user: '小说正文' })
  assert.equal(output, '{"ok":1}')

  assert.equal(LEDGER_VERSION, 4, '账本已升级 v4')
  const day = today()
  // tavern 子类目：一次请求、累计用量以最后一份快照为准
  assert.equal(day.tavern.requests, 1)
  assert.equal(day.tavern.input, 100)
  assert.equal(day.tavern.output, 40)
  assert.ok(day.tavern.cost > 0, '云端模型应产生费用')
  // 并计入总计与模型维度
  assert.equal(day.requests, 1)
  assert.equal(day.input, 100)
  assert.equal(day.output, 40)
  assert.equal(day.models['deepseek-flash'].requests, 1)
  // 酒馆调用不落会话维度
  assert.equal(Object.keys(day.sessions).length, 0)
  // 当日额度统计同步累计（input+cacheRead+cacheWrite+output）
  assert.equal(useDailyUsage.getState().totalTokens, 140)
  // 落盘数据带 version 4 与 tavern 字段
  const raw = JSON.parse(storage.get(LEDGER_KEY))
  assert.equal(raw.version, 4)
  assert.equal(raw.days[day.date].tavern.requests, 1)
})

test('本地酒馆调用：拿不到真实 usage 时按 estimateTokens 估算入账且不计费', async () => {
  const system = '把下面的正文整理成角色卡字段'
  const user = '雨巷尽头，伞匠白露收摊。'
  const text = '名字：白露，寡言重诺。'
  globalThis.tavernUsageTestLocal = async () => text
  useSettings.setState({ apiProvider: 'deepseek', model: 'webllm/Qwen3-4B-Instruct-2507', apiKey: '' })
  const output = await runTavernAiJson({ system, user })
  assert.equal(output, text)

  const day = today()
  assert.equal(day.tavern.requests, 1)
  assert.equal(day.tavern.input, estimateTokens(system) + estimateTokens(user))
  assert.equal(day.tavern.output, estimateTokens(text))
  assert.equal(day.tavern.cost, 0, '本地模型按免费计价')
  assert.equal(day.cost, 0)
  assert.equal(useDailyUsage.getState().billedTokens, 0, '本地模型不进计费额度')
})

test('按日聚合：tavern 跨天求和；会话类目不污染 tavern', () => {
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  yesterday.setHours(9, 0, 0, 0)
  assert.equal(noteTavernAiUsage('deepseek-flash', mkUsage(30, 6), yesterday), true)
  assert.equal(noteTavernAiUsage('deepseek-flash', mkUsage(70, 9), new Date()), true)
  // 会话请求（如压缩摘要）走默认类目，不进 tavern
  const sessionRecorder = createRequestUsageRecorder('deepseek-flash', { sessionId: 's-1' })
  sessionRecorder.observe(messageDelta(mkUsage(50, 5)))
  sessionRecorder.record()

  const series = ledgerSeries(useLedger.getState().days, 2)
  assert.equal(series.length, 2)
  const totals = ledgerTotals(series)
  assert.equal(totals.tavern.requests, 2)
  assert.equal(totals.tavern.input, 100)
  assert.equal(totals.tavern.output, 15)
  assert.ok(totals.tavern.cost <= totals.cost, 'tavern 费用是总计的子集')
  assert.equal(totals.requests, 3, '总计包含会话与酒馆')
  const day = today()
  assert.equal(day.tavern.requests, 1, '按日归档：今天只有一条酒馆')
  assert.equal(day.sessions['s-1'].requests, 1)
})

test('全零 usage 不入账；空日补齐自带 tavern 零值', () => {
  assert.equal(noteTavernAiUsage('deepseek-flash', mkUsage(0, 0)), false)
  assert.equal(today().requests, 0)
  const blank = emptyDay('2030-12-31')
  assert.equal(blank.tavern.requests, 0)
  assert.equal(blank.tavern.cost, 0)
  const totals = ledgerTotals([blank])
  assert.equal(totals.tavern.requests, 0)
})

test('读取兼容：旧 v3 账本缺 tavern 字段自动补默认，可继续累加', async () => {
  // 构造一份 v3 时代的账本：日 / 模型 / 会话维度齐全，但没有 tavern 字段；
  // 再放一条更老的 v1 风格日（连 models / sessions / hourly 都没有）验证全缺省补齐。
  const legacyDate = '2020-01-01'
  const legacyV1Date = '2020-01-02'
  const legacy = {
    version: 3,
    days: {
      [legacyDate]: {
        date: legacyDate,
        input: 10,
        cacheRead: 3,
        cacheWrite: 1,
        output: 4,
        safety: 2,
        cost: 0.5,
        requests: 2,
        searches: 1,
        pages: 3,
        models: {
          'deepseek-flash': {
            input: 10,
            cacheRead: 3,
            cacheWrite: 1,
            output: 4,
            safety: 2,
            cost: 0.5,
            requests: 2,
          },
        },
        sessions: {
          'old-session': {
            input: 10,
            cacheRead: 3,
            cacheWrite: 1,
            output: 4,
            safety: 2,
            cost: 0.5,
            requests: 2,
            at: 1577836800000,
          },
        },
        hourly: Array.from({ length: 24 }, (_, index) => (index === 8 ? 2 : 0)),
      },
      [legacyV1Date]: { date: legacyV1Date, input: 5, output: 5, cost: 0.1, requests: 1 },
    },
  }
  storage.set(LEDGER_KEY, JSON.stringify(legacy))
  // 带 query 的 URL 会以新实例重新执行模块读取路径，从而在测试中复用 read() 的兼容逻辑
  const fresh = await import('../src/services/chat/usageLedger.ts?v4compat')
  const day = fresh.useLedger.getState().days[legacyDate]
  assert.ok(day, '旧日数据可读')
  assert.deepEqual(day.tavern, {
    input: 0,
    cacheRead: 0,
    cacheWrite: 0,
    output: 0,
    safety: 0,
    cost: 0,
    requests: 0,
  })
  assert.equal(day.input, 10)
  assert.equal(day.sessions['old-session'].requests, 2)
  const v1Day = fresh.useLedger.getState().days[legacyV1Date]
  assert.deepEqual(v1Day.tavern, day.tavern, 'v1 风格旧日同样补齐 tavern 零值')
  assert.equal(v1Day.models && typeof v1Day.models, 'object')
  assert.deepEqual(ledgerTotals([day, v1Day]).tavern, {
    input: 0,
    cacheRead: 0,
    cacheWrite: 0,
    output: 0,
    safety: 0,
    cost: 0,
    requests: 0,
  })
  // 旧日之上继续记酒馆账：合并而不是覆盖
  assert.equal(
    fresh.noteTavernAiUsage('deepseek-flash', mkUsage(8, 2), new Date(`${legacyDate}T09:00:00`)),
    true
  )
  const updated = fresh.useLedger.getState().days[legacyDate]
  assert.equal(updated.tavern.requests, 1)
  assert.equal(updated.tavern.input, 8)
  assert.equal(updated.requests, 3, '酒馆请求并入当日总计')
  assert.equal(updated.cost >= 0.5, true, '原有费用保留')
  // 重新落盘后升级成 v4 结构
  const rewritten = JSON.parse(storage.get(LEDGER_KEY))
  assert.equal(rewritten.version, 4)
  assert.equal(rewritten.days[legacyDate].tavern.requests, 1)
})
