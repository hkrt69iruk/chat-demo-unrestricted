import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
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
})

const {
  isFrontendGreeting,
  normalizeFrontendVh,
  renderChatBubbleHtml,
  renderCardPageHtml,
  escapeHtml,
  parseInitvarEntries,
  CARD_PAGE_CSS,
} = await import('../src/services/tavern/cardRender.ts')

const ctx = { charName: 'Aria', userName: 'Bob', persona: '冷静的剑士' }

const baseCard = (over = {}) => ({
  id: 'c1',
  spec: 'v3',
  name: 'Aria',
  description: '雨夜的酒馆里，{{char}} 擦拭长剑。',
  personality: '冷静、寡言',
  scenario: '架空都市',
  firstMes: '你来了，{{user}}。',
  alternateGreetings: ['第二条：{{char}} 与 {{user}}', '第三条开场'],
  greetingIndex: 0,
  mesExample: '',
  systemPrompt: '',
  creatorNotes: '',
  tags: ['奇幻', '剑士'],
  avatar: '',
  createdAt: 0,
  updatedAt: 0,
  ...over,
})

// ---------- escapeHtml ----------

test('escapeHtml：& < > " 与单引号全覆盖，且 & 不被二次转义', () => {
  assert.equal(
    escapeHtml('<script>alert("x")</script>'),
    '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;'
  )
  assert.equal(escapeHtml("Tom & Jerry's"), 'Tom &amp; Jerry&#39;s')
  assert.equal(escapeHtml('&amp;'), '&amp;amp;')
  assert.equal(escapeHtml('中文 no-op'), '中文 no-op')
  assert.equal(escapeHtml(''), '')
})

// ---------- isFrontendGreeting ----------

test('isFrontendGreeting：结构性标记命中（源项目 isFrontend 同规则）', () => {
  assert.equal(
    isFrontendGreeting('<!doctype html>\n<html><head></head><body>x</body></html>'),
    true
  )
  assert.equal(isFrontendGreeting('<html lang="zh"><body class="a"></body></html>'), true)
  assert.equal(isFrontendGreeting('  <BODY>hi</BODY>  '), true)
})

test('isFrontendGreeting：style / script / link / meta 资源标签命中', () => {
  assert.equal(isFrontendGreeting('<style>body{color:red}</style>'), true)
  assert.equal(isFrontendGreeting('前言\n<script>console.log(1)</script>'), true)
  assert.equal(isFrontendGreeting('<link rel="stylesheet" href="a.css">正文'), true)
})

test('isFrontendGreeting：界面标签数量、data-* 与标签密度命中', () => {
  assert.equal(isFrontendGreeting('<div><span>a</span><button>b</button></div>'), true)
  assert.equal(isFrontendGreeting('<div data-theme="dark">状态</div>'), true)
  assert.equal(isFrontendGreeting('前<div data-x="1" data-y="2">中</div>后'), true)
  assert.equal(isFrontendGreeting('<div class="wrap"></div>'), true)
  assert.equal(isFrontendGreeting('<section class="a">正文</section>'), true)
})

test('isFrontendGreeting：纯文本叙述与零星富文本标记判为否', () => {
  assert.equal(isFrontendGreeting(''), false)
  assert.equal(isFrontendGreeting('   \n '), false)
  assert.equal(isFrontendGreeting('*Aria 抬眼* 你来了，Bob。'), false)
  assert.equal(isFrontendGreeting('Aria <i>smiles</i> and says <b>hi</b>.'), false)
  assert.equal(isFrontendGreeting('换行<br>与段落<hr>标记不算前端卡'), false)
  assert.equal(isFrontendGreeting('若 a<b 且 c>d，则 3<5。'), false)
  assert.equal(isFrontendGreeting('- 列表\n**粗体**\n[链接](x)'), false)
})

// ---------- normalizeFrontendVh ----------

