import assert from 'node:assert/strict'
import { mockWorkspace, json } from './review-fixture.mjs'

export default async function materialTrace(page) {
  const summary = { total: 3, attention: 1, needs_review: 1, complete: true,
    usage: { program: 1, text: 1, fields_only: 1, cited: 2 },
    counts: { ready: 1, partial: 1, failed: 1, skipped: 0, unprocessed: 0 } }
  const files = [{ id: 1, state: 'failed', reason: 'no_text', name: '演练/'.repeat(25) + '扫描件.pdf' },
    { id: 2, state: 'partial', reason: 'warning', name: '说明.pdf', unread_pages: [2, 5] }, { id: 3, state: 'ready' }].map(file => ({
      ...file, uses: [], items: ['演练'], blocks: 0, locations: [], requests: [], citations: [], size: 123 }))
  await mockWorkspace(page, { async intercept(route, { path, params }) {
    if (path === '/api/review-tasks') {
      await json(route, { items: params.get('active') ? [] : [{ id: 8, status: 'failed', task_type: 'new_full',
        error_code: 'MATERIAL_EVIDENCE_UNRESOLVED', evidence_review: { pending: true, total: 1,
          issues: [{ item_name: '演练', code: 'drill', message: '请补充可检索文件' }] },
        requested_system_name: '档案', created_at: '2026-12-12T09:30:00', material_trace: summary }] })
    } else if (path === '/api/material-trace') {
      assert.equal(params.get('task_id'), '8')
      const results = params.get('state') ? files.slice(0, 1) : files
      await json(route, { items: ['演练'], reasons: ['no_text'], total: results.length, files: results })
    } else return false
    return true
  } })
  await page.getByRole('navigation').getByRole('button', { name: /^审核任务/ }).first().click()
  await page.getByRole('button', { name: /^待核对/ }).first().click()
  const pending = page.getByRole('group', { name: '待核对材料' })
  await pending.getByRole('button', { name: '查看明细' }).click()
  await page.getByText('请补充可检索文件').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  const trigger = page.getByRole('button', { name: '查看解析明细' })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '材料解析情况' })
  await dialog.getByText('仅传字段 1 份').waitFor()
  await dialog.getByText(/未提取到文字 ·/).waitFor()
  assert.equal(await dialog.getByText('说明.pdf').count(), 0)
  await dialog.getByLabel('解析状态').selectOption('')
  await dialog.getByText('受限材料 #3').waitFor()
  await dialog.getByText(/第 2、5 页没有可提取的文字/).waitFor()
  await page.setViewportSize({ width: 390, height: 812 })
  await dialog.locator('summary').first().click()
  await dialog.getByText(/成员 #1/).waitFor()
  assert(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.activeElement?.textContent.includes('查看解析明细'))
}
