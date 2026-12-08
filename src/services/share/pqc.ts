/**
 * 后量子签名与 KEM（2.7.49）：给加密分享再加一层「粘贴服务不可篡改」保证。
 *
 * 算法与标准化状态：
 * - ML-DSA-44/65/87 —— NIST FIPS 204（正式标准）
 * - SLH-DSA-128S/128F —— NIST FIPS 205（正式标准，哈希签名，保守抗量子）
 * - FN-DSA-512/1024（Falcon）—— FIPS 206 尚未发布，**实验性支持**
 * - HQC-128 —— NIST 附加标准化候选，尚无 FIPS，**实验性支持**（作 KEM 用）
 *
 * 实现来源：ML-DSA / SLH-DSA / FN-DSA 用 @noble/post-quantum（MIT）；
 * HQC 用 @webpqc/hqc（MIT © Ajitomi Daisuke，https://github.com/dajiaji/webpqc）。
 * 私钥只存本机 localStorage；分享体里只放公钥与签名。
 */
import { ml_dsa44, ml_dsa65, ml_dsa87 } from '@noble/post-quantum/ml-dsa.js'
import { falcon512, falcon1024 } from '@noble/post-quantum/falcon.js'
import { slh_dsa_sha2_128f, slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js'
import {
  createHqc3Decapsulator,
  createHqc3Encapsulator,
  generateHqc3KeyPair,
} from '@webpqc/hqc'
import { fromBase64Url, toBase64Url } from './payload.js'

export type ShareSignAlgorithm =
  | 'ml-dsa-44'
  | 'ml-dsa-65'
  | 'ml-dsa-87'
  | 'slh-dsa-128s'
  | 'slh-dsa-128f'
  | 'fn-dsa-512'
  | 'fn-dsa-1024'

/** FIPS 206 未发布：FN-DSA 系列按实验性对待（输出可能随标准变化） */
export const EXPERIMENTAL_SIGN_ALGORITHMS: readonly ShareSignAlgorithm[] = ['fn-dsa-512', 'fn-dsa-1024']

/** HQC 无 FIPS：实验性 KEM */
export const EXPERIMENTAL_KEM_ALGORITHMS = ['hqc-128'] as const

export const SHARE_SIGN_ALGORITHMS: readonly ShareSignAlgorithm[] = [
  'ml-dsa-44',
  'ml-dsa-65',
  'ml-dsa-87',
  'slh-dsa-128s',
  'slh-dsa-128f',
  'fn-dsa-512',
  'fn-dsa-1024',
]

export const isShareSignAlgorithm = (value: unknown): value is ShareSignAlgorithm =>
  typeof value === 'string' &&
  (SHARE_SIGN_ALGORITHMS as readonly string[]).includes(value)

export const isExperimentalSign = (value: ShareSignAlgorithm): boolean =>
  EXPERIMENTAL_SIGN_ALGORITHMS.includes(value)

type SignSuite = {
  generate(): Promise<{ publicKey: Uint8Array; secretKey: Uint8Array }>
  sign(message: Uint8Array, secretKey: Uint8Array): Promise<Uint8Array>
  verify(signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array): boolean | Promise<boolean>
}

/** noble 各族统一 keygen() → {publicKey, secretKey}；包成 SignSuite 屏蔽差异 */
const suites: Record<ShareSignAlgorithm, SignSuite> = {
  'ml-dsa-44': {
    generate: async () => ml_dsa44.keygen(),
    sign: async (message, secretKey) => ml_dsa44.sign(message, secretKey),
    verify: (signature, message, publicKey) => ml_dsa44.verify(signature, message, publicKey),
  },
  'ml-dsa-65': {
    generate: async () => ml_dsa65.keygen(),
    sign: async (message, secretKey) => ml_dsa65.sign(message, secretKey),
    verify: (signature, message, publicKey) => ml_dsa65.verify(signature, message, publicKey),
  },
  'ml-dsa-87': {
    generate: async () => ml_dsa87.keygen(),
    sign: async (message, secretKey) => ml_dsa87.sign(message, secretKey),
    verify: (signature, message, publicKey) => ml_dsa87.verify(signature, message, publicKey),
  },
  'slh-dsa-128s': {
    generate: async () => slh_dsa_sha2_128s.keygen(),
    sign: async (message, secretKey) => slh_dsa_sha2_128s.sign(message, secretKey),
    verify: (signature, message, publicKey) =>
      slh_dsa_sha2_128s.verify(signature, message, publicKey),
  },
  'slh-dsa-128f': {
    generate: async () => slh_dsa_sha2_128f.keygen(),
    sign: async (message, secretKey) => slh_dsa_sha2_128f.sign(message, secretKey),
    verify: (signature, message, publicKey) =>
      slh_dsa_sha2_128f.verify(signature, message, publicKey),
  },
  // Falcon 签名需要随机填充，noble 内部用 CSPRNG；确定性验签
  'fn-dsa-512': {
    generate: async () => falcon512.keygen(),
    sign: async (message, secretKey) => falcon512.sign(message, secretKey),
    verify: (signature, message, publicKey) => falcon512.verify(signature, message, publicKey),
  },
  'fn-dsa-1024': {
    generate: async () => falcon1024.keygen(),
    sign: async (message, secretKey) => falcon1024.sign(message, secretKey),
    verify: (signature, message, publicKey) => falcon1024.verify(signature, message, publicKey),
  },
}

/** 签名域分隔：同一密钥不会在不同用途上产生可移植签名 */
const signContext = (algorithm: ShareSignAlgorithm): Uint8Array =>
  new TextEncoder().encode(`chat-demo-share-sign/v1/${algorithm}/`)

const messageBytes = (algorithm: ShareSignAlgorithm, message: string): Uint8Array => {
  const ctx = signContext(algorithm)
  const body = new TextEncoder().encode(message)
  const out = new Uint8Array(ctx.length + body.length)
  out.set(ctx)
  out.set(body, ctx.length)
  return out
}

export type ShareSigningKey = { a: ShareSignAlgorithm; pk: string; sk: string }

/** 生成签名密钥对（SLH/Falcon 大参数毫秒到秒级，UI 侧要做忙碌态） */
export const generateSigningKey = async (
  algorithm: ShareSignAlgorithm
): Promise<ShareSigningKey> => {
  const suite = suites[algorithm]
  const keys = await suite.generate()
  return {
    a: algorithm,
    pk: toBase64Url(keys.publicKey),
    sk: toBase64Url(keys.secretKey),
  }
}

/** 解析本机密钥 JSON；非法/算法不认识的记录一律视为无密钥 */
export const parseSigningKey = (raw: string): ShareSigningKey | null => {
  if (raw === '') {
    return null
  }
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value !== 'object' || value === null) {
      return null
    }
    const record = value as Record<string, unknown>
    if (!isShareSignAlgorithm(record.a) || typeof record.pk !== 'string' || typeof record.sk !== 'string') {
      return null
    }
    if (fromBase64Url(record.pk) === null || fromBase64Url(record.sk) === null) {
      return null
    }
    return { a: record.a, pk: record.pk, sk: record.sk }
  } catch {
    return null
  }
}

