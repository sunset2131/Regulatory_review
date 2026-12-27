import assert from 'node:assert/strict'
import test from 'node:test'
import { effectScope, ref } from 'vue'
import { useAddressBookPage, useContactSelection } from '../src/composables/useAddressBook.js'
import { checkValidatedContacts, contactSnapshot, ownerFromContact, ownerReferences } from '../src/lib/contactSelection.js'

const first = { id: 1, name: '甲', email: 'a@example.org', phone: '82401', enabled: true, selectable: true, version: 'v1' }
const second = { id: 2, name: '乙', email: 'b@example.org', phone: '82402', enabled: true, selectable: true, version: 'v2' }
const waitForSearch = () => new Promise((resolve) => setTimeout(resolve, 300))

// Requests deliberately ignore abort to exercise the response guard as well.
function setup(options) {
  const scope = effectScope()
  const requests = []
  function fetchPage(params, signal) {
    return new Promise((resolve, reject) => {
      requests.push({ params, signal, resolve, reject })
    })
  }
  const book = scope.run(() => useAddressBookPage(fetchPage, options))
  return { book, requests, scope }
}

test('a new query invalidates the previous request before debounce and clears stale actions', async () => {
  const { book, requests, scope } = setup()
  requests[0].resolve({ items: [first], total: 1 })
  await Promise.resolve()
  assert.equal(book.contacts.value.length, 1)

  book.reload()
  book.query.value = ' 乙 '
  assert.equal(requests[1].signal.aborted, true)
  assert.equal(requests.length, 2)
  assert.deepEqual(book.contacts.value, [])
  requests[1].resolve({ items: [first], total: 1 })
  await Promise.resolve()
  assert.deepEqual(book.contacts.value, [])
  assert.equal(book.loading.value, true)

  await waitForSearch()
  assert.deepEqual(requests[2].params, { q: '乙', limit: 100, offset: 0 })
  requests[2].resolve({ items: [second], total: 1 })
  await Promise.resolve()
  assert.deepEqual(book.contacts.value, [second])
  assert.equal(book.loading.value, false)
  scope.stop()
})

test('Enter cancels the timer, clearing search is immediate, old failures cannot end newer loading', async () => {
  const { book, requests, scope } = setup({ enabled: true })
  book.query.value = '甲'
  book.reload()
  book.query.value = ''
  assert.equal(requests[1].signal.aborted, true)
  assert.deepEqual(requests[2].params, { limit: 100, offset: 0, enabled: true })
  requests[1].reject(new Error('过期失败'))
  await Promise.resolve()
  assert.equal(book.error.value, '')
  assert.equal(book.loading.value, true)
  requests[2].resolve({ items: [second], total: 1 })
  await Promise.resolve()
  requests[0].resolve({ items: [first], total: 1 })
  await waitForSearch()
  assert.equal(requests.length, 3)
  assert.deepEqual(book.contacts.value, [second])
  scope.stop()
})

test('errors hide old rows and counts, retry repeats the same page, shrinking results clamp the page', async () => {
  const { book, requests, scope } = setup()
  requests[0].resolve({ items: [first], total: 105 })
  await Promise.resolve()
  book.goToPage(2)
  assert.equal(requests[1].params.offset, 100)
  requests[1].reject(new Error('网络中断'))
  await Promise.resolve()
  assert.equal(book.error.value, '网络中断')
  assert.equal(book.loading.value, false)
  assert.deepEqual(book.contacts.value, [])
  assert.equal(book.total.value, 0)
  book.reload()
  assert.deepEqual(requests[2].params, requests[1].params)
  requests[2].resolve({ items: [], total: 100 })
  await Promise.resolve()
  assert.equal(requests[3].params.offset, 0)
  assert.equal(book.loading.value, true)
  requests[3].resolve({ items: [second], total: 100 })
  await Promise.resolve()
  assert.equal(book.page.value, 1)
  assert.equal(book.error.value, '')
  assert.deepEqual(book.contacts.value, [second])
  scope.stop()
})

test('changing the status or keyword resets pagination and retains the active filters', async () => {
  const { book, requests, scope } = setup()
  requests[0].resolve({ items: [first], total: 105 })
  await Promise.resolve()
  book.goToPage(2)
  book.selectedEnabled.value = false
  assert.equal(requests[1].signal.aborted, true)
  assert.deepEqual(requests[2].params, { enabled: false, offset: 0, limit: 100 })
  requests[2].resolve({ items: [first], total: 105 })
  await Promise.resolve()
  book.goToPage(2)
  book.query.value = '甲'
  book.reload()
  assert.deepEqual(requests[4].params, { enabled: false, q: '甲', offset: 0, limit: 100 })
  scope.stop()
})

test('resizing while requesting a later page invalidates it and retains the search and status', async () => {
  const { book, requests, scope } = setup({ enabled: true })
  book.query.value = '甲'
  book.reload()
  requests[1].resolve({ items: [first], total: 105 })
  await Promise.resolve()
  book.goToPage(2)
  book.changePageSize(20)
  assert.equal(requests[2].signal.aborted, true)
  assert.equal(book.pageSize.value, 20)
  assert.equal(book.page.value, 1)
  assert.deepEqual(requests[3].params, { enabled: true, q: '甲', limit: 20, offset: 0 })
  requests[2].resolve({ items: [second], total: 2 })
  await Promise.resolve()
  assert.deepEqual(book.contacts.value, [])
  assert.equal(book.loading.value, true)
  requests[3].resolve({ items: [first], total: 105 })
  await Promise.resolve()
  for (const size of [20, 0, NaN, 1.5, 201]) book.changePageSize(size)
  for (const page of [0, 1, 1.5, 7, NaN]) book.goToPage(page)
  assert.equal(requests.length, 4)
  book.goToPage(6)
  assert.equal(requests[4].params.offset, 100)
  requests[4].resolve({ items: [], total: 99 })
  await Promise.resolve()
  assert.deepEqual(requests[5].params, { enabled: true, q: '甲', limit: 20, offset: 80 })
  assert.equal(book.page.value, 5)
  scope.stop()
})

