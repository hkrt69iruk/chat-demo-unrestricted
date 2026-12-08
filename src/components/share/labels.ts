import type { TranslationKey } from '../../i18n/index.js'
import type { ShareEncryption } from '../../services/share/crypto.js'
import type { ShareSignAlgorithm } from '../../services/share/pqc.js'

/** 加密算法在界面上的名称（设置页与分享弹窗共用） */
export const SHARE_ENCRYPTION_LABELS: Record<ShareEncryption, TranslationKey> = {
  'aes-gcm': 'telemetryShareEncryptAes',
  'rsa-oaep': 'telemetryShareEncryptRsa',
  'ecdh-p256': 'telemetryShareEncryptEcdh',
  'ml-kem-768': 'telemetryShareEncryptMlKem',
  'ml-kem-1024': 'telemetryShareEncryptMlKem1024',
  'xchacha20-poly1305': 'telemetryShareEncryptXChaCha',
  'sm4-gcm': 'telemetryShareEncryptSm4',
  'hqc-128': 'telemetryShareEncryptHqc',
}

/** PQC 签名算法在界面上的名称（含实验性标注） */
export const SHARE_SIGN_LABELS: Record<ShareSignAlgorithm, TranslationKey> = {
  'ml-dsa-44': 'telemetrySignMldsa44',
  'ml-dsa-65': 'telemetrySignMldsa65',
  'ml-dsa-87': 'telemetrySignMldsa87',
  'slh-dsa-128s': 'telemetrySignSlh128s',
  'slh-dsa-128f': 'telemetrySignSlh128f',
  'fn-dsa-512': 'telemetrySignFndsa512',
  'fn-dsa-1024': 'telemetrySignFndsa1024',
}
