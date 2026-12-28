import assert from 'node:assert/strict'
import { pageGrid, readingWindows, rowLimit, searchSheet } from '../src/lib/readingSheet.js'
import { openArchive } from '../src/lib/readingArchive.js'
import { readingFixture } from './reading-fixture.mjs'

const result = openArchive(readingFixture(true).body, '1'.repeat(32))
const sheet = result.sheets[0]
assert.equal(rowLimit(sheet), 60)
assert.deepEqual(searchSheet(sheet, '主机-64'), [{ index: 63, address: 'A64' }])
assert.equal(pageGrid(sheet, 1)[0].cells[1].address, 'C61')
assert.equal(pageGrid(sheet, 1)[0].cells[1].text.includes('\n'), false)
sheet.merges = [{ ref: 'A59:C62', anchor: 'A59', intersection: 'A59:C62' }]
const page = pageGrid(sheet, 0)
assert.equal(page[58].cells[0].rowspan, 2)
assert.equal(page[58].cells[0].colspan, 2)
assert.equal(page[59].cells[1].skip, true)
assert.equal(pageGrid(sheet, 1)[0].cells[0].hint, '合并自 A59')
assert.deepEqual(readingWindows([{ range: 'A65:C65' }, { range: 'A66:C80' }], sheet).map(x=>x.range), ['A65:C65', 'A66:C80'])
const word = openArchive(readingFixture().body, '1'.repeat(32))
assert.equal(word.images.size, 1)
assert.equal(word.positions[1][0].offset, 1)
assert.equal(word.lines[2], '![外链](https://example.invalid/x)')
assert.throws(() => openArchive(readingFixture().body, '2'.repeat(32)), /来源/)
