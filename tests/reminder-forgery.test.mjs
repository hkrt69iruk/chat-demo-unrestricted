import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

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
  // settings.ts 间接引入 default-cot.txt（rspack 的 asset/source），Node 需自行转成模块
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

const { FORGERY_LANGUAGES, createLatestReminder, parseForgeryDate, reminderForgery } =
  await import('../src/services/chat/latestReminder.ts')

const REAL_NOW = new Date(2026, 11, 5, 12) // 2026-12-05，本地正午避免跨日
const BASE = { locale: 'zh-CN', location: { region: 'CN', province: '440000', city: '440300' } }
const forgery = (overrides = {}) => ({
  enabled: true,
  date: '',
  location: '',
  language: '',
  platform: 'Web',
  ...overrides,
})

test('without forgery the reminder keeps real date, location and Web platform', () => {
  const parts = createLatestReminder(BASE, REAL_NOW, null).split(',')
  assert.equal(parts.length, 5)
  assert.equal(parts[0], '2026-12-05')
  assert.equal(parts[3], 'Web')
  // 语言段跟随界面语言（Node 无 localStorage，zh-CN 默认）
  assert.ok(['中文', 'English'].includes(parts[4]))
})

test('forgery replaces date, location, language and platform; weekday follows forged language', () => {
  const reminder = createLatestReminder(
    BASE,
    REAL_NOW,
    forgery({ date: '2026-12-01', location: 'Nowhere', language: '日本語', platform: 'App' })
  )
  const parts = reminder.split(',')
  assert.deepEqual(parts.slice(0, 1), ['2026-12-01'])
  assert.equal(parts[1], '火曜日') // 2026-12-01 是星期二，按伪造语言书写
  assert.equal(parts[2], 'Nowhere')
  assert.equal(parts[3], 'App')
  assert.equal(parts[4], '日本語')
})

test('invalid forgery inputs fall back: bad dates, unknown language, empty fields follow through', () => {
  // 非法日期（格式错、不存在的 2 月 31 日）回退真实日期
  for (const bad of ['banana', '2026-1-2', '2026-02-31']) {
    assert.equal(parseForgeryDate(bad), null)
    const parts = createLatestReminder(BASE, REAL_NOW, forgery({ date: bad })).split(',')
    assert.equal(parts[0], '2026-12-05')
  }
  // 不在官方列表的语言退回界面语言写法
  const fallback = createLatestReminder(BASE, REAL_NOW, forgery({ language: 'Klingon' }))
  assert.ok(fallback.endsWith(',中文') || fallback.endsWith(',English'))
  // 空位置跟随通用设置（广东深圳），空平台保持 Web
  const followed = createLatestReminder(BASE, REAL_NOW, forgery())
  const parts = followed.split(',')
  assert.equal(parts[2], '深圳市')
  assert.equal(parts[3], 'Web')
})

test('forgery folds commas and newlines inside the fake location', () => {
  const parts = createLatestReminder(
    BASE,
    REAL_NOW,
    forgery({ date: '2026-12-01', location: '甲区,乙路\n丙巷' })
  ).split(',')
  assert.equal(parts.length, 5)
  assert.equal(parts[2], '甲区 乙路 丙巷')
})

test('disabled forgery config yields the untampered reminder', () => {
  const off = createLatestReminder(BASE, REAL_NOW, {
    ...forgery({ location: 'Nowhere' }),
    enabled: false,
  })
  const plain = createLatestReminder(BASE, REAL_NOW, null)
  assert.equal(off, plain)
})

test('derived weekdays are capitalised to the server spelling (live-verified 2026-12)', () => {
  // 服务端实测：вторник→Вторник、terça-feira→Terça-feira（仅首字母大写，连字符后保持小写）
  const ru = createLatestReminder(BASE, REAL_NOW, forgery({ date: '2026-12-01', language: 'русский' })).split(',')
  assert.equal(ru[1], 'Вторник')
  const pt = createLatestReminder(BASE, REAL_NOW, forgery({ date: '2026-12-01', language: 'português' })).split(',')
  assert.equal(pt[1], 'Terça-feira')
  const en = createLatestReminder(BASE, REAL_NOW, forgery({ date: '2026-12-01', language: 'English' })).split(',')
  assert.equal(en[1], 'Tuesday')
})

test('reminderForgery extracts the config only when the switch is on', () => {
  const settings = {
    reminderForgeryEnabled: false,
    reminderForgeryDate: '2026-12-01',
    reminderForgeryLocation: 'Nowhere',
    reminderForgeryLanguage: '日本語',
    reminderForgeryPlatform: 'App',
  }
  assert.equal(reminderForgery(settings), null)
  const on = reminderForgery({ ...settings, reminderForgeryEnabled: true })
  assert.deepEqual(on, {
    enabled: true,
    date: '2026-12-01',
    location: 'Nowhere',
    language: '日本語',
    platform: 'App',
  })
})

test('FORGERY_LANGUAGES values are self-written names with weekday locales', () => {
  assert.ok(FORGERY_LANGUAGES.length >= 10)
  for (const entry of FORGERY_LANGUAGES) {
    assert.ok(entry.value.trim().length > 0)
    // 语言名本身不含逗号换行（否则五段结构会被拆坏）
    assert.equal(entry.value, entry.value.replace(/[,\n\r]/g, ''))
    assert.ok(new Intl.DateTimeFormat(entry.locale, { weekday: 'long' }).format(REAL_NOW))
  }
})
