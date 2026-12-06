import {
  envRequest,
  isWiderMode,
  pathWithinRoot,
  remoteSandboxPolicy,
  renderExecResult,
  renderReadEnvelope,
  validateEscalationArgs,
  type RemoteExecResult,
  type SandboxMode,
} from './environment.js'
import { useSettings } from '../settings.js'
import type { AgentTool, ToolResult } from './tools.js'
import { clip, fail, num, ok, str } from './tools.js'

/**
 * SSH 环境工具（DeepSeek Harness「Environment 插件」的浏览器移植）。
 *
 * 工具本身在页面里，执行落在远端主机：请求经 WebSocket 网关
 * （scripts/ssh-env-relay.mjs）转发，网关用固定安全参数调用系统 OpenSSH
 * （-T -o BatchMode=yes -o StrictHostKeyChecking=yes），并按每次调用携带的
 * 沙箱策略执行围栏——模式来自设置，模型只能以「成对的 sandbox_permissions +
 * justification + 用户审批」申请一次性放宽（escalation 语义）。
 *
 * 读类工具（read/glob/grep）与 DSH 一致不受围栏限制；写类与 shell 受模式约束，
 * 且路径围栏在页面侧先判一次、网关在远端再判一次（双保险）。
 */

const MAX_OUTPUT = 30_000
const MAX_WRITE_BYTES = 4 * 1024 * 1024

const sandboxField = {
  type: 'string',
  enum: ['read-only', 'workspace-write', 'danger-full-access'],
  description:
    'Optional strictly-wider sandbox mode for this call only; must be paired with justification.',
}

const justificationField = {
  type: 'string',
  description: 'One-line reason shown to the user when requesting sandbox_permissions.',
}

type EnvConfig = { url: string; token: string; host: string; cwd: string; mode: SandboxMode }

export const sshEnvAvailable = (): boolean => {
  const s = useSettings.getState()
  return s.sshEnvEnabled && s.sshEnvUrl !== '' && s.sshEnvHost !== ''
}

const config = (): EnvConfig | null => {
  const s = useSettings.getState()
  if (!sshEnvAvailable()) {
    return null
  }
  return { url: s.sshEnvUrl, token: s.sshEnvToken, host: s.sshEnvHost, cwd: s.sshEnvCwd, mode: s.sshEnvMode }
}

const disabled = (): ToolResult =>
  fail('SSH 环境未启用：请在 设置 → 浏览器工具 → SSH 环境 里开启并填写网关地址与主机。')

/**
 * 解析本次调用的生效策略：默认用设置里的模式；
 * 申请更宽模式时走用户审批（一次性，不落设置）。
 */
async function resolvePolicy(
  cfg: EnvConfig,
  input: Record<string, unknown>,
  requestApproval: (input: Record<string, unknown>) => Promise<boolean>
): Promise<{ policy: { mode: SandboxMode; workspaceRoot: string } } | ToolResult> {
  const escalation = validateEscalationArgs(input)
  if (!escalation.ok) {
    return fail(`${escalation.code}: ${escalation.message}`)
  }
  let mode = cfg.mode
  if (escalation.permissions !== undefined) {
    if (!isWiderMode(cfg.mode, escalation.permissions)) {
      // 不比当前宽：免审批，直接按当前模式执行
      mode = cfg.mode
    } else {
      const approved = await requestApproval({
        ...input,
        __sshEnvEscalation: `申请把 SSH 环境沙箱从 ${cfg.mode} 放宽到 ${escalation.permissions}（主机 ${cfg.host}）：${String(input.justification ?? '')}`,
      })
      if (!approved) {
        return fail(
          'SANDBOX_ESCALATION_REJECTED: 用户拒绝了这次放宽。请停止并解释原因，不要尝试绕行。'
        )
      }
      mode = escalation.permissions
    }
  }
  return { policy: remoteSandboxPolicy(mode, cfg.cwd) }
}

const call = (
  cfg: EnvConfig,
  method: string,
  params: Record<string, unknown>,
  signal: AbortSignal,
  timeoutMs = 120_000
): Promise<unknown> =>
  envRequest(cfg.url, cfg.token, method, { host: cfg.host, ...params }, { timeoutMs, signal })

const guardWrite = (
  policy: { mode: SandboxMode; workspaceRoot: string },
  path: string,
  cwd: string
): string | null => {
  if (policy.mode === 'danger-full-access') {
    return null
  }
  if (policy.mode === 'read-only') {
    return `SANDBOX_DENIED: ${policy.mode} 模式禁止一切写操作。`
  }
  const root = policy.workspaceRoot === '' ? cwd : policy.workspaceRoot
  if (root === '' || !pathWithinRoot(root, path)) {
    return `SANDBOX_DENIED: ${path} 不在可写根 ${root || '(未设置)'} 内（workspace-write）。`
  }
  return null
}

