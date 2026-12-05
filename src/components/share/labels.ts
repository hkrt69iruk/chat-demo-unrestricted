import type { TranslationKey } from '../../i18n/index.js'
import type { ShareEncryption } from '../../services/share/crypto.js'

/** 加密算法在界面上的名称（设置页与分享弹窗共用） */
export const SHARE_ENCRYPTION_LABELS: Record<ShareEncryption, TranslationKey> = {
  'aes-gcm': 'telemetryShareEncryptAes',
  'rsa-oaep': 'telemetryShareEncryptRsa',
  'ecdh-p256': 'telemetryShareEncryptEcdh',
  'ml-kem-768': 'telemetryShareEncryptMlKem',
}
