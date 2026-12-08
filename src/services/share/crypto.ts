import { ml_kem1024, ml_kem768 } from '@noble/post-quantum/ml-kem.js'
import {
  hqcDecapsulate,
  hqcEncapsulate,
  hqcGenerateKeyPair,
  signShareBody,
  type ShareSigningKey,
} from './pqc.js'
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js'
import { sm4gcm } from './sm4.js'
import { fromBase64Url, toBase64Url } from './payload.js'

/**
 * 加密分享（POC）：先用随机密钥把载荷加密，再把密钥材料放进链接的 # 片段。
 * 思路来自 enclosed（https://github.com/CorentinTh/enclosed）：服务端只存密文，
 * 链接片段不进服务器。区别是这里没有自建后端，密文放在第三方粘贴服务上。
 *
 * 只提供安全算法：AES-256-GCM、RSA-OAEP（SHA-256 / 3072 位）、
 * ECDH P-256 + HKDF-SHA-256、ML-KEM-768 / ML-KEM-1024（后量子，NIST FIPS 203）、
 * XChaCha20-Poly1305（24 字节随机 nonce，无计数器重用风险）、
 * SM4-GCM（国密 GB/T 32907 分组 + RFC 8998 GCM 模式，本地自写实现）。
 * 不提供 RSA-PKCS#1 v1.5、ECB、1024 位 RSA、MD5/SHA-1 之类的不安全组合。
 */
export type ShareEncryption =
  | 'aes-gcm'
  | 'rsa-oaep'
  | 'ecdh-p256'
  | 'ml-kem-768'
  | 'ml-kem-1024'
  | 'xchacha20-poly1305'
  | 'sm4-gcm'
  | 'hqc-128'

/** 设置里可选的加密方式；'none' 表示沿用纯压缩载荷 */
export type ShareEncryptionChoice = 'none' | ShareEncryption

export const SHARE_ENCRYPTION_ALGORITHMS: readonly ShareEncryption[] = [
  'aes-gcm',
  'rsa-oaep',
  'ecdh-p256',
  'ml-kem-768',
  'ml-kem-1024',
  'xchacha20-poly1305',
  'sm4-gcm',
  'hqc-128',
]

/** 无正式标准的套件（HQC 是 NIST 附加标准化候选，FIPS 未发布）：界面标「实验性」 */
export const EXPERIMENTAL_SHARE_ALGORITHMS: readonly ShareEncryption[] = ['hqc-128']

export const isExperimentalShare = (value: ShareEncryption): boolean =>
  EXPERIMENTAL_SHARE_ALGORITHMS.includes(value)

export const isShareEncryption = (value: unknown): value is ShareEncryption =>
  typeof value === 'string' && (SHARE_ENCRYPTION_ALGORITHMS as readonly string[]).includes(value)

const ENVELOPE_VERSION = 1
/** PBKDF2 迭代次数：OWASP 对 PBKDF2-HMAC-SHA256 的建议下限是 210,000 */
const PASSWORD_ITERATIONS = 210_000
const passwordAdditionalData = (): Uint8Array =>
  encoder.encode('chat-demo-share/password/v1')

/** body：上传到粘贴服务的密文体；secret：只写进 # 片段的密钥材料 */
export type EncryptedShare = { body: string; secret: string }

/** 密文体上限，避免被构造的超大密文拖垮解密 */
export const MAX_ENCRYPTED_BODY_CHARS = 4_000_000

const encoder = new TextEncoder()

/** TS 5.7+ 的 BufferSource 只接受 ArrayBuffer 支撑的视图，WebCrypto 入参统一复制一份 */
const buf = (bytes: Uint8Array): ArrayBuffer => {
  const copy = new Uint8Array(bytes.length)
  copy.set(bytes)
  return copy.buffer
}

const randomBytes = (length: number): Uint8Array => {
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return bytes
}

/** 把算法标识绑进 AAD，防止密文体被换成别的算法解析 */
const additionalData = (algorithm: ShareEncryption): Uint8Array =>
  encoder.encode(`chat-demo-share/v1/${algorithm}`)

const importAesKey = (raw: Uint8Array, usages: KeyUsage[]): Promise<CryptoKey> =>
  crypto.subtle.importKey('raw', buf(raw), { name: 'AES-GCM' }, false, usages)

const hkdfRaw = async (input: Uint8Array, info: string): Promise<Uint8Array> => {
  const base = await crypto.subtle.importKey('raw', buf(input), 'HKDF', false, ['deriveBits'])
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: encoder.encode(info) },
      base,
      256
    )
  )
}

