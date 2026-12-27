import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createReaderPositions, nativeFragment, nativePosition } from '../src/lib/readerPositions.js'

test('reading memory isolates file identity, view, source type, owning and source rounds', () => {
  const memory = createReaderPositions()
  const row = { id: 'a', file_name: '说明.txt', evidence_run_id: 8 }
  const read = (run = 9, item = 11, kind = 'evidence', source = row, mode = 'markdown') =>
    memory.forView(run, item, kind, source, mode)
  read().top = 27
  assert.equal(read('9', '11').top, 27)
  for (const entry of [
    read(12), read(9, 12), read(9, 11, 'material'),
    read(9, 11, 'evidence', { ...row, id: 'b' }),
    read(9, 11, 'evidence', { ...row, evidence_run_id: 7 }),
    read(9, 11, 'evidence', row, 'comparison'),
  ]) assert.equal(entry.top, undefined)
  memory.clear()
  assert.equal(read().top, undefined)
})

test('recent positions survive bounded eviction', () => {
  const memory = createReaderPositions(2)
  const get = id => memory.forView(9, 11, 'material', { id }, 'native')
  get('a').page = 3
  get('b').page = 8
  assert.equal(get('a').page, 3)
  get('c').page = 2
  assert.equal(get('a').page, 3)
  assert.equal(get('b').page, undefined)
})

test('native PDF restores explicit pages separately from a matching coordinate', () => {
  const hits = [{ page: 2, x: 10, y: 20 }, { page: 3, x: 0, y: 0 }]
  const url = (matches, saved = {}) => nativeFragment(nativePosition(matches, saved), matches)
  assert.equal(url([]), '#page=1&view=FitH')
  assert.equal(url(hits), '#page=2&zoom=125,10,20')
  assert.equal(url(hits, { page: 3, x: 0, y: 0, zoom: '150' }), '#page=3&zoom=150,0,0')
  assert.equal(url(hits, { page: 3, zoom: 'fit' }), '#page=3&view=FitH')
  assert.equal(url(hits, { page: 3, zoom: '100' }), '#page=3&zoom=100')
  assert.equal(url(hits, { page: 5, x: 50, y: 30 }), '#page=2&zoom=125,10,20')
})