test('normalizeFrontendVh：100vh / 80vh 换成预览框固定 px', () => {
  assert.equal(normalizeFrontendVh('min-height:100vh'), 'min-height:640px')
  assert.equal(normalizeFrontendVh('height: 80vh;'), 'height: 512px;')
  assert.equal(
    normalizeFrontendVh('min-height: 100vh;\nheight:80vh'),
    'min-height: 640px;\nheight:512px'
  )
})

test('normalizeFrontendVh：50vh / calc / 行内样式 / 脚本字符串', () => {
  assert.equal(normalizeFrontendVh('50vh'), '320px')
  assert.equal(normalizeFrontendVh('height:calc(100vh - 20px)'), 'height:calc(640px - 20px)')
  assert.equal(
    normalizeFrontendVh('<div style="min-height:100vh">x</div>'),
    '<div style="min-height:640px">x</div>'
  )
  assert.equal(normalizeFrontendVh("el.style.minHeight = '80vh'"), "el.style.minHeight = '512px'")
})

test('normalizeFrontendVh：无 vh 原样返回；大小写；不误伤 svh / vh 后缀词', () => {
  assert.equal(normalizeFrontendVh('min-height:420px'), 'min-height:420px')
  assert.equal(normalizeFrontendVh(''), '')
  assert.equal(normalizeFrontendVh('100VH'), '640px')
  assert.equal(normalizeFrontendVh('100svh'), '100svh')
  assert.equal(normalizeFrontendVh('100vhx'), '100vhx')
  assert.equal(normalizeFrontendVh('0vh'), '0px')
})

// ---------- renderChatBubbleHtml ----------

test('renderChatBubbleHtml：纯文本走转义 + 换行转 <br>，并自带内联样式', () => {
  const html = renderChatBubbleHtml('他 <b>笑</b> 说 "好" & 走了\n第二行 <3', ctx)
  assert.ok(html.startsWith('<div class="bubble" style="'))
  assert.match(html, /box-sizing:border-box/)
  assert.ok(html.includes('他 &lt;b&gt;笑&lt;/b&gt;'))
  assert.ok(html.includes('&quot;好&quot; &amp;'))
  assert.ok(html.includes('走了<br>第二行'))
  assert.ok(!html.includes('第二行\n'))
  assert.ok(!html.includes('data-frontend'))
})

test('renderChatBubbleHtml：{{char}} / {{user}} / {{persona}} 宏照常渲染', () => {
  const html = renderChatBubbleHtml('{{char}} 看着 {{user}}：{{persona}}', ctx)
  assert.ok(html.includes('Aria 看着 Bob：冷静的剑士'))
  assert.ok(!html.includes('{{char}}'))
  const bare = renderChatBubbleHtml('Hi {{user}}/{{char}}', { charName: 'X', userName: 'Y' })
  assert.ok(bare.includes('Hi Y/X'))
})

test('renderChatBubbleHtml：前端卡开场白原样嵌入并完成 vh 归一', () => {
  const html = renderChatBubbleHtml(
    '<div data-ui="1" style="min-height:100vh"><p>你好 {{user}}</p></div>',
    ctx
  )
  assert.ok(html.includes('data-frontend="1"'))
  assert.ok(html.includes('<div data-ui="1" style="min-height:640px">'))
  assert.ok(html.includes('<p>你好 Bob</p>'))
  assert.ok(!html.includes('&lt;div'))
})

test('renderChatBubbleHtml：空文本仍产出气泡骨架', () => {
  const html = renderChatBubbleHtml('', ctx)
  assert.match(html, /^<div class="bubble" style="[^"]+"><\/div>$/)
  assert.match(renderChatBubbleHtml('   ', ctx), /^<div class="bubble"/)
})

// ---------- parseInitvarEntries ----------

test('parseInitvarEntries：key=value 与 key: value，引号剥离、空格裁剪', () => {
  const entries = [
    {
      comment: '[initvar]',
      content: 'hp=30\nmp: 20\nname = "艾莉亚"\nurl=https://example.com\nbg=#fff',
    },
  ]
  assert.deepEqual(parseInitvarEntries(entries), {
    hp: '30',
    mp: '20',
    name: '艾莉亚',
    url: 'https://example.com',
    bg: '#fff',
  })
})

