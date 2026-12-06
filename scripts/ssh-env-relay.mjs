#!/usr/bin/env node
/**
 * SSH 环境网关（Environment 插件移植的传输层，零依赖 Node ≥18）。
 *
 * 角色对应 DeepSeek Harness 的 environment-ssh：浏览器无法直接开 TCP/22，
 * 页面把 JSON 帧通过 WebSocket 发到本机/内网的这个网关，网关用固定安全参数
 * 调用系统 OpenSSH 在远端执行，并把沙箱策略在远端侧落实：
 *   - 每次连接都带 -T -o BatchMode=yes -o StrictHostKeyChecking=yes；
 *     主机名、密钥、跳板全部由运行本脚本的机器的 ~/.ssh/config 提供；
 *   - read-only：拒绝一切写；exec 需要远端有 bwrap，否则 SANDBOX_UNAVAILABLE
 *     （绝不裸跑，与 DSH 的 runner 探测语义一致）；
 *   - workspace-write：写路径必须落在策略给的 workspaceRoot 内（规范化后判定），
 *     exec 用 bwrap 把根外只读绑定；
 *   - danger-full-access：不包裹、不判定。
 *
 * 用法：
 *   node scripts/ssh-env-relay.mjs --port 8712 --token <随机长串> [--host-bind 127.0.0.1] [--allow-origin https://your.site]
 *   wss 终结请自行放在反代后面（Caddy/nginx/Cloudflare），并限制来源 Origin。
 *
 * 协议：文本帧 JSON。
 *   请求 {id, method, params, token}
 *   响应 {id, ok:true, result} | {id, ok:false, error:{code,message}}
 *   method: ping | exec | read | write | edit | glob | grep
 */

// CLI 网关脚本：控制台就是它的日志通道，且单行守卫语句保持紧凑
/* oxlint-disable no-console, curly */

import http from 'node:http'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'

const argv = process.argv.slice(2)
const argOf = (name, fallback) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
}
const PORT = Number(argOf('port', '8712'))
const BIND = argOf('host-bind', '127.0.0.1')
const TOKEN = argOf('token', '')
const ALLOW_ORIGIN = argOf('allow-origin', '')
if (TOKEN === '') {
  console.error('必须提供 --token（与网页设置里的网关令牌一致）')
  process.exit(1)
}
const MAX_STREAM_BYTES = 64_000
const MAX_FILE_BYTES = 4 * 1024 * 1024
const SSH_BASE = ['-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes']

// ---------- 最小 WebSocket（RFC6455 文本帧子集） ----------

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

function acceptSocket(req, socket) {
  const key = req.headers['sec-websocket-key']
  if (!key) {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n')
    return null
  }
  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64')
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      `Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`
  )
  return socket
}

function encodeFrame(text) {
  const payload = Buffer.from(text)
  const len = payload.length
  let header
  if (len < 126) {
    header = Buffer.from([0x81, len])
  } else if (len < 65536) {
    header = Buffer.alloc(4)
    header[0] = 0x81
    header[1] = 126
    header.writeUInt16BE(len, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = 0x81
    header[1] = 127
    header.writeBigUInt64BE(BigInt(len), 2)
  }
  return Buffer.concat([header, payload])
}

/** 累积缓冲并解出完整的客户端文本帧（客户端帧必须掩码） */
function makeDecoder(onMessage) {
  let buffer = Buffer.alloc(0)
  return (chunk) => {
    buffer = Buffer.concat([buffer, chunk])
    for (;;) {
      if (buffer.length < 2) return
      const fin = (buffer[0] & 0x80) !== 0
      const opcode = buffer[0] & 0x0f
      const masked = (buffer[1] & 0x80) !== 0
      let len = buffer[1] & 0x7f
      let offset = 2
      if (len === 126) {
        if (buffer.length < offset + 2) return
        len = buffer.readUInt16BE(offset)
        offset += 2
      } else if (len === 127) {
        if (buffer.length < offset + 8) return
        len = Number(buffer.readBigUInt64BE(offset))
        offset += 8
      }
      if (!masked) {
        // 协议违规：直接丢弃连接
        onMessage(null)
        return
      }
      const mask = buffer.subarray(offset, offset + 4)
      offset += 4
      if (buffer.length < offset + len) return
      const payload = Buffer.from(buffer.subarray(offset, offset + len))
      for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4]
      buffer = buffer.subarray(offset + len)
      if (opcode === 0x8) onMessage(null)
      else if (opcode === 0x1 && fin) onMessage(payload.toString('utf8'))
    }
  }
}

