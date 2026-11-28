import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { Inflate, strToU8, Zip, ZipDeflate, zipSync } from 'fflate'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('.') && specifier.endsWith('.js') && context.parentURL) {
      const ts = new URL(specifier.replace(/\.js$/, '.ts'), context.parentURL)
      if (existsSync(ts)) {
        return nextResolve(ts.href, context)
      }
    }
    return nextResolve(specifier, context)
  },
})

const { vmFs } = await import('../src/services/nanovm/fs.ts')
const defaultLimits = vmFs.getLimits()
const mib = 1024 * 1024

const prepare = async (t) => {
  vmFs.setLimits(defaultLimits)
  await vmFs.reset()
  t.after(() => vmFs.setLimits(defaultLimits))
}

const zip = (files) =>
  zipSync(Object.fromEntries(files.map(([path, text]) => [path, strToU8(text)])))

test('NanoVM image export round-trips through settings import and preserves configured limits', async (t) => {
  await prepare(t)
  const { nanoVMConfig, setNanoVMConfig } = await import('../src/services/nanovm/config.ts')
  const settings = nanoVMConfig()
  t.after(() => setNanoVMConfig(settings))
  setNanoVMConfig({ diskMB: 80 })
  vmFs.mkdir('/home/user/空目录', true)
  vmFs.write('/home/user/café.bin', Uint8Array.of(0, 1, 254, 255))
  const image = await vmFs.exportImage()
  setNanoVMConfig({ diskMB: 96, timeoutMs: 25_000 })
  vmFs.writeText('/tmp/current.txt', 'current')

  assert.ok((await vmFs.importImage(image, 'merge')) >= 1)
  assert.equal(vmFs.readText('/tmp/current.txt'), 'current')
  assert.deepEqual(vmFs.read('/home/user/café.bin'), Uint8Array.of(0, 1, 254, 255))
  assert.ok((await vmFs.importImage(image, 'replace')) >= 1)
  assert.equal(vmFs.exists('/tmp/current.txt'), false)
  assert.equal(vmFs.isDirectory('/home/user/空目录'), true)
  assert.deepEqual(vmFs.read('/home/user/café.bin'), Uint8Array.of(0, 1, 254, 255))
  assert.equal(nanoVMConfig().diskMB, 96)
  assert.equal(nanoVMConfig().timeoutMs, 25_000)
  assert.equal(vmFs.getLimits().fileMB, 48)
})

test('NanoVM imports stored legacy root files and skips unrelated ZIP entries', async (t) => {
  await prepare(t)
  const image = zipSync(
    {
      'root/home/user/legacy.txt': strToU8('legacy'),
      'root/__MACOSX/note': strToU8('ignored'),
      'unrelated.txt': strToU8('ignored'),
    },
    { level: 0 }
  )
  assert.equal(await vmFs.importImage(image, 'merge'), 1)
  assert.equal(vmFs.readText('/home/user/legacy.txt'), 'legacy')
  assert.equal(vmFs.exists('/__MACOSX'), false)
  assert.equal(vmFs.exists('/unrelated.txt'), false)
})

test('NanoVM accepts a streamed ZIP with a data descriptor and multiple inflate pushes', async (t) => {
  await prepare(t)
  const contents = randomBytes(7000)
  const chunks = []
  const archive = new Zip((error, chunk) => {
    assert.ifError(error)
    chunks.push(chunk)
  })
  const file = new ZipDeflate('root/tmp/stream.bin')
  archive.add(file)
  file.push(contents.subarray(0, 3500))
  file.push(contents.subarray(3500), true)
  archive.end()
  assert.equal(await vmFs.importImage(new Blob(chunks), 'merge'), 1)
  assert.deepEqual(vmFs.read('/tmp/stream.bin'), new Uint8Array(contents))
})

