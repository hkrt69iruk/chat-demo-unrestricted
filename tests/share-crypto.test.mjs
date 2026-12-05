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

const { buildSharePayload, packSharePayload, unpackSharePayload, encodeSharePayload } = await import(
  '../src/services/share/payload.ts'
)
const { decryptShare, encryptShare, protectShareSecret, unlockShareSecret, SHARE_ENCRYPTION_ALGORITHMS } =
  await import('../src/services/share/crypto.ts')
const { isShareExpired, shareExpiresAt } = await import('../src/services/share/expiry.ts')
const { buildShareHash, parseShareRoute } = await import('../src/services/share/route.ts')
const { BURN_STORAGE_KEY, isShareBurned, markShareBurned } = await import(
  '../src/services/share/burn.ts'
)

const NOW = 1_800_000_000_000

const payload = () =>
  buildSharePayload(
    '加密分享测试',
    [
      { r: 'u', x: '这段对话会被加密后再上传。' },
      { r: 'a', x: '服务端只能看到密文。', c: '先压缩再加密。' },
    ],
    NOW
  )

for (const algorithm of SHARE_ENCRYPTION_ALGORITHMS) {
  test(`加密分享往返（${algorithm}）`, async () => {
    const packed = packSharePayload(payload())
    const { body, secret } = await encryptShare(packed, algorithm)
    // 密文体里不应出现明文
    assert.equal(body.includes('这段对话'), false)
    const decrypted = await decryptShare(body, secret, algorithm)
    assert.deepEqual(Array.from(decrypted), Array.from(packed))
    assert.deepEqual(unpackSharePayload(decrypted), payload())
  })
}

test('密文被篡改或密钥不匹配时解密失败', async () => {
  const packed = packSharePayload(payload())
  const { body, secret } = await encryptShare(packed, 'aes-gcm')
  const parsed = JSON.parse(body)
  const tampered = JSON.stringify({
    ...parsed,
    ct: `${parsed.ct.slice(0, -4)}AAAA`,
  })
  await assert.rejects(decryptShare(tampered, secret, 'aes-gcm'))
  const other = await encryptShare(packed, 'aes-gcm')
  await assert.rejects(decryptShare(body, other.secret, 'aes-gcm'))
})

test('算法不能互换：声明算法与密文体不一致即失败', async () => {
  const packed = packSharePayload(payload())
  const { body, secret } = await encryptShare(packed, 'ecdh-p256')
  await assert.rejects(decryptShare(body, secret, 'aes-gcm'))
  const mlkem = await encryptShare(packed, 'ml-kem-768')
  const parsed = JSON.parse(mlkem.body)
  await assert.rejects(decryptShare(JSON.stringify({ ...parsed, a: 'aes-gcm' }), mlkem.secret, 'aes-gcm'))
})

test('加密后的载荷压缩且体积可控', async () => {
  const turns = []
  for (let index = 0; index < 10; index += 1) {
    turns.push({ r: 'u', x: `第 ${index} 轮：解释一下这段实现的问题` })
    turns.push({ r: 'a', x: '状态更新与持久化耦合过紧，错误分支没有统一收口。'.repeat(4) })
  }
  const packed = packSharePayload(buildSharePayload('评审', turns, NOW))
  const plain = encodeSharePayload(buildSharePayload('评审', turns, NOW))
  const sealed = await encryptShare(packed, 'ml-kem-768')
  assert.ok(packed.length < 4096)
  assert.ok(plain.length > packed.length)
  assert.ok(sealed.body.length < 20000)
})

test('封存路由：算法 / 焚毁 / 密钥材料完整往返', () => {
  const route = {
    kind: 'sealed',
    url: 'https://api.pastes.dev/AbCdEf1234',
    secret: 'c2VjcmV0',
    algorithm: 'ml-kem-768',
    burn: true,
    expiresAt: 1_900_000_000_000,
    password: true,
    salt: 'c2FsdA',
    id: 'share-1',
  }
  const parsed = parseShareRoute(buildShareHash(route))
  assert.deepEqual(parsed, route)
  assert.equal(parseShareRoute(buildShareHash({ ...route, algorithm: 'rc4' })), null)
  assert.equal(parseShareRoute(buildShareHash({ ...route, secret: '' })), null)
  assert.equal(parseShareRoute(buildShareHash({ ...route, url: 'file:///etc/passwd' })), null)
  assert.equal(
    parseShareRoute(buildShareHash({ ...route, burn: false })).burn,
    false
  )
})

test('阅后即焚：本机记录一次后即视为已焚毁', () => {
  const store = new Map()
  const storage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, value),
  }
  assert.equal(isShareBurned('a', storage), false)
  markShareBurned('a', storage)
  markShareBurned('a', storage)
  assert.equal(isShareBurned('a', storage), true)
  assert.equal(isShareBurned('b', storage), false)
  assert.deepEqual(JSON.parse(store.get(BURN_STORAGE_KEY)), ['a'])
  // 损坏的存储内容不应抛错
  store.set(BURN_STORAGE_KEY, '{oops')
  assert.equal(isShareBurned('a', storage), false)
  assert.equal(isShareBurned('a', null), false)
})

test('访问密码：正确密码还原密钥材料，错误密码失败', async () => {
  const packed = packSharePayload(payload())
  const { body, secret } = await encryptShare(packed, 'aes-gcm')
  const guarded = await protectShareSecret(secret, 'correct horse battery staple')
  assert.notEqual(guarded.secret, secret)
  assert.ok(guarded.salt.length > 0)
  const restored = await unlockShareSecret(guarded.secret, guarded.salt, 'correct horse battery staple')
  assert.equal(restored, secret)
  const decrypted = await decryptShare(body, restored, 'aes-gcm')
  assert.deepEqual(Array.from(decrypted), Array.from(packed))
  await assert.rejects(unlockShareSecret(guarded.secret, guarded.salt, 'wrong password'))
})

test('有效期：过期时间写进载荷并可按时间判断', () => {
  const expiresAt = shareExpiresAt('1h', NOW)
  assert.equal(expiresAt, NOW + 3600 * 1000)
  const payloadWithExpiry = buildSharePayload('x', [{ r: 'u', x: 'hi' }], NOW, expiresAt)
  assert.equal(payloadWithExpiry.expiresAt, expiresAt)
  const roundTrip = unpackSharePayload(packSharePayload(payloadWithExpiry))
  assert.equal(roundTrip.expiresAt, expiresAt)
  assert.equal(isShareExpired(expiresAt, NOW + 1), false)
  assert.equal(isShareExpired(expiresAt, expiresAt + 1), true)
  assert.equal(isShareExpired(undefined, NOW), false)
  assert.equal(shareExpiresAt('never'), 0)
})