const aesGcmEncrypt = async (
  rawKey: Uint8Array,
  algorithm: ShareEncryption,
  iv: Uint8Array,
  data: Uint8Array
): Promise<string> => {
  const key = await importAesKey(rawKey, ['encrypt'])
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: buf(iv), additionalData: buf(additionalData(algorithm)) },
    key,
    buf(data)
  )
  return toBase64Url(new Uint8Array(ciphertext))
}

const aesGcmDecrypt = async (
  rawKey: Uint8Array,
  algorithm: ShareEncryption,
  iv: Uint8Array,
  ciphertext: Uint8Array
): Promise<Uint8Array> => {
  const key = await importAesKey(rawKey, ['decrypt'])
  return new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: buf(iv), additionalData: buf(additionalData(algorithm)) },
      key,
      buf(ciphertext)
    )
  )
}

/** nonce 长度：XChaCha20 用 24 字节随机 nonce，GCM 系用 12 字节 */
const nonceLength = (algorithm: ShareEncryption): number =>
  algorithm === 'xchacha20-poly1305' ? 24 : 12

const encryptBody = async (
  algorithm: ShareEncryption,
  rawKey: Uint8Array,
  iv: Uint8Array,
  data: Uint8Array
): Promise<string> => {
  if (algorithm === 'sm4-gcm') {
    return toBase64Url(sm4gcm(rawKey, iv, additionalData(algorithm)).encrypt(data))
  }
  if (algorithm === 'xchacha20-poly1305') {
    return toBase64Url(xchacha20poly1305(rawKey, iv, additionalData(algorithm)).encrypt(data))
  }
  return aesGcmEncrypt(rawKey, algorithm, iv, data)
}

const decryptBody = async (
  algorithm: ShareEncryption,
  rawKey: Uint8Array,
  iv: Uint8Array,
  ciphertext: Uint8Array
): Promise<Uint8Array> => {
  if (algorithm === 'sm4-gcm') {
    return sm4gcm(rawKey, iv, additionalData(algorithm)).decrypt(ciphertext)
  }
  if (algorithm === 'xchacha20-poly1305') {
    return xchacha20poly1305(rawKey, iv, additionalData(algorithm)).decrypt(ciphertext)
  }
  return aesGcmDecrypt(rawKey, algorithm, iv, ciphertext)
}

const assertBody = (value: unknown, algorithm: ShareEncryption): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) {
    throw new Error('invalid encrypted share')
  }
  const body = value as Record<string, unknown>
  if (body.v !== ENVELOPE_VERSION || body.a !== algorithm) {
    throw new Error('invalid encrypted share')
  }
  if (typeof body.iv !== 'string' || typeof body.ct !== 'string') {
    throw new Error('invalid encrypted share')
  }
  return body
}

const decodeField = (value: unknown): Uint8Array => {
  if (typeof value !== 'string') {
    throw new Error('invalid encrypted share')
  }
  const bytes = fromBase64Url(value)
  if (!bytes) {
    throw new Error('invalid encrypted share')
  }
  return bytes
}

/**
 * 生成密文体与链接密钥材料。各算法都用来保护同一把 AES-256-GCM 内容密钥：
 * - aes-gcm：内容密钥直接放在片段里；
 * - rsa-oaep：内容密钥用临时 RSA 公钥封装，私钥放进片段；
 * - ecdh-p256：临时 ECDH 密钥对协商出内容密钥，私钥放进片段、公钥放进密文体；
 * - ml-kem-768：ML-KEM 封装出内容密钥，解封装私钥放进片段、封装密文放进密文体。
 */
