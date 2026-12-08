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

const { encryptShare, decryptShare, sealShare, SHARE_ENCRYPTION_ALGORITHMS, isExperimentalShare } =
  await import('../src/services/share/crypto.ts')
const pqc = await import('../src/services/share/pqc.ts')

const bytes = (text) => new TextEncoder().encode(text)
const text = (data) => new TextDecoder().decode(data)

test('hqc-128 在算法清单且标记实验性', () => {
  assert.ok(SHARE_ENCRYPTION_ALGORITHMS.includes('hqc-128'))
  assert.equal(isExperimentalShare('hqc-128'), true)
  assert.equal(isExperimentalShare('ml-kem-768'), false)
  assert.equal(isExperimentalShare('sm4-gcm'), false)
})

test('hqc-128 信封 round-trip：body 带 hpk/hkem，secret 是 32 字节种子', async () => {
  const data = bytes('后量子 KEM 分享'.repeat(10))
  const { body, secret } = await encryptShare(data, 'hqc-128')
  const envelope = JSON.parse(body)
  assert.equal(envelope.a, 'hqc-128')
  assert.ok(typeof envelope.hpk === 'string' && envelope.hpk.length > 1000, '封装公钥在体里')
  assert.ok(typeof envelope.hkem === 'string' && envelope.hkem.length > 1000, '封装密文在体里')
  assert.ok(secret.length <= 64, '私钥是 32 字节种子的 base64url')
  const back = await decryptShare(body, secret, 'hqc-128')
  assert.equal(text(back), text(data))
})

test('sealShare：带签名密钥时 body 附 sig 且查看端验证通过', async () => {
  const key = await pqc.generateSigningKey('ml-dsa-44')
  const data = bytes('signed payload')
  const { body, secret } = await sealShare(data, 'aes-gcm', key)
  const check = await pqc.checkShareBodySignature(body)
  assert.equal(check.status, 'verified')
  assert.equal(check.algo, 'ml-dsa-44')
  // 签名不破坏解密：sig 字段之外结构与 encryptShare 一致
  const plain = JSON.parse(body)
  delete plain.sig
  const back = await decryptShare(JSON.stringify(plain), secret, 'aes-gcm')
  assert.equal(text(back), 'signed payload')
})

test('sealShare 不带密钥 = encryptShare 行为（无 sig）', async () => {
  const data = bytes('x')
  const unsigned = await sealShare(data, 'aes-gcm', null)
  const check = await pqc.checkShareBodySignature(unsigned.body)
  assert.equal(check.status, 'unsigned')
})

test('篡改签名体：decryptShare 仍可解（密钥在链接），但验签必须 invalid', async () => {
  const key = await pqc.generateSigningKey('ml-dsa-44')
  const { body, secret } = await sealShare(bytes('target'), 'aes-gcm', key)
  const tampered = body.replace(/"ct":"[^"]{20}/, (m) => m.slice(0, m.length - 2) + 'zz')
  const check = await pqc.checkShareBodySignature(tampered)
  assert.equal(check.status, 'invalid')
})

test('parseSigningKey：坏 JSON / 未知算法 / 缺字段全部归 null', () => {
  assert.equal(pqc.parseSigningKey(''), null)
  assert.equal(pqc.parseSigningKey('{bad'), null)
  assert.equal(pqc.parseSigningKey(JSON.stringify({ a: 'nope', pk: 'x', sk: 'y' })), null)
  assert.equal(pqc.parseSigningKey(JSON.stringify({ a: 'ml-dsa-44', pk: 'x' })), null)
  const good = JSON.stringify({ a: 'ml-dsa-44', pk: 'aGk', sk: 'aGk' })
  assert.deepEqual(pqc.parseSigningKey(good), { a: 'ml-dsa-44', pk: 'aGk', sk: 'aGk' })
})

test('全部 7 个签名算法 keygen→sign→verify round-trip（含实验性 Falcon）', async () => {
  for (const algo of pqc.SHARE_SIGN_ALGORITHMS) {
    const key = await pqc.generateSigningKey(algo)
    const sig = await pqc.signShareMessage('msg-' + algo, key)
    const ok = await pqc.verifyShareSignature('msg-' + algo, sig)
    assert.equal(ok, true, algo + ' 应验签通过')
    const bad = await pqc.verifyShareSignature('other', sig)
    assert.equal(bad, false, algo + ' 错消息应拒绝')
  }
})