test('closing cancels searches and responses, reopening starts fresh, disposing blocks any later reload', async () => {
  const open = ref(false)
  const { book, requests, scope } = setup({ isOpen: () => open.value })
  assert.equal(requests.length, 0)
  open.value = true
  book.query.value = '甲'
  open.value = false
  open.value = true
  assert.equal(book.query.value, '')
  open.value = false
  assert.equal(requests[1].signal.aborted, true)
  open.value = true
  requests[1].reject(new Error('已关闭'))
  requests[2].resolve({ items: [second], total: 1 })
  await waitForSearch()
  assert.equal(requests.length, 3)
  assert.deepEqual(book.contacts.value, [second])
  assert.equal(book.error.value, '')
  book.reload()
  scope.stop()
  assert.equal(requests[3].signal.aborted, true)
  book.reload()
  assert.equal(requests.length, 4)
})

test('selection survives empty results, removes only this page and excludes duplicate or existing emails', () => {
  const scope = effectScope()
  const contacts = ref([first])
  const existing = ref(['  ALREADY@example.org '])
  const picker = scope.run(() => useContactSelection(contacts, () => existing.value))
  picker.toggleRow(picker.rows.value[0])
  contacts.value = [
    second,
    { ...first, id: 3, email: '  A@example.ORG ' },
    { ...first, id: 4, email: 'already@example.org' },
    { ...first, id: 5, email: 'disabled@example.org', enabled: false },
    { ...first, id: 6, email: 'six@example.org' },
    { ...first, id: 7, email: ' B@example.org' },
    { ...first, id: 8, email: 'eight@example.org', selectable: false },
    { ...first, id: 9, email: 'nine@example.org', version: null },
  ]
  assert.equal(picker.selectable.value.length, 2)
  picker.toggleRow(picker.rows.value[0])
  assert.equal(picker.partiallySelected.value, true)
  assert.deepEqual(picker.chosen.value, [first, second])
  picker.togglePage()
  assert.equal(picker.allSelected.value, true)
  assert.equal(picker.chosen.value.length, 3)
  picker.togglePage()
  assert.deepEqual(picker.chosen.value, [first])
  picker.toggleRow(picker.rows.value[0])
  contacts.value = []
  assert.equal(picker.allSelected.value, false)
  assert.deepEqual(picker.chosen.value, [first, second])
  existing.value = [' A@example.org ']
  assert.deepEqual(picker.chosen.value, [second])
  picker.clearSelection()
  assert.deepEqual(picker.chosen.value, [])
  scope.stop()
})

test('changed email, version or eligibility leaves the original selection visible until explicit removal', () => {
  const scope = effectScope()
  const contacts = ref([first, second])
  const picker = scope.run(() => useContactSelection(contacts, () => []))
  picker.togglePage()
  contacts.value = [{ ...first, phone: '82403', version: 'v3' }, { ...second, email: 'replacement@example.org' }]
  assert.deepEqual(picker.chosen.value, [first, second])
  assert.deepEqual([...picker.invalid.value], [1, 2])
  assert.equal(picker.rows.value[1].checked, false)
  picker.removeContact(2)
  picker.toggleRow(picker.rows.value[1])
  contacts.value = [{ ...first, enabled: false }]
  assert.equal(picker.chosen.value.length, 2)
  assert.equal(picker.chosen.value[1].id, second.id)
  assert.deepEqual([...picker.invalid.value], [1])
  picker.removeContact(first.id)
  picker.removeContact(second.id)
  assert.deepEqual(picker.chosen.value, [])
  scope.stop()
})

test('only stable references and independent email flags leave the owner editor', () => {
  const row = ownerFromContact(first, false)
  const refs = ownerReferences([row, ownerFromContact(second, false)])
  assert.deepEqual(refs, [
    { address_book_contact_id: 1, address_book_version: 'v1', enabled: false },
    { address_book_contact_id: 2, address_book_version: 'v2', enabled: false },
  ])
  assert.deepEqual(checkValidatedContacts(refs, { items: [second, first] }), [first, second])
  assert.throws(() => checkValidatedContacts(refs, { items: [{ ...first, version: 'other' }, second] }))
  assert.throws(() => checkValidatedContacts(refs, { items: [first] }))
  assert.throws(() => ownerReferences([]))
  assert.throws(() => ownerReferences([row, row]))
  assert.throws(() => ownerReferences([{ ...row, selectable: false }]))
  assert.throws(() => ownerReferences([{ ...row, enabled: 'true' }]))
  assert.throws(() => contactSnapshot({ items: [] }))
  assert.equal(contactSnapshot({ items: [], version: 0 }).version, 0)
})

test('a broken list response shows an error instead of exposing an empty or unusable table', async () => {
  const { book, requests, scope } = setup()
  requests[0].resolve({ total: 10, items: null })
  await Promise.resolve()
  assert.match(book.error.value, /负责人列表/)
  assert.deepEqual(book.contacts.value, [])
  assert.equal(book.loading.value, false)
  scope.stop()
})