test('parseInitvarEntries：注释行、空行、结构行与非法行跳过，行内注释剥离', () => {
  const entries = [
    {
      comment: '[initvar]',
      content: '# 注释\n\nhp=1\nmp = 2  # 生命上限\nnot a pair\n{ "json": true }\n---',
    },
  ]
  assert.deepEqual(parseInitvarEntries(entries), { hp: '1', mp: '2' })
})

test('parseInitvarEntries：后面的条目覆盖前面的同名键', () => {
  const entries = [
    { comment: '[initvar]', content: 'hp=30\nmp=10' },
    { comment: '[initvar] 追加', content: 'hp=99\nsp=5' },
  ]
  assert.deepEqual(parseInitvarEntries(entries), { hp: '99', mp: '10', sp: '5' })
})

test('parseInitvarEntries：非 [initvar] 条目过滤；constant 条目同样读取；__proto__ 不落键', () => {
  assert.deepEqual(parseInitvarEntries([{ comment: '世界观', content: 'hp=1' }]), {})
  assert.deepEqual(
    parseInitvarEntries([{ comment: '[InitVar]', content: 'hp=4', constant: true }]),
    {
      hp: '4',
    }
  )
  const dirty = parseInitvarEntries([
    { comment: '[initvar]', content: '__proto__=polluted\nhp=3\n1bad=x\n=noname' },
  ])
  assert.deepEqual(dirty, { hp: '3' })
  assert.equal({}.polluted, undefined)
  assert.equal(dirty.polluted, undefined)
})

test('parseInitvarEntries：<initvar> 包裹与 ``` 代码围栏只解析正文', () => {
  assert.deepEqual(
    parseInitvarEntries([
      { comment: '[initvar]', content: '<initvar>\nhp=5\nmp=6\n</initvar>' },
      { comment: '[initvar]', content: '```yaml\nsp: 7\n```' },
    ]),
    { hp: '5', mp: '6', sp: '7' }
  )
  assert.deepEqual(parseInitvarEntries([]), {})
  assert.deepEqual(parseInitvarEntries([{ comment: '[initvar]', content: '' }]), {})
})

// ---------- renderChatBubbleHtml 与页面联动 ----------

test('renderCardPageHtml：完整文档骨架（doctype / style / 名字 / 分节 / 气泡 / 页脚）', () => {
  const page = renderCardPageHtml(baseCard(), { userName: 'Bob' })
  assert.ok(page.startsWith('<!doctype html>'))
  assert.ok(page.includes('<html lang="zh-CN">'))
  assert.ok(page.includes('<title>Aria · 预览</title>'))
  assert.equal((page.match(/<style>/g) ?? []).length, 1)
  assert.ok(page.includes(CARD_PAGE_CSS))
  assert.ok(page.includes('<h1 class="rc-name">Aria</h1>'))
  assert.ok(page.includes('<li class="rc-tag">奇幻</li>'))
  assert.ok(page.includes('雨夜的酒馆里，Aria 擦拭长剑。'))
  assert.ok(page.includes('<h2 class="rc-label">描述</h2>'))
  assert.ok(page.includes('冷静、寡言'))
  assert.ok(page.includes('架空都市'))
  assert.ok(page.includes('<div class="bubble"'))
  assert.ok(page.includes('你来了，Bob。'))
  assert.ok(page.includes('由 chat-demo 酒馆生成'))
  assert.ok(page.trimEnd().endsWith('</html>'))
})

