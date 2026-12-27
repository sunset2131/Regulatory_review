// Browser-side elapsed time includes the local routing fixture. No real back end, HTTP cache or network compression.
import assert from 'node:assert/strict'
import { button, json, mockWorkspace, openSystem } from './review-fixture.mjs'

async function snapshot(page) {
  return page.evaluate(() => {
    const scripts = performance.getEntriesByType('resource').filter(entry => new URL(entry.name).pathname.endsWith('.js'))
    return {
      ms: Math.round(performance.now()),
      bytes: scripts.reduce((sum, entry) => sum + entry.decodedBodySize, 0),
      scripts: scripts.length,
    }
  })
}

async function sample(browser, serve) {
  const context = await browser.newContext({ locale: 'zh-CN', serviceWorkers: 'block' })
  try {
    await context.route('**/*', route => serve(route, ''))
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    const { unexpected } = await mockWorkspace(page, { async intercept(route, { path }) {
      if (path !== '/api/systems/1/extractions/metadata') return false
      await json(route, { review_domain: 'B', review_run_id: 101, workbooks: {} })
      return true
    } })
    await page.getByText('暂无审核任务').waitFor()
    const start = await snapshot(page)
    assert.ok(start.bytes > 0)
    await openSystem(page, '巡检系统001')
    const tabs = page.getByRole('tablist', { name: '系统工作区' })
    async function openExtraction() {
      const before = await snapshot(page)
      const mark = await tabs.getByRole('tab', { name: '信息提取' }).evaluate(element => {
        const time = performance.now()
        element.click()
        return time
      })
      await page.getByText('暂无标准清单提取数据', { exact: true }).waitFor()
      const after = await snapshot(page)
      return { ms: Math.round(after.ms - mark), extraBytes: after.bytes - before.bytes }
    }
    const cold = await openExtraction()
    await tabs.getByRole('tab', { name: '审核报告' }).click()
    await page.getByText('暂无标准清单提取数据', { exact: true }).waitFor({ state: 'hidden' })
    const warm = await openExtraction()
    assert.deepEqual(unexpected, [])
    return {
      workbenchBytes: start.bytes, workbenchScripts: start.scripts, workbenchMs: start.ms,
      extractionBytes: cold.extraBytes, extractionMs: cold.ms, reopenBytes: warm.extraBytes, reopenMs: warm.ms,
    }
  } finally {
    await context.close()
  }
}

export async function measure(browser, serve) {
  const results = []
  for (let i = 0; i < 7; i++) results.push(await sample(browser, serve))
  console.log('Local fixture measurements, 7 independent browser contexts')
  for (const key of Object.keys(results[0])) {
    const values = results.map(result => result[key]).sort((a, b) => a - b)
    console.log(key, 'median', values[3], 'max', values[6], 'samples', values.join(','))
  }
}
