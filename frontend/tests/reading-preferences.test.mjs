import test from 'node:test'
import assert from 'node:assert/strict'
import { readingPreferences } from '../src/lib/readingPreferences.js'

test('workspace preference storage separates accounts and never stores reading data', () => {
  const store = new Map()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => store.get(key), setItem: (key, data) => store.set(key, data),
  } })
  const user = readingPreferences('alpha')
  user.save({ fontSize: 18, wrap: true, path: 'private', query: 'hidden' })
  assert.deepEqual(user.load(), { fontSize: 18, wrap: true })
  assert.deepEqual(JSON.parse([...store.values()][0]), { fontSize: 18, wrap: true })
  assert.deepEqual(readingPreferences('beta').load(), { fontSize: 16, wrap: false })
  user.save({ fontSize: 500, wrap: 'true' })
  assert.deepEqual(user.load(), { fontSize: 16, wrap: false })
  delete globalThis.localStorage
  assert.doesNotThrow(() => user.save({ wrap: true }))
  assert.deepEqual(user.load(), { fontSize: 16, wrap: false })
})
