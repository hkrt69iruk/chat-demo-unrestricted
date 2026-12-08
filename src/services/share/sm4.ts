/**
 * SM4 分组密码（GB/T 32907-2016）与 SM4-GCM 认证加密（RFC 8998 §3.5.1）。
 *
 * 2.7.49 加密分享新增国密算法：WebCrypto 不支持 SM4，第三方实现不可审计，
 * 故按国标自写——S 盒 / FK 常量照 GB/T 32907 附录，CK 按国标生成规则
 * ck[i][j] = (4i+j)×7 mod 256；GCM 照 NIST SP 800-38D（GHASH 在 GF(2^128)，
 * 多项式 x^128+x^7+x^2+x+1，右乘 0xE1 约简）。
 * 常量表与 GmSSL（Apache-2.0）参考实现逐字节一致，行为由两组权威向量锁死：
 * - GB/T 32907 单块：key=pt=0123456789abcdeffedcba9876543210 → ct=681edf34…4246
 * - RFC 8998 A.1 SM4-GCM 完整向量（含 AAD）
 */

const SBOX = Uint8Array.from([
  0xd6, 0x90, 0xe9, 0xfe, 0xcc, 0xe1, 0x3d, 0xb7,
  0x16, 0xb6, 0x14, 0xc2, 0x28, 0xfb, 0x2c, 0x05,
  0x2b, 0x67, 0x9a, 0x76, 0x2a, 0xbe, 0x04, 0xc3,
  0xaa, 0x44, 0x13, 0x26, 0x49, 0x86, 0x06, 0x99,
  0x9c, 0x42, 0x50, 0xf4, 0x91, 0xef, 0x98, 0x7a,
  0x33, 0x54, 0x0b, 0x43, 0xed, 0xcf, 0xac, 0x62,
  0xe4, 0xb3, 0x1c, 0xa9, 0xc9, 0x08, 0xe8, 0x95,
  0x80, 0xdf, 0x94, 0xfa, 0x75, 0x8f, 0x3f, 0xa6,
  0x47, 0x07, 0xa7, 0xfc, 0xf3, 0x73, 0x17, 0xba,
  0x83, 0x59, 0x3c, 0x19, 0xe6, 0x85, 0x4f, 0xa8,
  0x68, 0x6b, 0x81, 0xb2, 0x71, 0x64, 0xda, 0x8b,
  0xf8, 0xeb, 0x0f, 0x4b, 0x70, 0x56, 0x9d, 0x35,
  0x1e, 0x24, 0x0e, 0x5e, 0x63, 0x58, 0xd1, 0xa2,
  0x25, 0x22, 0x7c, 0x3b, 0x01, 0x21, 0x78, 0x87,
  0xd4, 0x00, 0x46, 0x57, 0x9f, 0xd3, 0x27, 0x52,
  0x4c, 0x36, 0x02, 0xe7, 0xa0, 0xc4, 0xc8, 0x9e,
  0xea, 0xbf, 0x8a, 0xd2, 0x40, 0xc7, 0x38, 0xb5,
  0xa3, 0xf7, 0xf2, 0xce, 0xf9, 0x61, 0x15, 0xa1,
  0xe0, 0xae, 0x5d, 0xa4, 0x9b, 0x34, 0x1a, 0x55,
  0xad, 0x93, 0x32, 0x30, 0xf5, 0x8c, 0xb1, 0xe3,
  0x1d, 0xf6, 0xe2, 0x2e, 0x82, 0x66, 0xca, 0x60,
  0xc0, 0x29, 0x23, 0xab, 0x0d, 0x53, 0x4e, 0x6f,
  0xd5, 0xdb, 0x37, 0x45, 0xde, 0xfd, 0x8e, 0x2f,
  0x03, 0xff, 0x6a, 0x72, 0x6d, 0x6c, 0x5b, 0x51,
  0x8d, 0x1b, 0xaf, 0x92, 0xbb, 0xdd, 0xbc, 0x7f,
  0x11, 0xd9, 0x5c, 0x41, 0x1f, 0x10, 0x5a, 0xd8,
  0x0a, 0xc1, 0x31, 0x88, 0xa5, 0xcd, 0x7b, 0xbd,
  0x2d, 0x74, 0xd0, 0x12, 0xb8, 0xe5, 0xb4, 0xb0,
  0x89, 0x69, 0x97, 0x4a, 0x0c, 0x96, 0x77, 0x7e,
  0x65, 0xb9, 0xf1, 0x09, 0xc5, 0x6e, 0xc6, 0x84,
  0x18, 0xf0, 0x7d, 0xec, 0x3a, 0xdc, 0x4d, 0x20,
  0x79, 0xee, 0x5f, 0x3e, 0xd7, 0xcb, 0x39, 0x48,
])

