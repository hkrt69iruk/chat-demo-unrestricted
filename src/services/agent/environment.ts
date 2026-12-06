/**
 * SSH 环境（Environment 插件思路移植，参考 DeepSeek Harness 的
 * packages/experimental/environment*）。
 *
 * DSH 原版通过 spawn 系统 OpenSSH 连到远端守护进程；浏览器无法开 TCP/22，
 * 所以这里的传输层是一个 WebSocket 网关（scripts/ssh-env-relay.mjs）：
 * 页面把「exec / 文件 / 搜索」请求以 JSON 帧发给网关，网关用固定安全参数
 * 调用 ssh 在远端执行，并把沙箱策略在远端侧一并落实。
 *
 * 本文件只放与运行时无关、可以照搬的语义核心：
 * - 三档沙箱模式与「只可放大」阶梯（sandbox/escalation.ts）
 * - 本机→远端策略映射：模式原样下发、根换成目标机目录、额外可写根不下发
 *   （sandbox/remote-policy.ts）
 * - 升级参数的成对校验（fail-closed）
 * - 路径围栏（先规范再前缀判定，`..` 逃逸一律拒绝）
 * - 结果渲染约定：[stderr] / [exit code: N] / [timed out after Nms] /
 *   [sandbox: file access denied under <mode> mode] 与分页 footer
 *   （tool-bash/render.ts、tool-fs read 包络）
 */

export type SandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access'

/** 由窄到宽的阶梯；升级只允许向右（沙箱从不收窄） */
export const SANDBOX_LADDER: SandboxMode[] = ['read-only', 'workspace-write', 'danger-full-access']

export const isSandboxMode = (value: unknown): value is SandboxMode =>
  typeof value === 'string' && (SANDBOX_LADDER as string[]).includes(value)

/** target 是否严格比 current 更宽 */
export const isWiderMode = (current: SandboxMode, target: SandboxMode): boolean =>
  SANDBOX_LADDER.indexOf(target) > SANDBOX_LADDER.indexOf(current)

/** 远端策略：模式照发，可写根换成目标机上的调用目录；额外根与本机身份不下发 */
export const remoteSandboxPolicy = (mode: SandboxMode, remoteCwd: string) => ({
  mode,
  workspaceRoot: remoteCwd,
})

export type EscalationArgs =
  | { ok: true; permissions: SandboxMode | undefined }
  | { ok: false; code: 'SANDBOX_ESCALATION_INVALID_ARGUMENT'; message: string }

/**
 * 升级参数成对校验（escalation.ts 语义，fail-closed）：
 * sandbox_permissions 与 justification 必须同时出现或同时缺席，
 * justification 非空，permissions 必须是合法模式名。
 */
export const validateEscalationArgs = (input: Record<string, unknown>): EscalationArgs => {
  const permissions = input.sandbox_permissions
  const justification = input.justification
  const hasPermissions = typeof permissions === 'string' && permissions !== ''
  const hasJustification = typeof justification === 'string' && justification !== ''
  if (!hasPermissions && !hasJustification) {
    return { ok: true, permissions: undefined }
  }
  if (hasPermissions !== hasJustification) {
    return {
      ok: false,
      code: 'SANDBOX_ESCALATION_INVALID_ARGUMENT',
      message:
        'sandbox_permissions 与 justification 必须成对出现：请同时给出更宽的模式与一句申请理由。',
    }
  }
  if (typeof justification === 'string' && justification.trim() === '') {
    return {
      ok: false,
      code: 'SANDBOX_ESCALATION_INVALID_ARGUMENT',
      message: 'justification 不能是空白：请写一句申请放宽的理由。',
    }
  }
  if (!isSandboxMode(permissions)) {
    return {
      ok: false,
      code: 'SANDBOX_ESCALATION_INVALID_ARGUMENT',
      message: `sandbox_permissions 只接受 ${SANDBOX_LADDER.join(' / ')}，收到：${String(permissions)}`,
    }
  }
  return { ok: true, permissions }
}

/** posix 风格规范化：折叠 . 与 ..，绝对化；用于路径围栏判定 */
export const normalizeRemotePath = (path: string): string => {
  const absolute = path.startsWith('/') ? path : `/tmp-relay/${path}`
  const out: string[] = []
  for (const part of absolute.split('/')) {
    if (part === '' || part === '.') {
      continue
    }
    if (part === '..') {
      out.pop()
      continue
    }
    out.push(part)
  }
  return `/${out.join('/')}`
}

/** 路径是否落在可写根内（先规范化再前缀比较，符号链接由网关在远端 realpath） */
export const pathWithinRoot = (root: string, path: string): boolean => {
  const r = normalizeRemotePath(root).replace(/\/+$/, '')
  const p = normalizeRemotePath(path)
  return p === r || p.startsWith(`${r}/`)
}

