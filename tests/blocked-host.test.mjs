import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isBlockedWebHost, isWebUrl } from '../src/utils/url.ts'

test('public sites stay reachable while loopback and RFC1918 are blocked', () => {
  assert.equal(isBlockedWebHost('example.com'), false)
  assert.equal(isBlockedWebHost('facebook.com'), false)
  assert.equal(isBlockedWebHost('fdc.example'), false)
  assert.equal(isBlockedWebHost('1.1.1.1'), false)
  assert.equal(isBlockedWebHost('8.8.8.8'), false)

  assert.equal(isBlockedWebHost('localhost'), true)
  assert.equal(isBlockedWebHost('127.0.0.1'), true)
  assert.equal(isBlockedWebHost('10.0.0.1'), true)
  assert.equal(isBlockedWebHost('192.168.1.1'), true)
  assert.equal(isBlockedWebHost('172.16.0.1'), true)
  assert.equal(isBlockedWebHost('169.254.169.254'), true)
  assert.equal(isBlockedWebHost('100.64.0.1'), true)
  assert.equal(isBlockedWebHost('::1'), true)
  assert.equal(isBlockedWebHost('::ffff:127.0.0.1'), true)
  assert.equal(isBlockedWebHost('fd12::1'), true)
})

test('nip.io / sslip.io 与十六进制映射 IPv6 也按本机地址拦截', () => {
  assert.equal(isBlockedWebHost('127.0.0.1.nip.io'), true)
  assert.equal(isBlockedWebHost('10.0.0.1.sslip.io'), true)
  assert.equal(isBlockedWebHost('192.168.0.1.nip.io'), true)
  assert.equal(isBlockedWebHost('169.254.169.254.sslip.io'), true)
  // ::ffff:7f00:1 == 127.0.0.1
  assert.equal(isBlockedWebHost('::ffff:7f00:1'), true)
  assert.equal(isBlockedWebHost('::ffff:a00:1'), true) // 10.0.0.1
  // 公共地址的 nip.io 形式不应误伤
  assert.equal(isBlockedWebHost('8.8.8.8.nip.io'), false)
  assert.equal(isBlockedWebHost('1.1.1.1.sslip.io'), false)
})

test('markdown and tool links still only accept http(s)', () => {
  assert.equal(isWebUrl('https://example.com'), true)
  assert.equal(isWebUrl('javascript:alert(1)'), false)
})