// ---------- 远端执行与策略 ----------

const shellQuote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`

/** spawn ssh 执行一条远端命令；返回 {exitCode, signal, stdout, stderr, timedOut, 截断标记} */
function sshRun(host, remoteCommand, { input, timeoutMs = 60_000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn('ssh', [...SSH_BASE, host, remoteCommand], { stdio: ['pipe', 'pipe', 'pipe'] })
    const out = collect(child.stdout)
    const err = collect(child.stderr)
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch { /* 已断开 */ }
    }, timeoutMs)
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ exitCode: null, signal: null, stdout: '', stderr: String(error), timedOut: false, killed: true })
    })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      const timedOut = code === null && signal === 'SIGKILL'
      const o = out.value()
      const e = err.value()
      resolve({
        exitCode: code,
        signal: timedOut ? null : signal,
        stdout: o.text,
        stdoutTruncated: o.truncated,
        stderr: e.text,
        stderrTruncated: e.truncated,
        timedOut,
      })
    })
    if (input !== undefined && input !== null) {
      child.stdin.end(input)
    } else {
      child.stdin.end()
    }
  })
}

/** 流收集：保留尾部 MAX_STREAM_BYTES，标记截断 */
function collect(stream) {
  const chunks = []
  let total = 0
  stream.on('data', (d) => {
    chunks.push(d)
    total += d.length
    // 简单防 OOM：超过 4 倍上限就丢掉头部
    while (total > MAX_STREAM_BYTES * 4 && chunks.length > 1) {
      total -= chunks.shift().length
    }
  })
  return {
    value() {
      const buf = Buffer.concat(chunks)
      const truncated = buf.length > MAX_STREAM_BYTES
      return { text: buf.subarray(Math.max(0, buf.length - MAX_STREAM_BYTES)).toString('utf8'), truncated }
    },
  }
}

const normalizePath = (path) => {
  const absolute = path.startsWith('/') ? path : `/${path}`
  const out = []
  for (const part of absolute.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      out.pop()
      continue
    }
    out.push(part)
  }
  return `/${out.join('/')}`
}

function checkWrite(policy, path) {
  const mode = policy?.mode ?? 'workspace-write'
  if (mode === 'danger-full-access') return null
  if (mode === 'read-only') return { code: 'SANDBOX_DENIED', message: `read-only 模式禁止写 ${path}` }
  const root = normalizePath(policy?.workspaceRoot ?? '')
  if (root === '/') return { code: 'SANDBOX_DENIED', message: 'workspace-write 未提供可写根' }
  const target = normalizePath(path)
  if (target !== root && !target.startsWith(`${root}/`)) {
    return { code: 'SANDBOX_DENIED', message: `${path} 不在可写根 ${root} 内（workspace-write）` }
  }
  return null
}

/** exec 包裹：受限模式必须有 bwrap，绝不裸跑（runner 探测缓存 10 分钟） */
let bwrapCache = { value: null, at: 0 }
async function hasBwrap(host) {
  if (bwrapCache.value !== null && Date.now() - bwrapCache.at < 600_000) return bwrapCache.value
  const r = await sshRun(host, 'command -v bwrap >/dev/null 2>&1 && echo yes || echo no', { timeoutMs: 15_000 })
  bwrapCache = { value: r.stdout === 'yes', at: Date.now() }
  return bwrapCache.value
}

function wrapBwrap(policy, command) {
  const mode = policy?.mode ?? 'workspace-write'
  if (mode === 'danger-full-access') return command
  const root = normalizePath(policy?.workspaceRoot ?? '/tmp')
  const binds =
    mode === 'workspace-write'
      ? `--ro-bind / / --bind ${shellQuote(root)} ${shellQuote(root)} --tmpfs /tmp`
      : '--ro-bind / / --tmpfs /tmp'
  return `bwrap --unshare-user --unshare-pid --dev /dev --proc /proc ${binds} -- /usr/bin/env bash -c ${shellQuote(command)}`
}

// ---------- 方法实现 ----------

async function handle(method, params) {
  const host = String(params.host ?? '')
  if (host === '' || host.startsWith('-')) throw { code: 'INVALID_ARGUMENT', message: 'host 无效' }
  const policy = params.policy ?? { mode: 'workspace-write', workspaceRoot: '' }

  if (method === 'ping') {
    const probe = await sshRun(host, 'command -v bwrap >/dev/null 2>&1 && echo bwrap; command -v rg >/dev/null 2>&1 && echo rg; uname -sr', { timeoutMs: 20_000 })
    if (probe.exitCode !== 0 && !probe.stdout) throw { code: 'ENVIRONMENT_UNREACHABLE', message: (probe.stderr || 'ssh 失败').slice(0, 300) }
    return { bwrap: probe.stdout.includes('bwrap'), ripgrep: probe.stdout.includes('rg'), uname: probe.stdout.replace(/bwrap|rg/g, '').trim() }
  }

  if (method === 'exec') {
    const command = String(params.command ?? '')
    if (command === '') throw { code: 'INVALID_ARGUMENT', message: 'command 必填' }
    const mode = policy.mode ?? 'workspace-write'
    let sandbox = { mode, denied: false, unavailable: false }
    let final = command
    if (mode !== 'danger-full-access') {
      if (!(await hasBwrap(host))) {
        sandbox = { mode, denied: false, unavailable: true }
        return {
          exitCode: null, signal: null, stdout: '', stderr: '远端没有 bwrap：受限模式拒绝裸跑命令',
          stdoutTruncated: false, stderrTruncated: false, timedOut: false, sandbox,
        }
      }
      final = wrapBwrap(policy, command)
    }
    const cwd = String(params.cwd ?? policy.workspaceRoot ?? '.')
    const r = await sshRun(host, `cd ${shellQuote(cwd)} 2>/dev/null || cd .; exec ${final}`, {
      input: params.input,
      timeoutMs: Math.min(Number(params.timeoutMs) || 60_000, 300_000),
    })
    return {
      exitCode: r.timedOut ? null : r.exitCode,
      signal: r.signal ?? null,
      stdout: r.stdout ?? '',
      stderr: r.stderr ?? '',
      stdoutTruncated: r.stdoutTruncated ?? false,
      stderrTruncated: r.stderrTruncated ?? false,
      timedOut: r.timedOut ?? false,
      sandbox,
    }
  }

  if (method === 'read') {
    const path = String(params.path ?? '')
    if (path === '') throw { code: 'INVALID_ARGUMENT', message: 'path 必填' }
    const r = await sshRun(host, `wc -c < ${shellQuote(path)} && cat ${shellQuote(path)}`, { timeoutMs: 30_000 })
    if (r.exitCode !== 0) throw { code: 'ENVIRONMENT_RUN_FAILED', message: (r.stderr || '读取失败').slice(0, 300) }
    const nl = r.stdout.indexOf('\n')
    const size = Number(r.stdout.slice(0, nl))
    if (Number.isFinite(size) && size > MAX_FILE_BYTES)
      throw { code: 'FS_TOO_LARGE', message: `文件 ${size} 字节，超过网关 ${MAX_FILE_BYTES} 字节上限` }
    const text = r.stdout.slice(nl + 1)
    const lines = text.split('\n')
    if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
    const totalLines = lines.length
    const offset = Math.max(1, Number(params.offset) || 1)
    const limit = Math.max(1, Number(params.limit) || 2000)
    return { text: lines.slice(offset - 1, offset - 1 + limit).join('\n'), totalLines, offset }
  }

  if (method === 'write') {
    const path = String(params.path ?? '')
    const content = typeof params.content === 'string' ? params.content : null
    if (path === '' || content === null) throw { code: 'INVALID_ARGUMENT', message: 'path 与 content 必填' }
    const denied = checkWrite(policy, path)
    if (denied) throw { code: denied.code, message: denied.message }
    const dir = path.slice(0, path.lastIndexOf('/') + 1)
    const b64 = Buffer.from(content, 'utf8').toString('base64')
    const r = await sshRun(host, `mkdir -p ${shellQuote(dir)} && printf %s ${shellQuote(b64)} | base64 -d > ${shellQuote(path)}`, { timeoutMs: 60_000 })
    if (r.exitCode !== 0) throw { code: 'ENVIRONMENT_RUN_FAILED', message: (r.stderr || '写入失败').slice(0, 300) }
    return { bytes: Buffer.byteLength(content) }
  }

  if (method === 'edit') {
    const path = String(params.path ?? '')
    const old = typeof params.old === 'string' ? params.old : ''
    const replacement = typeof params.replacement === 'string' ? params.replacement : ''
    if (path === '' || old === '') throw { code: 'INVALID_ARGUMENT', message: 'path 与 old 必填' }
    const denied = checkWrite(policy, path)
    if (denied) throw { code: denied.code, message: denied.message }
    const read = await handle('read', { host, path, offset: 1, limit: 20000 })
    const source = read.text
    if (read.totalLines > 20000) {
      throw { code: 'EDIT_TOO_LARGE', message: `文件超过网关编辑上限（${read.totalLines} 行）` }
    }
    const count = source.split(old).length - 1
    if (count === 0) throw { code: 'EDIT_NO_MATCH', message: 'old_string 未命中' }
    if (count > 1 && params.replaceAll !== true)
      throw { code: 'EDIT_AMBIGUOUS', message: `old_string 命中 ${count} 处：请扩大上下文或传 replace_all` }
    const next = params.replaceAll === true ? source.split(old).join(replacement) : source.replace(old, replacement)
    await handle('write', { host, path, content: next, policy })
    return { replacements: params.replaceAll === true ? count : 1 }
  }

  if (method === 'glob') {
    const pattern = String(params.pattern ?? '*')
    const dir = normalizePath(String(params.path ?? '/'))
    const r = await sshRun(
      host,
      `command -v rg >/dev/null 2>&1 && rg --files --glob ${shellQuote(pattern)} ${shellQuote(dir)} 2>/dev/null | head -101 || find ${shellQuote(dir)} -name ${shellQuote(pattern.split('/').pop())} 2>/dev/null | head -101`,
      { timeoutMs: 30_000 }
    )
    const lines = r.stdout.split('\n').filter(Boolean)
    return { paths: lines.slice(0, 100), truncated: lines.length > 100 }
  }

  if (method === 'grep') {
    const pattern = String(params.pattern ?? '')
    const path = String(params.path ?? '/')
    const include = String(params.include ?? '')
    if (pattern === '') throw { code: 'INVALID_ARGUMENT', message: 'pattern 必填' }
    const inner =
      `command -v rg >/dev/null 2>&1` +
      ` && rg -n --no-heading --color=never${include ? ` --glob ${shellQuote(include)}` : ''} -- ${shellQuote(pattern)} ${shellQuote(path)} 2>/dev/null | head -251` +
      ` || grep -RnE -- ${shellQuote(pattern)} ${shellQuote(path)} 2>/dev/null | head -251`
    const r = await sshRun(host, inner, { timeoutMs: 30_000 })
    const text = r.stdout.split('\n').slice(0, 250).join('\n')
    return { text, truncated: r.stdout.split('\n').length > 250 }
  }

  throw { code: 'ENVIRONMENT_PROTOCOL_UNSUPPORTED', message: `未知方法 ${method}` }
}

// ---------- 服务 ----------

const server = http.createServer((_req, res) => {
  res.writeHead(426, { 'Content-Type': 'text/plain' })
  res.end('ssh-env-relay: WebSocket only\n')
})

server.on('upgrade', (req, socket) => {
  // 可选 Origin 白名单：配合 wss 反代时把可访问来源钉死（逗号分隔多个）
  if (ALLOW_ORIGIN !== '') {
    const origin = String(req.headers.origin ?? '')
    const allowed = ALLOW_ORIGIN.split(',').map((item) => item.trim()).filter(Boolean)
    if (!allowed.includes(origin)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
  }
  const ws = acceptSocket(req, socket)
  if (!ws) return
  ws.on('error', () => ws.destroy())
  const send = (obj) => {
    try {
      ws.write(encodeFrame(JSON.stringify(obj)))
    } catch { /* 忽略 */ }
  }
  const decode = makeDecoder(async (text) => {
    if (text === null) {
      ws.destroy()
      return
    }
    let frame
    try {
      frame = JSON.parse(text)
    } catch {
      send({ id: -1, ok: false, error: { code: 'INVALID_ARGUMENT', message: '不是合法 JSON 帧' } })
      return
    }
    if (TOKEN !== '' && String(frame.token ?? '') !== TOKEN) {
      send({ id: frame.id ?? -1, ok: false, error: { code: 'ENVIRONMENT_REQUEST_REFUSED', message: '令牌不符' } })
      return
    }
    try {
      const result = await handle(String(frame.method ?? ''), frame.params ?? {})
      send({ id: frame.id, ok: true, result })
    } catch (error) {
      const e = error && error.code ? error : { code: 'ENVIRONMENT_RUN_FAILED', message: String(error?.message ?? error) }
      send({ id: frame.id, ok: false, error: { code: e.code, message: e.message } })
    }
  })
  ws.on('data', decode)
})

server.listen(PORT, BIND, () => {
  console.log(`ssh-env-relay 监听 ws://${BIND}:${PORT}（token 已启用${ALLOW_ORIGIN ? `；Origin 白名单：${ALLOW_ORIGIN}` : ''}；ssh 固定 -T BatchMode StrictHostKeyChecking=yes）`)
})