export type RemoteExecResult = {
  exitCode: number | null
  signal: string | null
  stdout: string
  stderr: string
  stdoutTruncated?: boolean
  stderrTruncated?: boolean
  timedOut?: boolean
  sandbox?: { mode: SandboxMode; denied?: boolean; unavailable?: boolean }
}

/**
 * Shell 结果渲染（tool-bash/render.ts 的约定）：正文 = stdout，然后 [stderr] 段，
 * 行尾标记按序：沙箱拒绝（含升级提示）→ 超时 → 信号/退出码；0 退出无标记。
 */
export const renderExecResult = (result: RemoteExecResult): string => {
  const parts: string[] = []
  if (result.stdout !== '') {
    parts.push(result.stdout + (result.stdoutTruncated ? '\n[output truncated]' : ''))
  }
  if (result.stderr !== '') {
    parts.push(`[stderr]\n${result.stderr}${result.stderrTruncated ? ' [output truncated]' : ''}`)
  }
  if (result.sandbox?.denied) {
    parts.push(
      `[sandbox: file access denied under ${result.sandbox.mode} mode]`,
      '[sandbox: escalation available — retry this exact operation once with sandbox_permissions (a strictly wider mode) and a one-line justification.]'
    )
  }
  if (result.sandbox?.unavailable) {
    parts.push(`[sandbox: enforcement unavailable on this ${result.sandbox.mode} request]`)
  }
  if (result.timedOut) {
    parts.push('[timed out]')
  }
  if (result.signal !== null && result.signal !== undefined && result.signal !== '') {
    parts.push(`[killed by signal: ${result.signal}]`)
  } else if (result.exitCode !== null && result.exitCode !== 0) {
    parts.push(`[exit code: ${result.exitCode}]`)
  }
  if (parts.length === 0) {
    return '(no output)'
  }
  return parts.join('\n')
}

/** 行号化读取包络 + 分页 footer（tool-fs read 的约定） */
export const renderReadEnvelope = (
  text: string,
  offset: number,
  totalLines: number
): string => {
  const lines = text.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop()
  }
  const shown = lines.map((line, index) => `${offset + index}: ${line}`)
  const endLine = Math.min(offset + lines.length - 1, totalLines)
  const footer =
    endLine < totalLines
      ? `\n(Showing lines ${offset}-${endLine} of ${totalLines}. Use offset=${endLine + 1} to continue.)`
      : `\n(End of file - total ${totalLines} lines)`
  return shown.join('\n') + footer
}

// ---------- WebSocket 网关客户端 ----------

export type EnvironmentError = { code: string; message: string }

type WireResponse = { id: number; ok: boolean; result?: unknown; error?: EnvironmentError }

let nextId = 1

/**
 * 一次网关调用：JSON 帧 {id, method, params, token}；
 * 响应 {ok, result} 或 {ok:false, error:{code,message}}；
 * 超时与 AbortSignal 取消都归一化为 ENVIRONMENT_UNREACHABLE / REQUEST_REFUSED。
 */
export const envRequest = (
  url: string,
  token: string,
  method: string,
  params: Record<string, unknown>,
  options: { timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<unknown> => {
  const timeoutMs = options.timeoutMs ?? 60_000
  const id = nextId++
  return new Promise((resolve, reject) => {
    let settled = false
    let socket: WebSocket
    try {
      socket = new WebSocket(url)
    } catch (error) {
      reject(new Error(`ENVIRONMENT_UNREACHABLE: ${String(error)}`))
      return
    }
    const finish = (fn: () => void) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      try {
        socket.close()
      } catch {
        // 已断开
      }
      fn()
    }
    const failWith = (message: string) => finish(() => reject(new Error(message)))
    const timer = setTimeout(() => failWith('ENVIRONMENT_UNREACHABLE: 网关响应超时'), timeoutMs)
    const onAbort = () => failWith('ENVIRONMENT_REQUEST_REFUSED: 调用已取消')
    options.signal?.addEventListener('abort', onAbort)
    socket.onerror = () => failWith('ENVIRONMENT_UNREACHABLE: 无法连接 SSH 网关')
    socket.onopen = () => {
      socket.send(JSON.stringify({ id, method, params, token }))
    }
    socket.onmessage = (event) => {
      let frame: WireResponse
      try {
        frame = JSON.parse(String(event.data)) as WireResponse
      } catch {
        failWith('ENVIRONMENT_INVALID_RESULT: 网关返回了无法解析的帧')
        return
      }
      if (frame.id !== id) {
        return
      }
      if (frame.ok) {
        const result = frame.result
        finish(() => resolve(result))
      } else {
        const error = frame.error ?? { code: 'ENVIRONMENT_RUN_FAILED', message: 'unknown' }
        finish(() => reject(new Error(`${error.code}: ${error.message}`)))
      }
    }
  })
}
