import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const run = (script, ...args) =>
  spawnSync(
    process.execPath,
    [fileURLToPath(new URL(`../scripts/${script}`, import.meta.url)), ...args],
    {
      encoding: 'utf8',
    }
  )

const temporaryDirectory = async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'chat-demo-unkernel-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('asset check detects changes in scripts, binary images, and file lists', async (t) => {
  const dir = await temporaryDirectory(t)
  const source = path.join(dir, 'source')
  const output = path.join(dir, 'dist')
  await mkdir(source)
  await writeFile(path.join(source, 'vk.js'), 'export const renderer = true\n')
  await writeFile(path.join(source, 'guest.erofs'), Buffer.from([0, 1, 2]))
  await cp(source, output, { recursive: true })
  const check = () => run('check-unkernel-assets.mjs', source, output)
  assert.equal(check().status, 0)
  await writeFile(path.join(output, 'guest.erofs'), Buffer.from([0, 0, 2]))
  assert.match(check().stderr, /guest\.erofs/)
  await writeFile(path.join(output, 'vk.js'), 'export const renderer = false\n')
  assert.match(check().stderr, /vk\.js/)
  const artifact = path.join(output, 'vk.js')
  await rm(artifact)
  assert.match(check().stderr, /缺少.*vk\.js/)
})

test('prefix check is read-only and accepts an already patched CRLF manifest', async (t) => {
  const root = await temporaryDirectory(t)
  await mkdir(path.join(root, 'assets'))
  const original = '<script src="/assets/boot.js"></script>'
  await writeFile(path.join(root, 'index.html'), original)
  await writeFile(
    path.join(root, 'assets', 'boot.js'),
    'const a = `/distros/linux`; const b = `/vm-sw.js`;'
  )
  await writeFile(path.join(root, 'vm-sw.js'), 'const a = `/vm/`; const b = "/vm-ws.js";')
  const manifest = path.join(root, 'manifest.webmanifest')
  await writeFile(manifest, '{\r\n  "name": "Guest"\r\n}\r\n')
  const patch = (...args) => run('patch-unkernel-page.mjs', root, ...args)
  assert.equal(patch('--check').status, 1)
  assert.equal(await readFile(path.join(root, 'index.html'), 'utf8'), original)
  assert.equal(patch().status, 0)

  const alreadyPatched =
    '{\r\n "name":"Guest", "id":"/unkernel/", "start_url":"/unkernel/", "scope":"/unkernel/"\r\n}\r\n'
  await writeFile(manifest, alreadyPatched)
  assert.equal(patch('--check').status, 0)
  assert.equal(patch().status, 0)
  assert.equal(await readFile(manifest, 'utf8'), alreadyPatched)
})
