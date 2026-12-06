import { BASIC_ROLE_ID, getRole, roleSystemPrompt } from '../companion.js'

/**
 * Issue #14：多角色群聊 + 定期人格重注入。
 * 本模块只放纯函数：会话角色组解析、群像 system 片段、重注入节拍计算。
 */

export type RoleGroupSource = {
  roleIds?: string[]
  mutedRoleIds?: string[]
  roleId?: string
}

/** 去重且保持顺序；空条目直接丢弃。 */
export const dedupeRoleIds = (ids: Array<string | undefined>): string[] => {
  const seen = new Set<string>()
  const out: string[] = []
  for (const id of ids) {
    if (id && !seen.has(id)) {
      seen.add(id)
      out.push(id)
    }
  }
  return out
}

/**
 * 角色是否在当前提供商 / 模型下生效（角色卡 binding，issue #14 后续）。
 * 空 = 总是；deepseek / other / other:<协议> / model:<子串>。
 */
export const roleBindingActive = (
  binding: string | undefined,
  ctx?: { provider: 'deepseek' | 'other'; protocol?: string; model?: string }
): boolean => {
  if (!binding) {
    return true
  }
  if (!ctx) {
    return true
  }
  if (binding === 'deepseek') {
    return ctx.provider === 'deepseek'
  }
  if (binding === 'other') {
    return ctx.provider === 'other'
  }
  if (binding.startsWith('other:')) {
    return ctx.provider === 'other' && ctx.protocol === binding.slice(6)
  }
  if (binding.startsWith('model:')) {
    return (ctx.model ?? '').toLowerCase().includes(binding.slice(6).toLowerCase())
  }
  return true
}

/**
 * 会话生效的角色组：roleIds 优先（群聊顺序），退化到旧的单 roleId / 全局默认。
 * mutedRoleIds 只影响本轮注入，不改动选择本身；默认角色在多人组里没有人设文本，直接跳过。
 * ctx 提供时再按角色卡 binding 过滤：绑定不匹配的提供商 / 模型下该角色自动让位。
 */
export const resolveRoleGroup = (
  session: RoleGroupSource | undefined,
  fallbackId: string,
  ctx?: { provider: 'deepseek' | 'other'; protocol?: string; model?: string }
) => {
  const selected = dedupeRoleIds([
    ...(session?.roleIds?.length ? session.roleIds : [session?.roleId, fallbackId]),
  ])
  const muted = new Set(session?.mutedRoleIds ?? [])
  const active = selected
    .filter((id) => !muted.has(id))
    .filter((id) => roleBindingActive(getRole(id).binding, ctx))
  return active.length > 1 ? active.filter((id) => id !== BASIC_ROLE_ID) : active
}

const GROUP_HEADER =
  '当前对话为多角色群聊：每位角色都有独立的人设与说话方式，角色之间可以自由互动，' +
  '但不要替其他角色发言或描写其内心；用户扮演自己的角色。每轮由合适的角色单独或接龙回应，并在发言前标明说话者。'

/** 单人输出与既有 roleSystemPrompt 完全一致；多人才加群聊头与分角色块。 */
export const groupSystemPrompt = (roleIds: string[], userName: string): string => {
  const roles = roleIds.map((id) => getRole(id))
  if (roles.length === 0) {
    return ''
  }
  if (roles.length === 1) {
    return roleSystemPrompt(roles[0], userName)
  }
  const blocks = roles.map((role) => `【角色：${role.name}】\n${roleSystemPrompt(role, '')}`)
  return [GROUP_HEADER, ...blocks, userName ? `用户称呼：${userName}` : '']
    .filter(Boolean)
    .join('\n\n')
}

/** 深度 0 重注入的包裹头：追加到当前轮提问尾部（未缓存的尾巴），前缀缓存不受影响。 */
export const wrapPersonaReminder = (roleText: string): string =>
  `[人格提醒] 以下是当前活跃角色的设定，请在本次回复中严格保持各自的人设与口吻：\n${roleText}`

/**
 * 节拍：turn 为含本轮在内的用户轮数，base 为上次注入所在轮（0=从未），every 为间隔轮数。
 * manual 为输入栏的手动触发；触发后 base 归到当前轮，倒计时重新开始。
 */
export const personaReinject = (
  turn: number,
  base: number,
  every: number,
  manual: boolean
): { inject: boolean; base: number } => {
  if (manual) {
    return { inject: true, base: turn }
  }
  if (every <= 0 || turn <= 1) {
    return { inject: false, base }
  }
  return { inject: (turn - base) % every === 0, base }
}

/** 距离下一次自动重注入还有几个用户轮；every<=0 返回 0（不显示）。 */
export const personaCountdown = (turn: number, base: number, every: number): number => {
  if (every <= 0) {
    return 0
  }
  const next = every - ((Math.max(turn, 1) - base) % every)
  return next === 0 ? every : next
}