const FK = [0xa3b1bac6, 0x56aa3350, 0x677d9197, 0xb27022dc]

/** CK[i]：四个字节 (4i+j)×7 mod 256 拼大端 */
const CK: number[] = []
for (let i = 0; i < 32; i++) {
  CK.push(
    (((4 * i + 0) * 7) % 256) * 0x1000000 +
    (((4 * i + 1) * 7) % 256) * 0x10000 +
    (((4 * i + 2) * 7) % 256) * 0x100 +
    (((4 * i + 3) * 7) % 256)
  )
}

const rotl = (x: number, n: number): number => ((x << n) | (x >>> (32 - n))) >>> 0

/** τ 变换：逐字节 S 盒代换 */
const tau = (x: number): number =>
  ((SBOX[(x >>> 24) & 0xff] << 24) ^
    (SBOX[(x >>> 16) & 0xff] << 16) ^
    (SBOX[(x >>> 8) & 0xff] << 8) ^
    SBOX[x & 0xff]) >>>
  0

/** L 线性变换（加密轮） */
const L = (b: number): number =>
  (b ^ rotl(b, 2) ^ rotl(b, 10) ^ rotl(b, 18) ^ rotl(b, 24)) >>> 0

/** L' 线性变换（密钥扩展） */
const LPrime = (b: number): number => (b ^ rotl(b, 13) ^ rotl(b, 23)) >>> 0

/** 密钥扩展：32 轮子密钥 */
export const sm4ExpandKey = (key: Uint8Array): Uint32Array => {
  if (key.length !== 16) {
    throw new Error('sm4: key must be 16 bytes')
  }
  const mk = (i: number): number =>
    ((key[4 * i] << 24) | (key[4 * i + 1] << 16) | (key[4 * i + 2] << 8) | key[4 * i + 3]) >>> 0
  const k = new Uint32Array(36)
  for (let i = 0; i < 4; i++) {
    k[i] = (mk(i) ^ FK[i]) >>> 0
  }
  const rk = new Uint32Array(32)
  for (let i = 0; i < 32; i++) {
    const t = (k[i + 1] ^ k[i + 2] ^ k[i + 3] ^ CK[i]) >>> 0
    k[i + 4] = (k[i] ^ LPrime(tau(t))) >>> 0
    rk[i] = k[i + 4]
  }
  return rk
}

const cryptBlock = (rk: Uint32Array, input: Uint8Array, offset: number, out: Uint8Array, reverse: boolean): void => {
  const x = new Uint32Array(36)
  for (let i = 0; i < 4; i++) {
    const o = offset + 4 * i
    x[i] = ((input[o] << 24) | (input[o + 1] << 16) | (input[o + 2] << 8) | input[o + 3]) >>> 0
  }
  for (let i = 0; i < 32; i++) {
    const t = (x[i + 1] ^ x[i + 2] ^ x[i + 3] ^ rk[reverse ? 31 - i : i]) >>> 0
    x[i + 4] = (x[i] ^ L(tau(t))) >>> 0
  }
  for (let i = 0; i < 4; i++) {
    const w = x[35 - i]
    const o = offset + 4 * i
    out[o] = (w >>> 24) & 0xff
    out[o + 1] = (w >>> 16) & 0xff
    out[o + 2] = (w >>> 8) & 0xff
    out[o + 3] = w & 0xff
  }
}

/** 单块加密（16 字节原地分块，offset 支持批量缓冲） */
export const sm4EncryptBlock = (rk: Uint32Array, block: Uint8Array, offset = 0, out?: Uint8Array): Uint8Array => {
  const target = out ?? new Uint8Array(16)
  cryptBlock(rk, block, offset, target, false)
  return target
}

/** 单块解密（国标：反序子密钥跑同一轮函数） */
export const sm4DecryptBlock = (rk: Uint32Array, block: Uint8Array, offset = 0, out?: Uint8Array): Uint8Array => {
  const target = out ?? new Uint8Array(16)
  cryptBlock(rk, block, offset, target, true)
  return target
}

/* ---------- GCM（NIST SP 800-38D） ---------- */

/** GF(2^128) 乘法：右移法，约简多项式隐含 0xE1（x^128+x^7+x^2+x+1） */
const gmul = (x: Uint8Array, y: Uint8Array): Uint8Array => {
  const z = new Uint8Array(16)
  const v = y.slice()
  for (let i = 0; i < 128; i++) {
    if ((x[i >>> 3] >>> (7 - (i & 7))) & 1) {
      for (let j = 0; j < 16; j++) {
        z[j] ^= v[j]
      }
    }
    const lsb = v[15] & 1
    for (let j = 15; j > 0; j--) {
      v[j] = ((v[j] >>> 1) | ((v[j - 1] & 1) << 7)) & 0xff
    }
    v[0] = v[0] >>> 1
    if (lsb) {
      v[0] ^= 0xe1
    }
  }
  return z
}