test('renderCardPageHtml：头像 data URL 出 img，非 data URL / 空值回退首字色块', () => {
  const withImage = renderCardPageHtml(baseCard({ avatar: 'data:image/png;base64,iVBORw0KG' }), {})
  assert.ok(withImage.includes('<img class="rc-avatar" src="data:image/png;base64,iVBORw0KG"'))
  assert.ok(!withImage.includes('class="rc-avatar rc-avatar--fallback"'))
  const fallback = renderCardPageHtml(baseCard({ avatar: 'https://cdn.example/a.png' }), {})
  assert.ok(!fallback.includes('<img '))
  assert.ok(fallback.includes('class="rc-avatar rc-avatar--fallback"'))
  assert.match(
    fallback,
    /class="rc-avatar rc-avatar--fallback" aria-hidden="true" style="background:#[0-9a-f]{6}">A</
  )
  const anonymous = renderCardPageHtml(baseCard({ name: '', avatar: '' }), {})
  assert.ok(anonymous.includes('>?</span>'))
  assert.ok(anonymous.includes('<title>角色卡 · 预览</title>'))
  assert.ok(anonymous.includes('未命名角色'))
})

test('renderCardPageHtml：greetingIndex 越界钳制（超界 / 负数 / 小数 / 缺省）', () => {
  const pick = (index) =>
    renderCardPageHtml(baseCard(), index === undefined ? {} : { greetingIndex: index })
  assert.ok(pick(99).includes('第三条开场'))
  assert.ok(pick(99).includes('3/3'))
  assert.ok(pick(-5).includes('你来了，User。'))
  assert.ok(pick(undefined).includes('你来了，User。'))
  assert.ok(pick(1).includes('第二条：Aria 与 User'))
  assert.ok(pick(1).includes('2/3'))
  assert.ok(pick(1.9).includes('第二条：Aria 与 User'))
  assert.ok(renderCardPageHtml(baseCard({ greetingIndex: 2 }), {}).includes('第三条开场'))
  assert.ok(
    renderCardPageHtml(baseCard({ greetingIndex: 2 }), { greetingIndex: 0 }).includes(
      '你来了，User。'
    )
  )
  assert.ok(pick(Number.NaN).includes('你来了，User。'))
})

test('renderCardPageHtml：persona 注入与描述宏渲染（非 HTML 一律转义）', () => {
  const page = renderCardPageHtml(
    baseCard({
      name: 'Aria',
      description: '{{char}} 面对 {{persona}}。',
      firstMes: '你好 {{persona}}',
    }),
    { persona: '<i>旅人</i>', userName: 'Bob' }
  )
  assert.ok(page.includes('Aria 面对 &lt;i&gt;旅人&lt;/i&gt;。'))
  assert.ok(page.includes('你好 &lt;i&gt;旅人&lt;/i&gt;'))
  assert.ok(!page.includes('{{persona}}'))
})

test('renderCardPageHtml：所有插值一律 escapeHtml，不给注入留口子', () => {
  const evil = '<img onerror=top(1)>'
  const page = renderCardPageHtml(
    baseCard({ name: evil, description: evil, scenario: evil, personality: evil, firstMes: evil }),
    {}
  )
  assert.ok(page.includes('&lt;img onerror=top(1)&gt;'))
  assert.ok(!page.includes(evil))
})

test('renderCardPageHtml：空分节整节不渲染', () => {
  const page = renderCardPageHtml(baseCard({ personality: '   ', scenario: '', firstMes: '' }), {})
  assert.ok(page.includes('描述'))
  assert.ok(!page.includes('性格'))
  assert.ok(!page.includes('场景'))
  assert.ok(page.includes('<div class="bubble"'))
})

// ---------- CARD_PAGE_CSS ----------

test('CARD_PAGE_CSS：现代卡片页面样式常量（640 居中 / 阴影 / 深色 + 浅色兜底）', () => {
  assert.equal(typeof CARD_PAGE_CSS, 'string')
  assert.ok(CARD_PAGE_CSS.includes('max-width:640px'))
  assert.ok(CARD_PAGE_CSS.includes('box-shadow:0 14px 40px rgba(0,0,0,.45)'))
  assert.ok(CARD_PAGE_CSS.includes('.rc-page'))
  assert.ok(CARD_PAGE_CSS.includes('.rc-avatar'))
  assert.ok(CARD_PAGE_CSS.includes('.rc-tag'))
  assert.ok(CARD_PAGE_CSS.includes('color-scheme:dark'))
  assert.ok(CARD_PAGE_CSS.includes('@media (prefers-color-scheme:light)'))
})