export const SSH_ENV_TOOLS: AgentTool[] = [
  {
    id: 'ssh_exec',
    label: 'SSH 执行命令',
    labelEn: 'SSH exec',
    summary: '在远端主机上执行 Shell 命令（沙箱策略随调用下发）',
    summaryEn: 'Run a shell command on the remote host under the sandbox policy',
    description:
      'Run one shell command on the configured remote host through the SSH environment gateway. ' +
      'The current sandbox mode is enforced remotely; a strictly wider mode can be requested once per call via sandbox_permissions + justification with the user’s approval. ' +
      'Returns stdout, an optional [stderr] block and trailing markers such as [exit code: N], [timed out] or [sandbox: file access denied under <mode> mode].',
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Shell command line.' },
        cwd: { type: 'string', description: 'Remote working directory; defaults to the configured directory.' },
        timeoutMs: { type: 'number', description: 'Timeout in milliseconds (default 60000, max 300000).' },
        sandbox_permissions: sandboxField,
        justification: justificationField,
      },
      required: ['command'],
    },
    risk: 'write',
    requiresApproval: true,
    timeoutMs: 300_000,
    run: async (input, context) => {
      const cfg = config()
      if (cfg === null) {
        return disabled()
      }
      const resolved = await resolvePolicy(cfg, input, context.requestApproval)
      if ('content' in resolved) {
        return resolved
      }
      const command = str(input, 'command')
      if (command === '') {
        return fail('command 不能为空')
      }
      const result = (await call(
        cfg,
        'exec',
        {
          command,
          cwd: str(input, 'cwd') || cfg.cwd,
          timeoutMs: Math.min(num(input, 'timeoutMs') ?? 60_000, 300_000),
          policy: resolved.policy,
        },
        context.signal
      )) as RemoteExecResult
      return ok(clip(renderExecResult(result), MAX_OUTPUT))
    },
  },
  {
    id: 'ssh_read',
    label: 'SSH 读文件',
    labelEn: 'SSH read',
    summary: '读取远端主机的文本文件（行号包络 + 分页）',
    summaryEn: 'Read a text file from the remote host (line-numbered, paginated)',
    description:
      'Read a UTF-8 text file from the remote host. Reads are never sandbox-fenced. ' +
      'Returns a line-numbered envelope with a footer like (Showing lines 1-200 of 4321. Use offset=201 to continue.).',
    inputSchema: {
      type: 'object',
      properties: {
        file_path: { type: 'string', description: 'Absolute path on the remote host.' },
        offset: { type: 'number', description: '1-based first line (default 1).' },
        limit: { type: 'number', description: 'Max lines (default 2000).' },
      },
      required: ['file_path'],
    },
    risk: 'network',
    run: async (input, context) => {
      const cfg = config()
      if (cfg === null) {
        return disabled()
      }
      const path = str(input, 'file_path')
      if (path === '') {
        return fail('file_path 不能为空')
      }
      const result = (await call(
        cfg,
        'read',
        {
          path,
          offset: Math.max(1, num(input, 'offset') ?? 1),
          limit: Math.min(Math.max(1, num(input, 'limit') ?? 2000), 20000),
        },
        context.signal
      )) as { text: string; totalLines: number; offset: number }
      return ok(clip(renderReadEnvelope(result.text, result.offset, result.totalLines), MAX_OUTPUT))
    },
  },
  {
    id: 'ssh_write',
    label: 'SSH 写文件',
    labelEn: 'SSH write',
    summary: '整文件写入远端主机（受沙箱模式与可写根约束）',
    summaryEn: 'Write a whole file on the remote host under the sandbox policy',
    description:
      'Create or overwrite a UTF-8 file on the remote host. Enforced by the sandbox mode: read-only refuses, workspace-write requires the path to be inside the writable root (checked here and again on the gateway), danger-full-access skips checks. A wider mode can be requested once per call via sandbox_permissions + justification.',
    inputSchema: {
      type: 'object',
      properties: {
        file_path: { type: 'string', description: 'Absolute path on the remote host.' },
        content: { type: 'string', description: 'Full file content.' },
        sandbox_permissions: sandboxField,
        justification: justificationField,
      },
      required: ['file_path', 'content'],
    },
    risk: 'write',
    requiresApproval: true,
    run: async (input, context) => {
      const cfg = config()
      if (cfg === null) {
        return disabled()
      }
      const resolved = await resolvePolicy(cfg, input, context.requestApproval)
      if ('content' in resolved) {
        return resolved
      }
      const path = str(input, 'file_path')
      const content = typeof input.content === 'string' ? input.content : null
      if (path === '' || content === null) {
        return fail('file_path 与 content 必填')
      }
      if (content.length > MAX_WRITE_BYTES) {
        return fail(`内容超过 ${MAX_WRITE_BYTES / 1024 / 1024} MB 上限`)
      }
      const denied = guardWrite(resolved.policy, path, cfg.cwd)
      if (denied !== null) {
        return fail(denied)
      }
      const result = (await call(
        cfg,
        'write',
        { path, content, policy: resolved.policy },
        context.signal
      )) as { bytes: number }
      return ok(`已写入 ${path}（${result.bytes} 字节）`)
    },
  },
  {
    id: 'ssh_edit',
    label: 'SSH 编辑文件',
    labelEn: 'SSH edit',
    summary: '在远端文件里做精确文本替换（old_string 需唯一命中）',
    summaryEn: 'Exact-match text edit on a remote file',
    description:
      'Replace old_string with new_string inside a remote file. Unless replace_all is true, old_string must match exactly once. Same sandbox rules as ssh_write.',
    inputSchema: {
      type: 'object',
      properties: {
        file_path: { type: 'string' },
        old_string: { type: 'string' },
        new_string: { type: 'string' },
        replace_all: { type: 'boolean', description: 'Replace every occurrence (default false).' },
        sandbox_permissions: sandboxField,
        justification: justificationField,
      },
      required: ['file_path', 'old_string', 'new_string'],
    },
    risk: 'write',
    requiresApproval: true,
    run: async (input, context) => {
      const cfg = config()
      if (cfg === null) {
        return disabled()
      }
      const resolved = await resolvePolicy(cfg, input, context.requestApproval)
      if ('content' in resolved) {
        return resolved
      }
      const path = str(input, 'file_path')
      const oldString = typeof input.old_string === 'string' ? input.old_string : ''
      const newString = typeof input.new_string === 'string' ? input.new_string : ''
      if (path === '' || oldString === '') {
        return fail('file_path 与 old_string 必填')
      }
      const denied = guardWrite(resolved.policy, path, cfg.cwd)
      if (denied !== null) {
        return fail(denied)
      }
      const result = (await call(
        cfg,
        'edit',
        {
          path,
          old: oldString,
          replacement: newString,
          replaceAll: input.replace_all === true,
          policy: resolved.policy,
        },
        context.signal
      )) as { replacements: number }
      return ok(`已替换 ${result.replacements} 处：${path}`)
    },
  },
  {
    id: 'ssh_glob',
    label: 'SSH 找文件',
    labelEn: 'SSH glob',
    summary: '在远端主机按 glob 查找文件路径',
    summaryEn: 'Find files by glob on the remote host',
    description:
      'List paths on the remote host matching a glob pattern (newest first, capped at 100). Reads are never sandbox-fenced.',
    inputSchema: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Glob, e.g. **/*.ts' },
        path: { type: 'string', description: 'Directory to search (defaults to the configured one).' },
      },
      required: ['pattern'],
    },
    risk: 'network',
    run: async (input, context) => {
      const cfg = config()
      if (cfg === null) {
        return disabled()
      }
      const result = (await call(
        cfg,
        'glob',
        { pattern: str(input, 'pattern'), path: str(input, 'path') || cfg.cwd },
        context.signal
      )) as { paths: string[]; truncated: boolean }
      const body = result.paths.join('\n')
      return ok(body === '' ? '(no matches)' : clip(body, MAX_OUTPUT) + (result.truncated ? '\n(结果超过 100 条，已截断)' : ''))
    },
  },
  {
    id: 'ssh_grep',
    label: 'SSH 搜内容',
    labelEn: 'SSH grep',
    summary: '在远端主机按正则搜索文件内容',
    summaryEn: 'Search file contents by regex on the remote host',
    description:
      'Ripgrep-style search on the remote host (falls back to grep -E when rg is missing). Returns matching lines grouped by file, capped at 250. Reads are never sandbox-fenced.',
    inputSchema: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Regular expression.' },
        path: { type: 'string', description: 'File or directory (defaults to the configured one).' },
        include: { type: 'string', description: 'Glob filter for file names.' },
      },
      required: ['pattern'],
    },
    risk: 'network',
    run: async (input, context) => {
      const cfg = config()
      if (cfg === null) {
        return disabled()
      }
      const result = (await call(
        cfg,
        'grep',
        {
          pattern: str(input, 'pattern'),
          path: str(input, 'path') || cfg.cwd,
          include: str(input, 'include'),
        },
        context.signal
      )) as { text: string; truncated: boolean }
      return ok(
        (result.text === '' ? '(no matches)' : clip(result.text, MAX_OUTPUT)) +
          (result.truncated ? '\n(结果超过 250 条，已截断)' : '')
      )
    },
  },
]
