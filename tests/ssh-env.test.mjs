import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

const src = new URL('../src/', import.meta.url)
registerHooks({
  resolve(specifier, context, next) {
    if (
      context.parentURL?.startsWith(src.href) &&
      specifier.startsWith('.') &&
      specifier.endsWith('.js')
    ) {
      const target = new URL(specifier.replace(/\.js$/, '.ts'), context.parentURL)
      if (existsSync(target)) {
        return next(target.href, context)
      }
    }
    return next(specifier, context)
  },
})

const {
  SANDBOX_LADDER,
  isWiderMode,
  remoteSandboxPolicy,
  validateEscalationArgs,
  normalizeRemotePath,
  pathWithinRoot,
  renderExecResult,
  renderReadEnvelope,
} = await import('../src/services/agent/environment.ts')

test('模式阶梯：只允许向右放宽', () => {
  assert.deepEqual(SANDBOX_LADDER, ['read-only', 'workspace-write', 'danger-full-access'])
  assert.equal(isWiderMode('read-only', 'workspace-write'), true)
  assert.equal(isWiderMode('workspace-write', 'danger-full-access'), true)
  assert.equal(isWiderMode('workspace-write', 'read-only'), false)
  assert.equal(isWiderMode('danger-full-access', 'danger-full-access'), false)
})

test('远端策略：模式照发、根换成目标机目录', () => {
  assert.deepEqual(remoteSandboxPolicy('workspace-write', '/srv/app'), {
    mode: 'workspace-write',
    workspaceRoot: '/srv/app',
  })
})

test('升级参数成对校验（fail-closed）', () => {
  assert.deepEqual(validateEscalationArgs({}), { ok: true, permissions: undefined })
  const missingPair = validateEscalationArgs({ sandbox_permissions: 'danger-full-access' })
  assert.equal(missingPair.ok, false)
  assert.equal(missingPair.code, 'SANDBOX_ESCALATION_INVALID_ARGUMENT')
  const blank = validateEscalationArgs({ justification: '   ' })
  assert.equal(blank.ok, false)
  const bogus = validateEscalationArgs({
    sandbox_permissions: 'yolo',
    justification: 'need it',
  })
  assert.equal(bogus.ok, false)
  const good = validateEscalationArgs({
    sandbox_permissions: 'workspace-write',
    justification: 'install deps',
  })
  assert.deepEqual(good, { ok: true, permissions: 'workspace-write' })
})

test('路径规范化与围栏：.. 逃逸一律拒绝', () => {
  assert.equal(normalizeRemotePath('/a/b/../c'), '/a/c')
  assert.equal(normalizeRemotePath('/a/../../b'), '/b')
  assert.equal(pathWithinRoot('/srv/app', '/srv/app/x/y.txt'), true)
  assert.equal(pathWithinRoot('/srv/app', '/srv/app'), true)
  assert.equal(pathWithinRoot('/srv/app', '/srv/app/../etc/passwd'), false)
  assert.equal(pathWithinRoot('/srv/app', '/etc/passwd'), false)
  assert.equal(pathWithinRoot('/srv/app/', '/srv/app/a'), true)
})

test('Shell 结果渲染：标记顺序与退出码约定', () => {
  const clean = renderExecResult({ exitCode: 0, signal: null, stdout: 'ok', stderr: '' })
  assert.equal(clean, 'ok')
  const failed = renderExecResult({ exitCode: 2, signal: null, stdout: '', stderr: 'bad' })
  assert.equal(failed, '[stderr]\nbad\n[exit code: 2]')
  const denied = renderExecResult({
    exitCode: 1,
    signal: null,
    stdout: '',
    stderr: '',
    sandbox: { mode: 'read-only', denied: true },
  })
  assert.ok(denied.includes('[sandbox: file access denied under read-only mode]'))
  assert.ok(denied.includes('sandbox_permissions'))
  const timedOut = renderExecResult({
    exitCode: null,
    signal: null,
    stdout: 'partial',
    stderr: '',
    timedOut: true,
  })
  assert.ok(timedOut.includes('[timed out]'))
  const signaled = renderExecResult({ exitCode: null, signal: 'SIGTERM', stdout: '', stderr: '' })
  assert.ok(signaled.includes('[killed by signal: SIGTERM]'))
})

test('读取包络：行号与分页 footer', () => {
  const envelope = renderReadEnvelope('a\nb\nc\n', 1, 5)
  assert.ok(envelope.startsWith('1: a\n2: b\n3: c\n'))
  assert.ok(envelope.includes('(Showing lines 1-3 of 5. Use offset=4 to continue.)'))
  const tail = renderReadEnvelope('x\ny', 4, 5)
  assert.ok(tail.includes('4: x\n5: y'))
  assert.ok(tail.includes('(End of file - total 5 lines)'))
})
