import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorkspaceHistory } from '../src/lib/workspaceHistory.js'
import { nearestSystemId, resolveSequence, systemIds, systemPosition } from '../src/lib/systemSequence.js'

test('系统浏览只保留顺序，刷新后读取最新名称并移除失效项', () => {
  const ids = systemIds([{ id: 5 }, { id: 3 }, { id: 5 }, { id: 6 }, { id: null }, { id: 7 }])
  const changed = [{ id: 7 }, { id: 3, name: '新别名' }, { id: 1 }, { id: 5 }]
  assert.deepEqual(ids, [5, 3, 6, 7])
  assert.deepEqual(resolveSequence(ids, changed).map(s => s.id), [5, 3, 7])
  assert.equal(resolveSequence(ids, changed)[1].name, '新别名')
  assert.deepEqual(systemPosition(ids, 3, changed), { current: 2, total: 3, previous: 5, next: 7 })
  assert.equal(nearestSystemId(ids, 6, changed), 7)
  assert.equal(nearestSystemId(ids, 6, [{ id: 5 }]), 5)
  assert.equal(nearestSystemId(ids, 6, [{ id: 9 }]), null)
  assert.deepEqual(systemPosition(ids, 6, []), { current: 0, total: 0, previous: null, next: null })
})

function sampleBrowser() {
  const location = { href: 'http://localhost/material-review/' }
  const records = [{ location: location.href, state: null }]
  let listener
  let index = 0
  const history = {
    get state() { return records[index].state },
    replaceState(state, title, url) {
      location.href = new URL(url, location.href).href
      records[index] = { location: location.href, state }
    },
    pushState(state, title, url) {
      records.length = ++index
      this.replaceState(state, title, url)
    },
    back() { this.go(-1) },
    go(delta) {
      const next = index + delta
      if (!records[next]) return
      index = next
      location.href = records[index].location
      listener?.({ state: records[index].state })
    },
  }
  return {
    location, history, records,
    addEventListener(event, fn) { listener = fn },
    removeEventListener(event, fn) { if (listener === fn) listener = undefined },
  }
}

test('浏览器历史不写入筛选条件，拒绝离开后保持索引，前进和分支依序恢复', () => {
  const browser = sampleBrowser()
  let view = { nav: 'systems', query: '未公开测试词', page: 1 }
  let allow = true
  const options = {
    snapshot: () => ({ ...view }),
    allowLeave: () => allow,
    restore: state => { view = { ...state } },
    fallback: () => ({ nav: 'overview' }),
  }
  const nav = createWorkspaceHistory(browser, options)
  nav.start()
  nav.push('/material-review/')
  view = { nav: 'system', id: 21 }
  nav.push('/material-review/settings')
  view = { nav: 'settings' }
  allow = false
  browser.history.back()
  assert.equal(view.nav, 'settings')
  assert.equal(nav.index, 2)
  assert.equal(nav.pending, false)
  assert.match(browser.location.href, /material-review\/settings$/)
  allow = true
  nav.push('/material-review/settings?group=mail')
  view = { nav: 'settings', group: 'mail' }
  assert.equal(nav.backTo('systems'), false)
  assert.equal(nav.backTo('system', 1), true)
  assert.equal(view.id, 21)
  browser.history.back()
  assert.equal(view.query, '未公开测试词')
  browser.history.go(1)
  assert.equal(view.id, 21)
  nav.push('/material-review/')
  view = { nav: 'tasks' }
  assert.doesNotMatch(JSON.stringify(browser.records), /未公开测试词|query|21,"nav"/)
  nav.stop()
  const nextLogin = createWorkspaceHistory(browser, options)
  nextLogin.start()
  browser.history.back()
  assert.deepEqual(view, { nav: 'overview' })
  nextLogin.stop()
})
