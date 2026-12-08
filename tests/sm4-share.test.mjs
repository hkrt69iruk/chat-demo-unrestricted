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

const { sm4ExpandKey, sm4EncryptBlock, sm4DecryptBlock, sm4gcm } = await import(
  '../src/services/share/sm4.ts'
)
const { encryptShare, decryptShare } = await import('../src/services/share/crypto.ts')

const hex = (bytes) => [...bytes].map((x) => x.toString(16).padStart(2, '0')).join('')
const unhex = (text) => Uint8Array.from(text.match(/../g).map((x) => parseInt(x, 16)))

// ---------- GB/T 32907-2016 官方向量 ----------

test('SM4 单块加密匹配国标向量', () => {
  const key = unhex('0123456789abcdeffedcba9876543210')
  const rk = sm4ExpandKey(key)
  assert.equal(hex(sm4EncryptBlock(rk, key)), '681edf34d206965e86b3e94f536e4246')
  assert.equal(hex(sm4DecryptBlock(rk, sm4EncryptBlock(rk, key))), hex(key))
})

test('SM4 级联迭代匹配国标 1e6 向量（锁死密钥扩展与轮函数）', () => {
  const key = unhex('0123456789abcdeffedcba9876543210')
  const rk = sm4ExpandKey(key)
  let x = key.slice()
  const block = new Uint8Array(16)
  for (let i = 0; i < 1_000_000; i++) {
    block.set(x)
    x = sm4EncryptBlock(rk, block)
  }
  // GB/T 32907 例2：1e6 次级联
  assert.equal(hex(x), '595298c7c6fd271f0402f804c33d3f66')
})

// ---------- RFC 8998 A.1 SM4-GCM 官方向量 ----------

test('SM4-GCM 匹配 RFC 8998 A.1 向量', () => {
  const a = sm4gcm(
    unhex('0123456789abcdeffedcba9876543210'),
    unhex('00001234567800000000abcd'),
    unhex('feedfacedeadbeeffeedfacedeadbeefabaddad2')
  )
  const pt = unhex(
    'aaaaaaaaaaaaaaaabbbbbbbbbbbbbbbbccccccccccccccccdddddddddddddddd' +
      'eeeeeeeeeeeeeeeeffffffffffffffffeeeeeeeeeeeeeeeeaaaaaaaaaaaaaaaa'
  )
  const out = a.encrypt(pt)
  assert.equal(
    hex(out.subarray(0, out.length - 16)),
    '17f399f08c67d5ee19d0dc9969c4bb7d5fd46fd3756489069157b282bb200735' +
      'd82710ca5c22f0ccfa7cbf93d496ac15a56834cbcf98c397b4024a2691233b8d'
  )
  assert.equal(hex(out.subarray(out.length - 16)), '83de3541e4c2b58177e065a9bf7b62ec')
  assert.equal(hex(a.decrypt(out)), hex(pt))
})

test('SM4-GCM 篡改密文与 AAD 都拒绝', () => {
  const a = sm4gcm(new Uint8Array(16), new Uint8Array(12))
  const out = a.encrypt(new TextEncoder().encode('payload'))
  const bad = out.slice()
  bad[0] ^= 1
  assert.throws(() => a.decrypt(bad))
  const b = sm4gcm(new Uint8Array(16), new Uint8Array(12), new Uint8Array([9]))
  assert.throws(() => b.decrypt(out))
})

test('SM4 参数校验：密钥 16B、nonce 12B', () => {
  assert.throws(() => sm4ExpandKey(new Uint8Array(32)), /16 bytes/)
  assert.throws(() => sm4gcm(new Uint8Array(16), new Uint8Array(8)), /12 bytes/)
})

// ---------- 分享信封：新算法 ----------

test('sm4-gcm / xchacha20-poly1305 / ml-kem-1024 信封 round-trip', async () => {
  const data = new TextEncoder().encode('共享载荷内容'.repeat(40))
  for (const algorithm of ['sm4-gcm', 'xchacha20-poly1305', 'ml-kem-1024']) {
    const { body, secret } = await encryptShare(data, algorithm)
    const back = await decryptShare(body, secret, algorithm)
    assert.equal(new TextDecoder().decode(back), new TextDecoder().decode(data), algorithm)
  }
})

test('信封算法绑定：把 sm4 密文当 aes-gcm 解必须失败', async () => {
  const data = new TextEncoder().encode('x')
  const { body, secret } = await encryptShare(data, 'sm4-gcm')
  await assert.rejects(() => decryptShare(body, secret, 'aes-gcm'))
})

test('xchacha 用 24 字节 nonce，其余用 12 字节', async () => {
  const data = new TextEncoder().encode('x')
  const xc = JSON.parse((await encryptShare(data, 'xchacha20-poly1305')).body)
  const sm = JSON.parse((await encryptShare(data, 'sm4-gcm')).body)
  const b64len = (t) => {
    let b = t.replace(/-/g, '+').replace(/_/g, '/')
    b += '='.repeat((4 - (b.length % 4)) % 4)
    return atob(b).length
  }
  assert.equal(b64len(xc.iv), 24)
  assert.equal(b64len(sm.iv), 12)
})