export const encryptShare = async (
  plaintext: Uint8Array,
  algorithm: ShareEncryption
): Promise<EncryptedShare> => {
  const iv = randomBytes(nonceLength(algorithm))
  switch (algorithm) {
    case 'aes-gcm': {
      const raw = randomBytes(32)
      const ct = await encryptBody(algorithm, raw, iv, plaintext)
      return {
        body: JSON.stringify({ v: ENVELOPE_VERSION, a: algorithm, iv: toBase64Url(iv), ct }),
        secret: toBase64Url(raw),
      }
    }
    case 'rsa-oaep': {
      // 3072 位 + SHA-256：官方仍认可 2048 位，但这里取更长的安全余量
      const pair = await crypto.subtle.generateKey(
        {
          name: 'RSA-OAEP',
          modulusLength: 3072,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: 'SHA-256',
        },
        true,
        ['encrypt', 'decrypt']
      )
      const raw = randomBytes(32)
      const wrapped = new Uint8Array(
        await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, pair.publicKey, buf(raw))
      )
      const ct = await encryptBody(algorithm, raw, iv, plaintext)
      const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey)
      return {
        body: JSON.stringify({
          v: ENVELOPE_VERSION,
          a: algorithm,
          iv: toBase64Url(iv),
          ct,
          wk: toBase64Url(wrapped),
        }),
        secret: toBase64Url(new Uint8Array(pkcs8)),
      }
    }
    case 'ecdh-p256': {
      const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
        'deriveBits',
      ])
      const shared = new Uint8Array(
        await crypto.subtle.deriveBits({ name: 'ECDH', public: pair.publicKey }, pair.privateKey, 256)
      )
      const key = await hkdfRaw(shared, 'chat-demo-share/ecdh-p256/v1')
      const ct = await encryptBody(algorithm, key, iv, plaintext)
      const publicKey = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
      const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey)
      return {
        body: JSON.stringify({
          v: ENVELOPE_VERSION,
          a: algorithm,
          iv: toBase64Url(iv),
          ct,
          epk: toBase64Url(publicKey),
        }),
        secret: toBase64Url(new Uint8Array(pkcs8)),
      }
    }
    case 'ml-kem-768': {
      // ML-KEM-768（FIPS 203）：后量子密钥封装，纯 JS 实现来自 @noble/post-quantum
      const keys = ml_kem768.keygen()
      const encapsulated = ml_kem768.encapsulate(keys.publicKey)
      const key = await hkdfRaw(encapsulated.sharedSecret, 'chat-demo-share/ml-kem-768/v1')
      const ct = await encryptBody(algorithm, key, iv, plaintext)
      return {
        body: JSON.stringify({
          v: ENVELOPE_VERSION,
          a: algorithm,
          iv: toBase64Url(iv),
          ct,
          kem: toBase64Url(encapsulated.cipherText),
        }),
        secret: toBase64Url(keys.secretKey),
      }
    }
    case 'ml-kem-1024': {
      // ML-KEM-1024（FIPS 203 最高档）：NIST 定标约等于 AES-256 安全强度
      const keys = ml_kem1024.keygen()
      const encapsulated = ml_kem1024.encapsulate(keys.publicKey)
      const key = await hkdfRaw(encapsulated.sharedSecret, 'chat-demo-share/ml-kem-1024/v1')
      const ct = await encryptBody(algorithm, key, iv, plaintext)
      return {
        body: JSON.stringify({
          v: ENVELOPE_VERSION,
          a: algorithm,
          iv: toBase64Url(iv),
          ct,
          kem: toBase64Url(encapsulated.cipherText),
        }),
        secret: toBase64Url(keys.secretKey),
      }
    }
    case 'xchacha20-poly1305': {
      // 24 字节全随机 nonce：不存在 AES-GCM 的 nonce 重用计数风险
      const raw = randomBytes(32)
      const ct = await encryptBody(algorithm, raw, iv, plaintext)
      return {
        body: JSON.stringify({ v: ENVELOPE_VERSION, a: algorithm, iv: toBase64Url(iv), ct }),
        secret: toBase64Url(raw),
      }
    }
    case 'sm4-gcm': {
      // 国密 SM4（GB/T 32907）+ GCM（RFC 8998）：128 位密钥
      const raw = randomBytes(16)
      const ct = await encryptBody(algorithm, raw, iv, plaintext)
      return {
        body: JSON.stringify({ v: ENVELOPE_VERSION, a: algorithm, iv: toBase64Url(iv), ct }),
        secret: toBase64Url(raw),
      }
    }
    case 'hqc-128': {
      // HQC-128（实验性，无 FIPS）：编码构造 KEM，纯 JS 实现来自 @webpqc/hqc（MIT）
      const { publicKey, secretKey } = await hqcGenerateKeyPair()
      const { cipherText, sharedSecret } = await hqcEncapsulate(publicKey)
      const key = await hkdfRaw(sharedSecret, 'chat-demo-share/hqc-128/v1')
      const ct = await encryptBody('aes-gcm', key, iv, plaintext)
      return {
        body: JSON.stringify({
          v: ENVELOPE_VERSION,
          a: algorithm,
          iv: toBase64Url(iv),
          ct,
          hpk: toBase64Url(publicKey),
          hkem: toBase64Url(cipherText),
        }),
        secret: toBase64Url(secretKey),
      }
    }
  }
}

