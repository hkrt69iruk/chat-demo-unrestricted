import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { beforeEach, test } from 'node:test'

const storedKey = 'chat-demo:api-key'
const preference = 'chat-demo:api-key-storage'
const storage = new Map()
let blockedRemoval = null
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => {
      if (key === blockedRemoval) {
        throw new Error('Storage denied removal')
      }
      storage.delete(key)
    },
  },
})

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
  load(url, context, next) {
    if (url.startsWith(src.href) && url.endsWith('.txt')) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `export default ${JSON.stringify(readFileSync(new URL(url), 'utf8'))}`,
      }
    }
    return next(url, context)
  },
})

let page = 0
const loadSettings = () => import(`../src/services/settings.ts?page=${++page}`)

beforeEach(() => {
  storage.clear()
  blockedRemoval = null
})

test('legacy credentials still load, save, and survive reset in browser storage', async () => {
  storage.set(storedKey, 'test-legacy')
  const settings = await loadSettings()
  assert.equal(settings.useSettings.getState().apiKey, 'test-legacy')
  assert.equal(settings.useSettings.getState().apiKeyStorage, 'persistent')

  settings.setApiKey('test-key')
  settings.setModel('test-model')
  settings.resetSettings()
  assert.equal(settings.useSettings.getState().apiKey, 'test-key')
  assert.equal(storage.get(storedKey), 'test-key')
  assert.equal(settings.useSettings.getState().model, 'deepseek-flash')
  assert.equal(storage.has('chat-demo:model'), false)
})

test('session-only keeps the active key and preference through reset but starts empty on reload', async () => {
  storage.set(storedKey, 'test-legacy')
  const settings = await loadSettings()
  assert.equal(settings.setApiKeyStorage('session'), true)
  assert.equal(settings.useSettings.getState().apiKey, 'test-legacy')
  assert.equal(storage.has(storedKey), false)

  settings.setApiKey('test-memory')
  settings.resetSettings()
  assert.equal(settings.useSettings.getState().apiKey, 'test-memory')
  assert.equal(settings.useSettings.getState().apiKeyStorage, 'session')
  assert.equal(storage.get(preference), 'session')
  assert.equal(storage.has(storedKey), false)

  const reloaded = await loadSettings()
  assert.equal(reloaded.useSettings.getState().apiKey, null)
  assert.equal(reloaded.useSettings.getState().apiKeyStorage, 'session')

  assert.equal(settings.setApiKeyStorage('persistent'), true)
  assert.equal(settings.useSettings.getState().apiKey, 'test-memory')
  assert.equal(storage.get(storedKey), 'test-memory')
  const persisted = await loadSettings()
  assert.equal(persisted.useSettings.getState().apiKey, 'test-memory')
  assert.equal(persisted.useSettings.getState().apiKeyStorage, 'persistent')
})

test('earlier tabs honor a session-only preference the next time they save a key', async () => {
  storage.set(storedKey, 'test-legacy')
  const previousTab = await loadSettings()
  const currentTab = await loadSettings()
  assert.equal(currentTab.setApiKeyStorage('session'), true)

  previousTab.setApiKey('test-earlier-tab')
  assert.equal(previousTab.useSettings.getState().apiKey, 'test-earlier-tab')
  assert.equal(storage.has(storedKey), false)

  storage.set(storedKey, 'test-old-app')
  const reloaded = await loadSettings()
  assert.equal(reloaded.useSettings.getState().apiKey, null)
  assert.equal(storage.has(storedKey), false)
})

test('failed deletion keeps the active key and reports that the storage mode could not switch', async () => {
  storage.set(storedKey, 'test-legacy')
  const settings = await loadSettings()
  blockedRemoval = storedKey

  assert.equal(settings.setApiKeyStorage('session'), false)
  assert.equal(settings.useSettings.getState().apiKeyStorage, 'persistent')
  assert.equal(settings.useSettings.getState().apiKey, 'test-legacy')
  assert.equal(storage.has(preference), false)
  assert.equal(storage.get(storedKey), 'test-legacy')
})

test('a fresh install defaults to saving the key in this browser', async () => {
  const settings = await loadSettings()
  assert.equal(settings.useSettings.getState().apiKeyStorage, 'persistent')
  assert.equal(settings.useSettings.getState().apiKey, null)
  assert.equal(storage.has(storedKey), false)

  settings.setApiKey('test-new')
  assert.equal(storage.get(storedKey), 'test-new')
  const reloaded = await loadSettings()
  assert.equal(reloaded.useSettings.getState().apiKey, 'test-new')
  assert.equal(reloaded.useSettings.getState().apiKeyStorage, 'persistent')
})
