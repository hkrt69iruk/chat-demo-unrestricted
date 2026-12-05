/** 分享链接有效期：过期检查在读取端做，粘贴服务本身没有过期接口 */
export const SHARE_EXPIRY_OPTIONS = ['never', '1h', '24h', '7d', '30d'] as const

export type ShareExpiry = (typeof SHARE_EXPIRY_OPTIONS)[number]

export const isShareExpiry = (value: unknown): value is ShareExpiry =>
  typeof value === 'string' && (SHARE_EXPIRY_OPTIONS as readonly string[]).includes(value)

const HOUR = 60 * 60 * 1000

const EXPIRY_MS: Record<Exclude<ShareExpiry, 'never'>, number> = {
  '1h': HOUR,
  '24h': 24 * HOUR,
  '7d': 7 * 24 * HOUR,
  '30d': 30 * 24 * HOUR,
}

/** 0 表示永不过期 */
export const shareExpiresAt = (value: ShareExpiry, now = Date.now()): number =>
  value === 'never' ? 0 : now + EXPIRY_MS[value]

export const isShareExpired = (expiresAt: number | undefined, now = Date.now()): boolean =>
  typeof expiresAt === 'number' && expiresAt > 0 && now > expiresAt
