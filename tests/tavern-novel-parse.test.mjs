/**
 * Adapted from rolecard-editor (MIT, Copyright (c) 2026 axxdllw)
 * https://github.com/axxdllw/rolecard-editor
 *
 * 小说转卡解析层（src/services/tavern/novelParse.ts）的行为测试。
 * EPUB 用例在测试内用 CompressionStream('deflate-raw') 手工构造最小 zip，不依赖 fflate。
 */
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
  detectFormat,
  decodeText,
  splitChapters,
  stripHtml,
  parseEpub,
  parseNovelFile,
  unzipEntries,
  isChapterHeading,
  countWords,
  fileBaseName,
  hasInflateSupport,
  NOVEL_MAX_FILE_BYTES,
  NOVEL_MAX_CHAPTERS,
  NOVEL_MAX_TOTAL_CHARS,
} = await import('../src/services/tavern/novelParse.ts')

const enc = new TextEncoder()
const utf8 = (s) => enc.encode(s)
const raw = (arr) => Uint8Array.from(arr)

// ---------- 手工构造 ZIP（stored + deflate-raw） ----------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes) {
  let c = 0xffffffff
  for (const b of bytes) {
    c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

async function deflateRawBytes(bytes) {
  const source = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
  const body = await new Response(
    source.pipeThrough(new CompressionStream('deflate-raw'))
  ).arrayBuffer()
  return new Uint8Array(body)
}

function concat(parts) {
  let size = 0
  for (const p of parts) {
    size += p.length
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** entries: [{ name, data, stored? }] —— 与解析层约定一致：中央目录带真实尺寸，无数据描述符 */
async function buildZip(entries) {
  const locals = []
  const centrals = []
  let offset = 0

  for (const entry of entries) {
    const nameBytes = utf8(entry.name)
    const payload = entry.stored ? entry.data : await deflateRawBytes(entry.data)
    const method = entry.stored ? 0 : 8
    const crc = crc32(entry.data)

    const local = new Uint8Array(30 + nameBytes.length + payload.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, 0, true)
    lv.setUint16(8, method, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, payload.length, true)
    lv.setUint32(22, entry.data.length, true)
    lv.setUint16(26, nameBytes.length, true)
    local.set(nameBytes, 30)
    local.set(payload, 30 + nameBytes.length)
    locals.push(local)

    const central = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, 0, true)
    cv.setUint16(10, method, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, payload.length, true)
    cv.setUint32(24, entry.data.length, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint32(42, offset, true)
    central.set(nameBytes, 46)
    centrals.push(central)

    offset += local.length
  }

  const centralDir = concat(centrals)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, centralDir.length, true)
  ev.setUint32(16, offset, true)

  return concat([...locals, centralDir, eocd])
}

const CONTAINER_XML =
  '<?xml version="1.0" encoding="UTF-8"?>' +
  '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">' +
  '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>' +
  '</container>'

const OPF_XML =
  '<?xml version="1.0" encoding="UTF-8"?>' +
  '<package version="3.0" xmlns="http://www.idpf.org/2007/opf" unique-identifier="id">' +
  '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>测试书名</dc:title>' +
  '<dc:creator>某作者</dc:creator></metadata>' +
  '<manifest>' +
  '<item id="c1" href="text/chap1.xhtml" media-type="application/xhtml+xml"/>' +
  '<item id="c2" href="text/../chap2.xhtml" media-type="application/xhtml+xml"/>' +
  '<item id="css" href="style/book.css" media-type="text/css"/>' +
  '<item id="img" href="images/cover.png" media-type="image/png"/>' +
  '</manifest>' +
  '<spine toc="ncx"><itemref idref="c2"/><itemref idref="c1"/></spine>' +
  '</package>'

const CHAP1_XHTML =
  '<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head>' +
  '<title>第一章 起风</title><style>p{color:red}</style></head><body>' +
  '<h1>第一章 起风</h1><p>甲段一</p><p>甲&nbsp;段二</p><!--广告--></body></html>'

const CHAP2_XHTML =
  '<html><head><title>第二章 落雨</title></head><body>' +
  '<h1>第二章 落雨</h1><p>乙段一</p><p>乙段二</p><p>乙段三</p></body></html>'

async function minimalEpub() {
  return buildZip([
    { name: 'mimetype', data: utf8('application/epub+zip'), stored: true },
    { name: 'META-INF/container.xml', data: utf8(CONTAINER_XML) },
    { name: 'OEBPS/style/book.css', data: utf8('body{margin:0}') },
    { name: 'OEBPS/images/cover.png', data: raw([0x89, 0x50, 0x4e, 0x47]) },
    { name: 'OEBPS/content.opf', data: utf8(OPF_XML) },
    { name: 'OEBPS/chap2.xhtml', data: utf8(CHAP2_XHTML) },
    { name: 'OEBPS/text/chap1.xhtml', data: utf8(CHAP1_XHTML) },
  ])
}

// ---------- detectFormat ----------

test('detectFormat：ZIP 魔数 PK\\x03\\x04 一律先判 epub，后缀不参与', () => {
  assert.equal(detectFormat('book.docx', raw([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4])), 'epub')
  assert.equal(detectFormat('no-extension', raw([0x50, 0x4b, 0x03, 0x04])), 'epub')
  assert.equal(detectFormat('book.txt', raw([0x50, 0x4b, 0x03, 0x04, 0])), 'epub')
})

test('detectFormat：后缀映射 txt / md / markdown / html / htm / xhtml / epub', () => {
  const text = utf8('第一章 起风\n正文内容。')
  assert.equal(detectFormat('novel.txt', text), 'txt')
  assert.equal(detectFormat('NOVEL.MD', text), 'md')
  assert.equal(detectFormat('novel.markdown', text), 'md')
  assert.equal(detectFormat('page.html', text), 'html')
  assert.equal(detectFormat('page.HTM', text), 'html')
  assert.equal(detectFormat('page.xhtml', text), 'html')
  assert.equal(detectFormat('book.epub', text), 'epub')
  assert.equal(detectFormat('dir/小说.txt', text), 'txt')
})

test('detectFormat：无后缀时嗅探 HTML 标签密度', () => {
  const page =
    '<!DOCTYPE html><html><body><p>一</p><p>二</p><div>三</div><h1>四</h1><br/><p>五</p></body></html>'
  assert.equal(detectFormat('no-extension', utf8(page)), 'html')
  assert.equal(detectFormat('mystery.bin', utf8('<html><body><p>x</p></body></html>')), 'html')
  assert.equal(
    detectFormat('mystery.bin', utf8('<p>一</p><p>二</p><p>三</p><p>四</p><p>五</p>')),
    'html'
  )
})

test('detectFormat：认不出来返回 null', () => {
  assert.equal(detectFormat('novel', utf8('从前有座山，山里有个庙。')), null)
  assert.equal(detectFormat('book.pdf', utf8('%PDF-1.4 正文')), null)
  assert.equal(detectFormat('empty.txt', new Uint8Array(0)), 'txt')
  assert.equal(detectFormat('empty-none', new Uint8Array(0)), null)
  assert.equal(detectFormat('archive.zip', utf8('not a zip at all')), null)
})

test('detectFormat：坏内容但后缀是 .epub 仍走 epub，交给解析层报中文错', () => {
  assert.equal(detectFormat('broken.epub', utf8('这根本不是压缩包')), 'epub')
  assert.equal(detectFormat('broken.html', utf8('没有标签的正文')), 'html')
})

// ---------- decodeText ----------

test('decodeText：BOM 优先且被剥离', () => {
  assert.equal(decodeText(raw([0xef, 0xbb, 0xbf, 0x41, 0x42])), 'AB')
  assert.equal(decodeText(raw([0xef, 0xbb, 0xbf])), '')
  assert.equal(decodeText(utf8('第一章 起风\n正文。')), '第一章 起风\n正文。')
})

test('decodeText：UTF-16LE / UTF-16BE BOM', () => {
  const le = raw([0xff, 0xfe, 0x41, 0x00, 0x2d, 0x4e])
  const be = raw([0xfe, 0xff, 0x00, 0x41, 0x4e, 0x2d])
  assert.equal(decodeText(le), 'A中')
  assert.equal(decodeText(be), 'A中')
})

test('decodeText：非 UTF-8 中文回退 GBK', () => {
  // GBK：第一章 风起 / 正文！ / 第二章
  const gbk = raw([
    0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x20, 0xb7, 0xe7, 0xc6, 0xf0, 0x0a, 0xd5, 0xfd, 0xce, 0xc4,
    0xa3, 0xa1,
  ])
  assert.equal(decodeText(gbk), '第一章 风起\n正文！')
  assert.throws(() => new TextDecoder('utf-8', { fatal: true }).decode(gbk))
})

test('decodeText：GBK 也解不出的坏字节不抛错，退化为替换符', () => {
  const broken = raw([0x41, 0xff, 0x42, 0xfe, 0xff, 0xff, 0xc3, 0x28])
  const out = decodeText(broken)
  assert.equal(typeof out, 'string')
  assert.ok(out.includes('A'))
  assert.ok(out.includes('\uFFFD'))
  assert.equal(decodeText(new Uint8Array(0)), '')
})

// ---------- splitChapters ----------

test('splitChapters：中文卷章，卷标题不产出空章', () => {
  const text = '第一卷 山\n第一章 起风\n正文一。\n第二章 落雨\n正文二。'
  const chapters = splitChapters(text)
  assert.deepEqual(
    chapters.map((c) => c.title),
    ['第一章 起风', '第二章 落雨']
  )
  assert.equal(chapters[0].text, '正文一。')
  assert.equal(chapters[1].words, 4)
})

test('splitChapters：Chapter N / CHAPTER IV 英文标题', () => {
  const chapters = splitChapters('Chapter 1: Dawn\nalpha text\nCHAPTER IV\nbeta text')
  assert.deepEqual(
    chapters.map((c) => c.title),
    ['Chapter 1: Dawn', 'CHAPTER IV']
  )
  assert.equal(chapters[0].text, 'alpha text')
  assert.equal(chapters[1].text, 'beta text')
})

test('splitChapters：序章 / 楔子 / 尾声 / 番外 特殊标题成章', () => {
  const chapters = splitChapters('楔子\n旧事\n第一章 起\n甲\n尾声\n别后\n番外 若爱\n乙')
  assert.deepEqual(
    chapters.map((c) => c.title),
    ['楔子', '第一章 起', '尾声', '番外 若爱']
  )
})

test('splitChapters：标题前的内容并入（开头）', () => {
  const chapters = splitChapters('书名：测试\n作者：某人\n第一章 起\n甲')
  assert.deepEqual(
    chapters.map((c) => c.title),
    ['（开头）', '第一章 起']
  )
  assert.equal(chapters[0].text, '书名：测试\n作者：某人')
})

test('splitChapters：无命中标题时按空行分段聚合到单章「全文」', () => {
  const text = '第一段内容。\n\n第二段内容。\n\n\n第三段内容。'
  const chapters = splitChapters(text)
  assert.equal(chapters.length, 1)
  assert.equal(chapters[0].title, '全文')
  assert.equal(chapters[0].text, '第一段内容。\n第二段内容。\n第三段内容。')
  assert.equal(chapters[0].words, countWords(text))
})

test('splitChapters：words 是非空白字符数（空格/换行/全角空格不计）', () => {
  const chapters = splitChapters('第一章 起\n甲 乙\n\n丙\u3000丁\n', '第一章 起')
  assert.equal(chapters.length, 1)
  assert.equal(chapters[0].title, '全文')
  assert.equal(chapters[0].text, '甲 乙\n丙\u3000丁')
  assert.equal(chapters[0].words, 4)
  assert.equal(countWords('a b\tc\nd\u3000e'), 5)
})

test('splitChapters：数字标题行成章，中文数字单字行不算标题', () => {
  assert.deepEqual(
    splitChapters('1. 起风\n甲\n2. 落雨\n乙').map((c) => c.title),
    ['1. 起风', '2. 落雨']
  )
  assert.deepEqual(
    splitChapters('1\n甲\n2\n乙').map((c) => c.title),
    ['1', '2']
  )
  // 独立成行的「一」「二」是正文常见短句，不能当章节界
  assert.equal(splitChapters('一\n正文一二三\n二\n正文四五六').length, 1)
})

test('splitChapters：titleHint 与首行一致时剔除书名行', () => {
  const text = '风起长林\n第一章 相遇\n甲\n第二章 别离\n乙'
  assert.deepEqual(
    splitChapters(text, '风起长林').map((c) => c.title),
    ['第一章 相遇', '第二章 别离']
  )
  assert.equal(
    splitChapters(text).some((c) => c.title === '（开头）'),
    true
  )
})

test('splitChapters：句子结尾的行不作标题；markdown 井号标题成章', () => {
  assert.equal(isChapterHeading('第一章的故事发生在春天。'), null)
  assert.equal(isChapterHeading('第 1 章'), null)
  assert.equal(isChapterHeading('这是一段普通得不能再普通的正文'), null)
  assert.equal(isChapterHeading('# 第一卷 山'), 'volume')
  assert.equal(isChapterHeading('## 楔子'), 'chapter')
  const chapters = splitChapters('# 笔记\n## 第一章 起\n甲\n## 第二章 落\n乙')
  assert.deepEqual(
    chapters.map((c) => c.title),
    ['第一章 起', '第二章 落']
  )
})

test('splitChapters：空文本与全空白文本返回空数组', () => {
  assert.deepEqual(splitChapters(''), [])
  assert.deepEqual(splitChapters('\n\n \u3000\n'), [])
})

// ---------- stripHtml ----------

test('stripHtml：命名实体与数字实体解码，未知实体原样保留', () => {
  const out = stripHtml(
    '<p>a&nbsp;b &amp; c &lt;d&gt; &quot;e&quot; &#39;f&#39; &#x4E2D; &#20013; &unknown; &ampamp;</p>'
  )
  assert.equal(out, 'a b & c <d> "e" \'f\' 中 中 &unknown; &ampamp;')
})

test('stripHtml：script / style / head / 注释整块剥离', () => {
  const html =
    '<html><head><title>标题不进正文</title><script>if(1<2){var a="</p>"}</script>' +
    '<style>p{margin:0}</style></head><body><!--注释里的话-->可见段落</body></html>'
  assert.equal(stripHtml(html), '可见段落')
})

test('stripHtml：块级标签转换行，行内标签只剥离', () => {
  const html = '<p>前<span>中</span>后</p><div>独立行</div>接<br/>换行<li>甲</li><li>乙</li>'
  assert.equal(stripHtml(html), '前中后\n独立行\n接\n换行\n甲\n乙')
})

test('stripHtml：嵌套结构、注音标签与属性里的尖括号', () => {
  const html =
    '<div class="a" title="x>y"><p>正文<ruby>重<rt>chong</rt><rp>(</rp></ruby>音</p>' +
    '<blockquote><p>引用</p></blockquote></div>'
  assert.equal(stripHtml(html), '正文重音\n引用')
  assert.equal(stripHtml(''), '')
})

// ---------- EPUB ----------

test('parseEpub：container.xml → OPF → spine 顺序 + 章节标题与文本', async () => {
  const bytes = await minimalEpub()
  const novel = await parseEpub(bytes)
  assert.equal(novel.format, 'epub')
  assert.equal(novel.title, '测试书名')
  assert.equal(novel.truncated, undefined)
  // spine 顺序是 c2 → c1，与包内文件顺序相反
  assert.deepEqual(
    novel.chapters.map((c) => c.title),
    ['第二章 落雨', '第一章 起风']
  )
  assert.equal(novel.chapters[0].text, '乙段一\n乙段二\n乙段三')
  assert.equal(novel.chapters[0].words, 9)
  assert.equal(novel.chapters[1].text, '甲段一\n甲 段二')
  assert.equal(
    novel.totalWords,
    novel.chapters.reduce((s, c) => s + c.words, 0)
  )
  assert.equal(novel.totalWords, 15)
})

test('parseEpub：href 相对路径与 ../ 归一化，缺失章节跳过', async () => {
  const opf =
    '<package><metadata></metadata><manifest>' +
    '<item id="miss" href="OEBPS/gone.xhtml" media-type="application/xhtml+xml"/>' +
    '<item id="c1" href="text/../text/chap1.xhtml" media-type="application/xhtml+xml"/>' +
    '</manifest><spine><itemref idref="miss"/><itemref idref="c1"/></spine></package>'
  const bytes = await buildZip([
    { name: 'mimetype', data: utf8('application/epub+zip'), stored: true },
    { name: 'META-INF/container.xml', data: utf8(CONTAINER_XML) },
    { name: 'OEBPS/content.opf', data: utf8(opf) },
    { name: 'OEBPS/text/chap1.xhtml', data: utf8(CHAP1_XHTML) },
  ])
  const novel = await parseEpub(bytes)
  assert.deepEqual(
    novel.chapters.map((c) => c.title),
    ['第一章 起风']
  )
  assert.equal(novel.title, '未命名小说')
})

test('parseEpub：单个章节文件里含多个标题时二次细分', async () => {
  const inner =
    '<html><head><title>合集</title></head><body><h1>卷一 起</h1>' +
    '<h2>第一章 甲</h2><p>甲正文</p><h2>第二章 乙</h2><p>乙正文</p></body></html>'
  const opf =
    '<package><metadata><dc:title xmlns:dc="http://purl.org/dc/elements/1.1/">合集书</dc:title></metadata>' +
    '<manifest><item id="a" href="one.xhtml" media-type="application/xhtml+xml"/></manifest>' +
    '<spine><itemref idref="a"/></spine></package>'
  const bytes = await buildZip([
    { name: 'mimetype', data: utf8('application/epub+zip'), stored: true },
    {
      name: 'META-INF/container.xml',
      data: utf8(CONTAINER_XML.replace('OEBPS/content.opf', 'content.opf')),
    },
    { name: 'content.opf', data: utf8(opf) },
    { name: 'one.xhtml', data: utf8(inner) },
  ])
  const novel = await parseEpub(bytes)
  assert.equal(novel.title, '合集书')
  assert.deepEqual(
    novel.chapters.map((c) => c.title),
    ['第一章 甲', '第二章 乙']
  )
  assert.equal(novel.chapters[0].text, '甲正文')
})

test('unzipEntries：stored 条目原样返回，deflate 条目解压还原，含被 EPUB 跳过的资源', async () => {
  const bytes = await minimalEpub()
  const entries = await unzipEntries(bytes)
  assert.equal(entries.has('mimetype'), true)
  assert.deepEqual([...entries.get('mimetype')], [...utf8('application/epub+zip')])
  assert.deepEqual([...entries.get('OEBPS/chap2.xhtml')], [...utf8(CHAP2_XHTML)])
  assert.deepEqual([...entries.get('OEBPS/images/cover.png')], [0x89, 0x50, 0x4e, 0x47])
  assert.equal(entries.has('OEBPS/style/book.css'), true)
  assert.equal(entries.has('META-INF/container.xml'), true)
  assert.equal(entries.get('nope.xhtml'), undefined)
})

test('parseEpub：坏 ZIP / 缺 OPF / 空包抛中文错误', async () => {
  await assert.rejects(
    () => parseEpub(raw([0x50, 0x4b, 0x03, 0x04, 9, 9, 9, 9])),
    /EPUB 压缩包已损坏/
  )
  await assert.rejects(() => parseEpub(utf8('完个屁的压缩包')), /EPUB 压缩包已损坏/)
  const noOpf = await buildZip([
    { name: 'mimetype', data: utf8('application/epub+zip'), stored: true },
  ])
  await assert.rejects(() => parseEpub(noOpf), /找不到内容清单（OPF）/)
  const noSpine = await buildZip([
    { name: 'mimetype', data: utf8('application/epub+zip'), stored: true },
    {
      name: 'content.opf',
      data: utf8('<package><metadata><title>无 spine</title></metadata></package>'),
    },
  ])
  await assert.rejects(() => parseEpub(noSpine), /缺少阅读顺序（spine）/)
  await assert.rejects(() => parseEpub(new Uint8Array(0)), /EPUB 文件是空的/)
})

test('parseEpub：条目被截断时按损坏处理，不解出半章', async () => {
  const bytes = await minimalEpub()
  await assert.rejects(() => parseEpub(bytes.subarray(0, bytes.length - 40)), /EPUB 压缩包已损坏/)
})

test('parseEpub：缺 DecompressionStream 时抛中文错误（stored 的 mimetype 不受影响）', async () => {
  const bytes = await minimalEpub()
  const original = globalThis.DecompressionStream
  delete globalThis.DecompressionStream
  try {
    assert.equal(hasInflateSupport(), false)
    await assert.rejects(() => parseEpub(bytes), /缺少 DecompressionStream/)
  } finally {
    globalThis.DecompressionStream = original
  }
  assert.equal(hasInflateSupport(), true)
})

// ---------- parseNovelFile 分发 ----------

test('parseNovelFile：txt 分发，GBK 编码 + 文件名做书名', async () => {
  const gbk = raw([
    0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x20, 0xb7, 0xe7, 0xc6, 0xf0, 0x0a, 0xd5, 0xfd, 0xce, 0xc4,
    0xa3, 0xa1, 0x0a, 0xb5, 0xda, 0xb6, 0xfe, 0xd5, 0xc2, 0x0a, 0xd5, 0xfd, 0xce, 0xc4, 0xa3, 0xa1,
  ])
  const novel = await parseNovelFile('长篇/风起 GBK.txt', gbk)
  assert.equal(novel.format, 'txt')
  assert.equal(novel.title, '风起 GBK')
  assert.deepEqual(
    novel.chapters.map((c) => c.title),
    ['第一章 风起', '第二章']
  )
  assert.equal(fileBaseName('a/b/小说.epub'), '小说')
})

test('parseNovelFile：html 分发，<title> 优先于文件名', async () => {
  const html =
    '<html><head><title>网页书名</title></head><body><h1>第一章 A</h1><p>一</p>' +
    '<h1>第二章 B</h1><p>二</p></body></html>'
  const novel = await parseNovelFile('page.html', utf8(html))
  assert.equal(novel.format, 'html')
  assert.equal(novel.title, '网页书名')
  assert.deepEqual(
    novel.chapters.map((c) => c.title),
    ['第一章 A', '第二章 B']
  )
  assert.equal(novel.chapters[0].text, '一')
})

test('parseNovelFile：md 分发，井号标题成章', async () => {
  const novel = await parseNovelFile('note.md', utf8('# 旧事\n## 第一章 起\n甲\n## 第二章 落\n乙'))
  assert.equal(novel.format, 'md')
  assert.equal(novel.title, 'note')
  assert.deepEqual(
    novel.chapters.map((c) => c.title),
    ['第一章 起', '第二章 落']
  )
})

test('parseNovelFile：epub 分发（魔数命中），无元数据书名时用文件名', async () => {
  const opf =
    '<package><metadata></metadata><manifest>' +
    '<item id="c1" href="text/chap1.xhtml" media-type="application/xhtml+xml"/></manifest>' +
    '<spine><itemref idref="c1"/></spine></package>'
  const bytes = await buildZip([
    { name: 'mimetype', data: utf8('application/epub+zip'), stored: true },
    { name: 'META-INF/container.xml', data: utf8(CONTAINER_XML) },
    { name: 'OEBPS/content.opf', data: utf8(opf) },
    { name: 'OEBPS/text/chap1.xhtml', data: utf8(CHAP1_XHTML) },
  ])
  const novel = await parseNovelFile('兜底书名.epub', bytes)
  assert.equal(novel.format, 'epub')
  assert.equal(novel.title, '兜底书名')
  assert.deepEqual(
    novel.chapters.map((c) => c.title),
    ['第一章 起风']
  )
})

test('parseNovelFile：不支持的格式与空正文抛中文错误', async () => {
  await assert.rejects(
    () => parseNovelFile('novel.pdf', utf8('%PDF-1.4 正文')),
    /不支持的小说文件格式/
  )
  await assert.rejects(
    () => parseNovelFile('novel.mobi', utf8('MOBI 正文')),
    /不支持的小说文件格式/
  )
  await assert.rejects(() => parseNovelFile('empty.txt', new Uint8Array(0)), /没有读到正文/)
  await assert.rejects(() => parseNovelFile('blank.txt', utf8('\n\n   \n')), /没有读到正文/)
  await assert.rejects(
    () => parseNovelFile('only.html', utf8('<html><body><!--空--></body></html>')),
    /没有读到正文/
  )
})

test('parseNovelFile：总字符超 4,000,000 截断并置 truncated', async () => {
  const novel = await parseNovelFile('huge.txt', utf8('x'.repeat(NOVEL_MAX_TOTAL_CHARS + 500_000)))
  assert.equal(novel.truncated, true)
  assert.equal(novel.chapters.length, 1)
  assert.equal(novel.chapters[0].text.length, NOVEL_MAX_TOTAL_CHARS)
  assert.equal(novel.totalWords, NOVEL_MAX_TOTAL_CHARS)
})

test('parseNovelFile：章节数超 2000 截断并置 truncated', async () => {
  const lines = []
  for (let i = 1; i <= NOVEL_MAX_CHAPTERS + 5; i++) {
    lines.push(`第${i}章`, `正文${i}。`)
  }
  const novel = await parseNovelFile('many.txt', utf8(lines.join('\n')))
  assert.equal(novel.chapters.length, NOVEL_MAX_CHAPTERS)
  assert.equal(novel.truncated, true)
  assert.equal(novel.chapters[NOVEL_MAX_CHAPTERS - 1].title, `第${NOVEL_MAX_CHAPTERS}章`)
})

test('parseNovelFile：单文件超过 32MB 抛中文错误', async () => {
  assert.equal(NOVEL_MAX_FILE_BYTES, 32 * 1024 * 1024)
  await assert.rejects(
    () => parseNovelFile('huge.txt', new Uint8Array(NOVEL_MAX_FILE_BYTES + 1)),
    /超过 32MB 上限/
  )
})