/** 对分享体字符串签名，返回 {a, pk, s} 三段 base64url */
export const signShareMessage = async (
  message: string,
  key: ShareSigningKey
): Promise<{ a: ShareSignAlgorithm; pk: string; s: string }> => {
  const suite = suites[key.a]
  const sk = fromBase64Url(key.sk)
  const pk = fromBase64Url(key.pk)
  if (!sk || !pk) {
    throw new Error('invalid signing key')
  }
  const signature = await suite.sign(messageBytes(key.a, message), sk)
  return { a: key.a, pk: key.pk, s: toBase64Url(signature) }
}

/** 验签：任何解析/算法/签名错误都归为 false，不抛 */
export const verifyShareSignature = async (
  message: string,
  envelope: { a?: unknown; pk?: unknown; s?: unknown }
): Promise<boolean> => {
  if (!isShareSignAlgorithm(envelope.a) || typeof envelope.pk !== 'string' || typeof envelope.s !== 'string') {
    return false
  }
  const pk = fromBase64Url(envelope.pk)
  const sig = fromBase64Url(envelope.s)
  if (!pk || !sig) {
    return false
  }
  try {
    return await suites[envelope.a].verify(sig, messageBytes(envelope.a, message), pk)
  } catch {
    return false
  }
}

/** 公钥指纹：SHA-256 前 8 字节 hex，UI 展示与人工核对用 */
export const keyFingerprint = async (pkBase64Url: string): Promise<string> => {
  const pk = fromBase64Url(pkBase64Url)
  if (!pk) {
    return ''
  }
  const digest = await crypto.subtle.digest('SHA-256', pk.slice().buffer as ArrayBuffer)
  return [...new Uint8Array(digest).subarray(0, 8)].map((x) => x.toString(16).padStart(2, '0')).join('')
}