/** GHASH：AAD 与密文按 16 字节零填充块依次乘加 */
const ghash = (h: Uint8Array, aad: Uint8Array, ciphertext: Uint8Array): Uint8Array => {
  const y = new Uint8Array(16)
  const feed = (chunk: Uint8Array): void => {
    for (let i = 0; i < 16; i++) {
      y[i] ^= chunk[i]
    }
    const next = gmul(y, h)
    y.set(next)
  }
  const block = new Uint8Array(16)
  for (let off = 0; off < aad.length; off += 16) {
    block.fill(0)
    block.set(aad.subarray(off, Math.min(off + 16, aad.length)))
    feed(block)
  }
  for (let off = 0; off < ciphertext.length; off += 16) {
    block.fill(0)
    block.set(ciphertext.subarray(off, Math.min(off + 16, ciphertext.length)))
    feed(block)
  }
  const lens = new Uint8Array(16)
  const bitsA = aad.length * 8
  const bitsC = ciphertext.length * 8
  for (let i = 0; i < 8; i++) {
    lens[i] = Math.floor(bitsA / 2 ** (56 - 8 * i)) & 0xff
    lens[8 + i] = Math.floor(bitsC / 2 ** (56 - 8 * i)) & 0xff
  }
  feed(lens)
  return y
}

const incr32 = (counter: Uint8Array): void => {
  for (let i = 15; i >= 12; i--) {
    counter[i] = (counter[i] + 1) & 0xff
    if (counter[i] !== 0) {
      break
    }
  }
}

const gctr = (rk: Uint32Array, counter: Uint8Array, input: Uint8Array): Uint8Array => {
  const out = new Uint8Array(input.length)
  const ecb = new Uint8Array(16)
  const stream = new Uint8Array(16)
  for (let off = 0; off < input.length; off += 16) {
    sm4EncryptBlock(rk, counter, 0, ecb)
    stream.set(ecb)
    const end = Math.min(off + 16, input.length)
    for (let i = off; i < end; i++) {
      out[i] = input[i] ^ stream[i - off]
    }
    incr32(counter)
  }
  return out
}

const timingSafeEqual = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) {
    return false
  }
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i]
  }
  return diff === 0
}

/**
 * SM4-GCM AEAD：key 16B、nonce 12B、tag 16B（RFC 8998 §3.5.1 参数）。
 * encrypt 输出密文||tag；decrypt 校验失败抛错。
 */
export const sm4gcm = (
  key: Uint8Array,
  nonce: Uint8Array,
  aad: Uint8Array = new Uint8Array(0)
): { encrypt(plaintext: Uint8Array): Uint8Array; decrypt(ciphertext: Uint8Array): Uint8Array } => {
  if (key.length !== 16) {
    throw new Error('sm4-gcm: key must be 16 bytes')
  }
  if (nonce.length !== 12) {
    throw new Error('sm4-gcm: nonce must be 12 bytes')
  }
  const rk = sm4ExpandKey(key)
  const zero = new Uint8Array(16)
  const h = sm4EncryptBlock(rk, zero)
  const j0 = new Uint8Array(16)
  j0.set(nonce)
  j0[15] = 1
  // GCM 的 CTR 密钥流从 inc32(J0) 起，J0 本身只用于 tag 掩蔽
  const ctr0 = j0.slice()
  incr32(ctr0)
  const tagBlock = sm4EncryptBlock(rk, j0)
  return {
    encrypt(plaintext) {
      const ciphertext = gctr(rk, ctr0.slice(), plaintext)
      const tag = ghash(h, aad, ciphertext)
      for (let i = 0; i < 16; i++) {
        tag[i] ^= tagBlock[i]
      }
      const out = new Uint8Array(ciphertext.length + 16)
      out.set(ciphertext)
      out.set(tag, ciphertext.length)
      return out
    },
    decrypt(input) {
      if (input.length < 16) {
        throw new Error('sm4-gcm: ciphertext too short')
      }
      const ciphertext = input.subarray(0, input.length - 16)
      const expected = input.subarray(input.length - 16)
      const tag = ghash(h, aad, ciphertext)
      for (let i = 0; i < 16; i++) {
        tag[i] ^= tagBlock[i]
      }
      if (!timingSafeEqual(tag, expected)) {
        throw new Error('sm4-gcm: authentication failed')
      }
      return gctr(rk, ctr0.slice(), ciphertext)
    },
  }
}