test('NanoVM checks per-file, total and file-count ZIP quotas against ordinary entries', async (t) => {
  await prepare(t)
  vmFs.writeText('/tmp/current.txt', 'current')
  const image = zip([
    ['dirs.json', '["/would-create"]'],
    ['root/tmp/one.txt', 'one!'],
    ['root/tmp/two.txt', 'two!'],
  ])
  for (const [limits, error] of [
    [{ fileMB: 3 / mib }, { code: 'ENOSPC', message: /per-file/ }],
    [{ diskMB: 7 / mib }, { code: 'ENOSPC', message: /virtual disk quota/ }],
    [{ maxFiles: 1 }, { code: 'EMFILE', message: /file count/ }],
  ]) {
    vmFs.setLimits({ ...defaultLimits, ...limits })
    await assert.rejects(vmFs.importImage(image, 'replace'), error)
    assert.equal(vmFs.readText('/tmp/current.txt'), 'current')
    assert.equal(vmFs.exists('/tmp/one.txt'), false)
    assert.equal(vmFs.exists('/would-create'), false)
  }
})

test('NanoVM rejects output beyond the preflight size at the inflate boundary', async (t) => {
  await prepare(t)
  vmFs.writeText('/tmp/current.txt', 'current')
  const image = zip([['root/tmp/plain.txt', 'plain']])
  const push = t.mock.method(Inflate.prototype, 'push', function (_input, final) {
    this.ondata(strToU8('longer than declared'), final)
  })
  await assert.rejects(vmFs.importImage(image, 'replace'), { code: 'EINVAL' })
  assert.equal(push.mock.callCount(), 1)
  assert.equal(vmFs.readText('/tmp/current.txt'), 'current')
  assert.equal(vmFs.exists('/tmp/plain.txt'), false)
})

test('NanoVM counts existing bytes and overwrite credit before committing a merge', async (t) => {
  await prepare(t)
  vmFs.writeText('/tmp/current.txt', 'current', { mode: 0o600 })
  const { bytes, files } = vmFs.usage()
  vmFs.setLimits({ diskMB: bytes / mib })
  const overwrite = zip([['root/tmp/current.txt', 'updated']])
  assert.equal(await vmFs.importImage(overwrite, 'merge'), 1)
  assert.equal(vmFs.stat('/tmp/current.txt').mode, 0o600)

  const tooLarge = zip([
    ['root/tmp/current.txt', 'changed'],
    ['root/new-dir/file.txt', 'new'],
  ])
  await assert.rejects(vmFs.importImage(tooLarge, 'merge'), {
    code: 'ENOSPC',
    message: /available virtual disk/,
  })
  vmFs.setLimits({ diskMB: defaultLimits.diskMB, maxFiles: files })
  await assert.rejects(vmFs.importImage(tooLarge, 'merge'), {
    code: 'EMFILE',
    message: /available virtual file count/,
  })
  assert.equal(vmFs.readText('/tmp/current.txt'), 'updated')
  assert.equal(vmFs.exists('/new-dir'), false)
})

test('NanoVM rejects an over-limit file size before reading the browser file', async (t) => {
  await prepare(t)
  const image = new Blob([zip([['root/tmp/plain.txt', 'plain']])])
  t.mock.getter(image, 'size', () => 128 * mib)
  const read = t.mock.method(image, 'arrayBuffer')
  await assert.rejects(vmFs.importImage(image, 'replace'), {
    code: 'ENOSPC',
    message: /compressed archive size/,
  })
  assert.equal(read.mock.callCount(), 0)
})

test('NanoVM rejects invalid directory metadata before replacing files', async (t) => {
  await prepare(t)
  vmFs.writeText('/tmp/current.txt', 'current')
  await assert.rejects(vmFs.importImage(zip([['dirs.json', '{}']]), 'replace'), {
    code: 'EINVAL',
    message: /dirs.json is not an array/,
  })
  assert.equal(vmFs.readText('/tmp/current.txt'), 'current')
})