/* ---------- HQC-128 KEM（实验性） ---------- */

export type HqcEncapsulation = { cipherText: string; sharedSecret: Uint8Array }

/** 封装：返回给分享体的封装密文与共享密钥 */
export const hqcEncapsulate = async (
  publicKey: Uint8Array
): Promise<{ cipherText: Uint8Array; sharedSecret: Uint8Array }> => {
  const encapsulator = await createHqc3Encapsulator(publicKey)
  const [cipherText, sharedSecret] = await encapsulator.encap()
  return { cipherText, sharedSecret }
}

/** 生成接收方密钥对（私钥 32 字节种子） */
export const hqcGenerateKeyPair = async (): Promise<{ publicKey: Uint8Array; secretKey: Uint8Array }> => {
  const [publicKey, secretKey] = await generateHqc3KeyPair()
  return { publicKey, secretKey }
}

/** 解封：私钥 + 封装密文 → 共享密钥 */
export const hqcDecapsulate = async (
  secretKey: Uint8Array,
  cipherText: Uint8Array
): Promise<Uint8Array> => {
  const decapsulator = await createHqc3Decapsulator(secretKey)
  const shared = await decapsulator.decap(cipherText)
  decapsulator.destroy()
  return shared
}
/** 去掉 sig 字段后的规范序列化（重建对象保键序，不用 delete） */
const unsignedBody = (parsed: Record<string, unknown>): string => {
  const unsigned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(parsed)) {
    if (key !== 'sig') {
      unsigned[key] = value
    }
  }
  return JSON.stringify(unsigned)
}

/** 给加密分享体（JSON envelope）附加 PQC 签名，返回新体字符串 */
export const signShareBody = async (bodyText: string, key: ShareSigningKey): Promise<string> => {
  let parsed: unknown
  try {
    parsed = JSON.parse(bodyText)
  } catch {
    throw new Error('share body is not JSON')
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('share body is not JSON')
  }
  const record = parsed as Record<string, unknown>
  const message = unsignedBody(record)
  const sig = await signShareMessage(message, key)
  return JSON.stringify({ ...JSON.parse(message), sig })
}

export type ShareSignatureStatus = 'verified' | 'invalid' | 'unsigned'

export type ShareSignatureCheck = { status: ShareSignatureStatus; algo: ShareSignAlgorithm | '' }

/** 查看端验签：无 sig 字段=unsigned；结构/算法/签名不符=invalid */
export const checkShareBodySignature = async (bodyText: string): Promise<ShareSignatureCheck> => {
  let parsed: unknown
  try {
    parsed = JSON.parse(bodyText)
  } catch {
    return { status: 'unsigned', algo: '' }
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return { status: 'unsigned', algo: '' }
  }
  const record = parsed as Record<string, unknown>
  const sig = record.sig
  if (typeof sig !== 'object' || sig === null) {
    return { status: 'unsigned', algo: '' }
  }
  const envelope = sig as Record<string, unknown>
  const algo = isShareSignAlgorithm(envelope.a) ? envelope.a : ''
  const ok = await verifyShareSignature(unsignedBody(record), envelope)
  return { status: ok ? 'verified' : 'invalid', algo }
}