/** 加密 + 可选 PQC 签名的统一入口：签名覆盖去 sig 的规范体（见 pqc.signShareBody） */
export const sealShare = async (
  plaintext: Uint8Array,
  algorithm: ShareEncryption,
  signKey?: ShareSigningKey | null
): Promise<EncryptedShare> => {
  const sealed = await encryptShare(plaintext, algorithm)
  if (!signKey) {
    return sealed
  }
  return { ...sealed, body: await signShareBody(sealed.body, signKey) }
}

/** 解密失败一律抛错，由调用方显示「链接密钥不匹配或内容已损坏」 */
export const decryptShare = async (
  bodyText: string,
  secretText: string,
  algorithm: ShareEncryption
): Promise<Uint8Array> => {
  if (bodyText.length > MAX_ENCRYPTED_BODY_CHARS) {
    throw new Error('encrypted share too large')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(bodyText)
  } catch {
    throw new Error('invalid encrypted share')
  }
  const body = assertBody(parsed, algorithm)
  const iv = decodeField(body.iv)
  const ciphertext = decodeField(body.ct)
  const secret = decodeField(secretText)
  switch (algorithm) {
    case 'aes-gcm':
    case 'xchacha20-poly1305':
    case 'sm4-gcm': {
      return decryptBody(algorithm, secret, iv, ciphertext)
    }
    case 'rsa-oaep': {
      const privateKey = await crypto.subtle.importKey(
        'pkcs8',
        buf(secret),
        { name: 'RSA-OAEP', hash: 'SHA-256' },
        false,
        ['decrypt']
      )
      const raw = new Uint8Array(
        await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, privateKey, buf(decodeField(body.wk)))
      )
      return decryptBody(algorithm, raw, iv, ciphertext)
    }
    case 'ecdh-p256': {
      const privateKey = await crypto.subtle.importKey(
        'pkcs8',
        buf(secret),
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        ['deriveBits']
      )
      const publicKey = await crypto.subtle.importKey(
        'raw',
        buf(decodeField(body.epk)),
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        []
      )
      const shared = new Uint8Array(
        await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256)
      )
      const key = await hkdfRaw(shared, 'chat-demo-share/ecdh-p256/v1')
      return decryptBody(algorithm, key, iv, ciphertext)
    }
    case 'ml-kem-768': {
      const shared = ml_kem768.decapsulate(decodeField(body.kem), secret)
      const key = await hkdfRaw(shared, 'chat-demo-share/ml-kem-768/v1')
      return decryptBody(algorithm, key, iv, ciphertext)
    }
    case 'ml-kem-1024': {
      const shared = ml_kem1024.decapsulate(decodeField(body.kem), secret)
      const key = await hkdfRaw(shared, 'chat-demo-share/ml-kem-1024/v1')
      return decryptBody(algorithm, key, iv, ciphertext)
    }
    case 'hqc-128': {
      const shared = await hqcDecapsulate(secret, decodeField(body.hkem))
      const key = await hkdfRaw(shared, 'chat-demo-share/hqc-128/v1')
      return decryptBody('aes-gcm', key, iv, ciphertext)
    }
  }
}

const passwordKey = async (password: string, salt: Uint8Array): Promise<CryptoKey> => {
  const base = await crypto.subtle.importKey(
    'raw',
    buf(encoder.encode(password)),
    'PBKDF2',
    false,
    ['deriveKey']
  )
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: buf(salt),
      iterations: PASSWORD_ITERATIONS,
      hash: 'SHA-256',
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

/**
 * 可选访问密码：用 PBKDF2 派生的密钥把链接里的密钥材料再加密一层。
 * 链接只带盐，密码本身永远不上传、也不写进链接；没有密码就无法还原密钥。
 */
export const protectShareSecret = async (
  secret: string,
  password: string
): Promise<{ secret: string; salt: string }> => {
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const key = await passwordKey(password, salt)
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: buf(iv), additionalData: buf(passwordAdditionalData()) },
      key,
      buf(encoder.encode(secret))
    )
  )
  return {
    secret: toBase64Url(new Uint8Array([...iv, ...ciphertext])),
    salt: toBase64Url(salt),
  }
}

/** 密码错误或链接被改动都会抛错 */
export const unlockShareSecret = async (
  protectedSecret: string,
  salt: string,
  password: string
): Promise<string> => {
  const raw = decodeField(protectedSecret)
  const saltBytes = decodeField(salt)
  if (raw.length <= 12) {
    throw new Error('invalid protected secret')
  }
  const iv = raw.subarray(0, 12)
  const ciphertext = raw.subarray(12)
  const key = await passwordKey(password, saltBytes)
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: buf(iv), additionalData: buf(passwordAdditionalData()) },
    key,
    buf(ciphertext)
  )
  return new TextDecoder().decode(plaintext)
}
