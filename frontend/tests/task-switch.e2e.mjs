import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, openSystem } from './review-fixture.mjs'

function gate() {
  let open
  const ready = new Promise(resolve => { open = resolve })
  return { ready, open }
}

async function scenario(page, mode) {
  const systems = buildSystems(2)
  const system = systems[0]
  const run = (id, domain) => ({
    id, system_id: 1, run_no: id, review_domain: domain, status: 'failed',
    review_type: 'full', total: 1, passed: 0, failed: 1, average_score: 20,
  })
  const pending = mode === 'pending' || mode === 'pending-leave'
  const single = mode === 'single' || pending
  const kept = Array.from({ length: single ? 0 : 18 }, (_, i) => run(i + 1, 'M'))
  const source = run(19, 'B')
  const target = run(20, 'S')
  Object.assign(system, {
    review_domains: single ? ['B'] : ['B', 'M'], latest_runs_by_domain: single ? { B: 19 } : { B: 19, M: 18 },
    latest_run_id: 19, run_count: 19,
  })
  const running = {
    id: 71, status: 'running', system_id: 1, system_display_name: system.display_name, task_type: 'existing_full',
    requested_review_domain: 'S', material_domain_action: 'switch_domain', source_review_domain: 'B',
    source_base_run_id: 19, created_at: '2026-12-24T05:00:00Z',
  }
  const task = { ...running, status: 'succeeded', domain_switch_applied: true, review_run_id: mode === 'wrong-link' ? 18 : 20, run_no: 20, review_status: 'failed' }
  const past = { ...running, id: 70, requested_review_domain: 'M', material_domain_action: 'update_domain', status: 'succeeded',
    review_run_id: 1, run_no: 1, average_score: 20, review_status: 'failed' }
  const blocked = gate()
  const release = gate()
  let done = false
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const { calls, unexpected } = await mockWorkspace(page, { systems, async intercept(route, { path, params }) {
    if (path === '/api/review-tasks') {
      const items = done ? [task, past] : [running, past]
      await json(route, { items: params.has('active') ? items.filter(row => row.status === 'running') : items })
    } else if (path === '/api/review-tasks/71') {
      await json(route, { task })
    } else if (path === '/api/systems' && done && mode === 'leave') {
      blocked.open()
      await release.ready
      await json(route, { items: systems })
    } else if (path === '/api/systems/1/runs') {
      if (done && mode === 'during') {
        blocked.open()
        await release.ready
      }
      await json(route, { system, runs: [done ? target : source, ...kept.slice().reverse()] })
    } else if (path === '/api/systems/1/review-summary') {
      await json(route, { domains: [done ? target : source, kept.at(-1)], status: 'failed', total: 105, failed: 105 })
    } else if (path === '/api/systems/1/review-items') {
      const offset = Number(params.get('offset'))
      const limit = Number(params.get('limit'))
      const items = Array.from({ length: 105 }, (_, i) => ({
        id: 200 + i, review_item_id: 200 + i, run_id: 18, run_no: 18, review_domain: 'M',
        item_name: '汇总检查项' + (i + 1), pass: false, review_status: 'failed', score: 20,
      }))
      await json(route, { items: items.slice(offset, offset + limit), total: items.length, offset, limit })
    } else if (/^\/api\/review-runs\/\d+$/.test(path)) {
      const id = Number(path.split('/').at(-1))
      if (pending && id === source.id) {
        blocked.open()
        await release.ready
      }
      const selected = [...kept, source, target].find(item => item.id === id)
      // The compact report identifies its items, but does not repeat the parent run ID.
      const item = { review_item_id: 100 + id, item_name: '轮次检查项' + id, pass: false, score: 20 }
      await json(route, { run: selected, system, report: { summary: selected, check_results: [item] } })
    } else if (/^\/api\/review-runs\/(19|1)\/items\/(119|101)\/(evidence|materials)$/.test(path)) {
      const id = Number(path.split('/')[3])
      await json(route, { run_id: id, run_no: id, item_id: 100 + id, evidences: [], materials: [] })
    } else return false
    return true
  } })
  const main = page.locator('#workspace')
  const history = n => main.locator('.round-card').filter({ hasText: '第 ' + n + ' 轮' })
  const selected = main.locator('.round-card[aria-current="step"]')
  const item = n => main.getByText('轮次检查项' + n, { exact: true }).first()
  const reader = page.locator('section[aria-modal="true"][aria-label$="源文件"]')
  const count = path => calls.filter(call => call.path === path).length
  await main.locator('[data-task-id="71"]').waitFor()
  if (mode === 'linked') {
    await button(main.locator('[data-task-id="70"]'), '查看报告').click()
    await item(1).waitFor()
    assert.ok(await selected.evaluate(card => {
      const box = card.getBoundingClientRect()
      const list = card.parentElement.getBoundingClientRect()
      return box.left >= list.left - 1 && box.right <= list.right + 1
    }), '从任务进入旧轮次后，选中卡片应出现在横向容器中')
    await selected.evaluate(card => { card.parentElement.scrollLeft = 0 })
  } else {
    await openSystem(page, system.display_name)
    if (!single) await main.locator('[data-check-item-id]').first().waitFor()
    if (pending) {
      await blocked.ready
    } else if (mode === 'aggregate') {
      await button(page.getByRole('navigation', { name: '检查项分页' }), '下一页').click()
      await main.getByText('汇总检查项105').waitFor()
    } else {
      const id = mode === 'kept' ? 1 : 19
      if (mode === 'explicit' || mode === 'wrong-link') await button(page, 'B 域').click()
      else if (!single) await history(id).click()
      await item(id).waitFor()
      if (mode === 'source' || mode === 'kept') {
        const materials = page.waitForResponse(r => r.url().endsWith('/materials'))
        await button(main, '源文件').click()
        await reader.waitFor()
        await materials
      }
    }
  }

  Object.assign(system, {
    review_domains: single ? ['S'] : ['M', 'S'], latest_run_id: 20,
    latest_runs_by_domain: single ? { S: 20 } : { M: 18, S: 20 },
  })
  const before = count('/api/systems/1/runs')
  const limit = calls.filter(c => c.path.endsWith('/review-items')).at(-1)?.params.get('offset')
  done = true
  const notice = page.getByText('材料域切换已生效')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  if (mode === 'leave' || mode === 'during') {
    const pending = mode === 'leave' ? '/api/systems' : '/api/systems/1/runs'
    await Promise.race([blocked.ready, notice.waitFor().then(() => { throw new Error('未等到刷新 ' + pending) })])
    try {
      if (mode === 'leave') {
        await button(page, '返回系统登记簿').click()
        await main.locator('tbody tr:visible').first().waitFor()
      } else {
        const choice = page.waitForResponse(r => new URL(r.url()).pathname === '/api/review-runs/2')
        await history(2).click()
        await (await choice).finished()
      }
    } finally {
      release.open()
    }
  }
  try {
    await notice.waitFor({ state: 'attached' })
    if (mode === 'pending-leave') {
      await button(page, '返回系统登记簿').click()
      await main.locator('tbody tr:visible').first().waitFor()
    }
  } finally {
    release.open()
  }
  if (mode === 'pending') await item(20).waitFor()
  if (mode === 'leave' || mode === 'pending-leave') {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(count('/api/systems/1/runs'), before)
    await main.locator('tbody tr:visible').first().waitFor()
  } else if (mode === 'wrong-link') {
    await main.getByText(/第 19 轮已移除/).waitFor()
    assert.equal(count('/api/review-runs/18'), 0)
    assert.equal(count('/api/review-runs/20'), 0)
  } else if (mode === 'aggregate') {
    assert.equal(await selected.count(), 0)
    const pages = calls.filter(c => c.path.endsWith('/review-items'))
    assert.equal(pages.length, 3)
    assert.equal(pages.at(-1).params.get('offset'), limit)
    await main.getByText('汇总检查项105').waitFor()
  } else {
    const id = single || ['source', 'explicit'].includes(mode) ? 20 : mode === 'during' ? 2 : 1
    const actual = await selected.allTextContents()
    assert.equal(actual.length, 1, '切换后应保留可读轮次 ' + mode)
    assert.match(actual[0], new RegExp('第 ' + id + ' 轮'), mode)
    assert.equal(count('/api/review-runs/20'), id === 20 ? 1 : 0)
    if (mode === 'kept') {
      assert.ok(await reader.isVisible())
      await page.keyboard.press('Escape')
    }
    await reader.waitFor({ state: 'hidden' })
    await item(id).waitFor()
    if (mode === 'linked') assert.equal(await selected.evaluate(card => card.parentElement.scrollLeft), 0)
  }
  assert.deepEqual(unexpected, [])
  assert.deepEqual(errors, [])
}

export default async function taskSwitch(page) {
  const failures = []
  for (const mode of ['source', 'explicit', 'single', 'pending', 'pending-leave', 'wrong-link', 'kept', 'aggregate', 'during', 'leave', 'linked']) {
    const target = await page.context().newPage()
    target.setDefaultTimeout(8000)
    try {
      await scenario(target, mode)
    } catch (error) {
      failures.push(mode + ' ' + (error.stack || error).slice(0, 460))
    } finally {
      await target.close()
    }
  }
  assert.equal(failures.length, 0, failures.join('\n'))
}
