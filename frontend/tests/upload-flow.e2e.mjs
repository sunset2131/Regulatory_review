import assert from 'node:assert/strict'
import { buildSystems, button, json, mockWorkspace, saveScreen } from './review-fixture.mjs'

// A small ZIP containing README.txt. The content request must carry these exact bytes.
const zip = Buffer.from('UEsDBBQAAAAAAAVxm13DdgvxBgAAAAYAAAAKAAAAUkVBRE1FLnR4dHNhbXBsZVBLAQIUABQAAAAAAAVxm13DdgvxBgAAAAYAAAAKAAAAAAAAAAAAAACAAQAAAABSRUFETUUudHh0UEsFBgAAAAABAAEAOAAAAC4AAAAAAA==', 'base64')
const sessionPath = '/api/review-uploads'
const conflictPath = '/api/systems/name-conflicts'
const stale = { code: 'REVIEW_SOURCE_BASE_RUN_STALE', message: '源材料域最新轮次已变化，请刷新后重新提交。' }
const dialog = (page, name) => page.getByRole('dialog', { name, exact: true })
const slot = (locator, name) => locator.locator('[data-slot="' + name + '"]:visible')
const hasSlot = async (locator, name) => assert.equal(await locator.getAttribute('data-slot'), name)
const fits = async locator => assert.ok(await locator.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
const focused = async locator => assert.ok(await locator.evaluate(el => document.activeElement === el))
const visibleInModal = async locator => assert.ok(await locator.evaluate(async el => {
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const box = el.getBoundingClientRect()
  const body = el.closest('.modal-body').getBoundingClientRect()
  return box.top >= body.top - 1 && box.bottom <= body.bottom + 1 && box.width > 0 && box.height > 0
}))

function gate() {
  let open
  const ready = new Promise(resolve => { open = resolve })
  return { ready, open }
}

async function setup(page) {
  const systems = buildSystems(2)
  const sameName = systems.map((s, i) => ({
    ...s, display_name: i ? '同名乙' : '同名甲', system_name: '同名系统',
    domain_label: 'B、M 域', latest_run_no: 3,
    review_domains: ['B', 'M'], latest_runs_by_domain: { B: 101 + i, M: 201 + i },
  }))
  systems[0] = { ...sameName[0], latest_runs_by_domain: { B: 101, M: 201 } }
  const paths = ['目录甲/旧版文件.doc', '目录乙/旧版文件.doc']
  const pending = {
    id: 'sample', status: 'awaiting_confirmation', legacy_office_files: paths, can_continue: true,
    task_type: 'existing_full', system_id: 1, material_domain_action: 'switch_domain',
    source_review_domain: 'M', source_base_run_id: 205, requested_review_domain: 'S-OS',
  }
  const state = {
    sameName, paths, creates: [], contents: [], staleContents: [], confirms: 0,
    previews: 0, ledgerRows: 12, list: gate(), download: gate(), upload: gate(), confirm: gate(), checkName: null,
  }
  function advanceSource() {
    sameName[0].latest_runs_by_domain.M += 1
    sameName[0].latest_run_id = sameName[0].latest_runs_by_domain.M
    systems[0] = { ...sameName[0] }
  }
  let lists = 0
  const fixture = await mockWorkspace(page, {
    systems,
    async intercept(route, { path, method, params, data }) {
      if (path === '/api/material-templates') {
        lists += 1
        await state.list.ready
        if (lists === 1) await json(route, { detail: '模板暂不可用' }, 503)
        else await json(route, lists === 2 ? [] : [
          { id: 'BM', name: '演示模板', filename: 'sample.zip', review_domains: ['B', 'M'] },
          { id: 'OS', name: '操作系统专用模板', filename: 'os.zip', review_domains: ['S-OS'] },
        ])
      } else if (path === '/api/material-templates/BM/download') {
        await state.download.ready
        await route.fulfill({ contentType: 'application/zip', headers: { 'content-disposition': 'attachment; filename="sample.zip"' }, body: zip })
      } else if (path === '/api/systems/1/domain-replacement/preview' && method === 'GET') {
        state.previews += 1
        if (state.previews === 1) {
          await json(route, { detail: '预览服务暂不可用' }, 503)
          return true
        }
        await json(route, {
          system_id: 1, source_review_domain: 'M', target_review_domain: 'S-OS', source_run_no: 3,
          source_base_run_id: Number(params.get('source_base_run_id')), pending_mail: state.previews === 2,
          counts: {
            runs: 3, checks: 36, confirmations: 1, extractions: 6, milestones: 3, tasks: 3, uploads: 3,
            profiles: 1, notifications: 1, drafts: 2, deliveries: 1, mail_details: 5, ledger_rows: state.ledgerRows,
            ledger_workbooks: 2, ledger_jobs: 1,
          },
        })
      } else if (path === conflictPath) {
        if (state.checkName) await state.checkName.ready
        await json(route, { items: params.get('system_name') === '同名系统' ? sameName : [] })
      } else if (path === sessionPath && method === 'POST') {
        state.creates.push(data)
        if (state.creates.length === 1) await json(route, { detail: { message: '材料名称不符合要求' } }, 400)
        else if (state.creates.length === 2) {
          advanceSource()
          await json(route, { detail: stale }, 409)
        } else {
          const id = state.creates.length === 3 ? 'stale' : 'sample'
          await json(route, { upload: { id, status: 'created' } })
        }
      } else if (path === sessionPath + '/stale/content' && method === 'PUT') {
        state.staleContents.push(route.request().postDataBuffer())
        advanceSource()
        await json(route, { detail: stale }, 409)
      } else if (path === sessionPath + '/stale' && method === 'GET') {
        await json(route, { upload: { id: 'stale', status: 'failed', error_code: stale.code, error_message: stale.message } })
      } else if (path === sessionPath + '/sample/content' && method === 'PUT') {
        state.contents.push({ type: route.request().headers()['content-type'], bytes: route.request().postDataBuffer(), data })
        await state.upload.ready
        await json(route, { upload: pending })
      } else if (path === sessionPath + '/sample/confirm' && method === 'POST') {
        state.confirms += 1
        await state.confirm.ready
        if (state.confirms === 1) await json(route, { detail: '确认未成功，请重试' }, 400)
        else {
          systems[0].latest_run_id = 301
          await json(route, { task: {
            id: 41, status: 'succeeded', task_type: 'existing_full', system_id: 1, review_run_id: 301,
            review_status: 'failed', material_domain_action: 'switch_domain', domain_switch_applied: true,
            source_review_domain: 'M', requested_review_domain: 'S-OS',
          } }, 202)
        }
      } else if (path === sessionPath + '/sample' && method === 'GET') {
        await json(route, { upload: pending })
      } else return false
      return true
    },
  })
  return Object.assign(state, fixture)
}

async function templates(page, state) {
  const checklist = dialog(page, '投递前确认材料')
  const open = button(checklist, '下载材料模板')
  await open.waitFor()
  assert.equal(await slot(checklist, 'item').count(), 3)
  assert.equal(await slot(checklist, 'badge').count(), 4)
  await checklist.getByText('新系统', { exact: true }).waitFor()
  await checklist.getByText(/资产表、接口表、K8s/).first().waitFor()
  await hasSlot(checklist.getByRole('note'), 'alert')
  const list = dialog(page, '下载纳管材料模板')
  await open.click()
  await slot(list, 'skeleton').first().waitFor()
  state.list.open()
  await list.getByRole('alert').filter({ hasText: '模板暂不可用' }).waitFor()
  await button(list, '重试').click()
  await slot(list, 'empty').filter({ hasText: '暂无可下载模板' }).waitFor()
  await page.keyboard.press('Escape')
  await focused(open)
  await open.click()
  const download = button(slot(list, 'item'), /演示模板/)
  await download.waitFor()
  assert.equal(await list.getByText('操作系统专用模板').count(), 0)
  await download.press('Enter')
  await list.getByRole('status').filter({ hasText: '下载中' }).waitFor()
  assert.equal(await download.getAttribute('aria-disabled'), 'true')
  await download.press('Enter')
  const saved = page.waitForEvent('download')
  state.download.open()
  assert.equal((await saved).suggestedFilename(), 'sample.zip')
  assert.equal(state.calls.filter(c => c.path.endsWith('/download')).length, 1)
  await page.keyboard.press('Escape')
  await focused(open)
  await button(checklist, /确认无误/).click()
}

async function drop(zone, name) {
  await zone.evaluate((target, { name, bytes }) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File([new Uint8Array(bytes)], name, { type: 'application/zip' }))
    target.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
  }, { name, bytes: [...zip] })
}

async function pick(page, control, name, buffer = zip) {
  const chooser = page.waitForEvent('filechooser')
  await control.click()
  await (await chooser).setFiles({ name, mimeType: 'application/zip', buffer })
}

async function validateNewUpload(page, state, upload, output) {
  const name = upload.getByRole('textbox', { name: '系统名称', exact: true })
  await name.waitFor()
  await hasSlot(name, 'input-group-control')
  assert.ok(await slot(upload, 'card').count() >= 3)
  const zone = upload.getByRole('group', { name: '材料压缩包', exact: true })
  const start = button(upload, '开始完整审核')
  await drop(zone, '错误.docx')
  await upload.getByRole('alert').filter({ hasText: '仅支持 .zip' }).waitFor()
  assert.ok(await start.isDisabled())
  await pick(page, button(zone, '选择文件'), '材料.zip', Buffer.alloc(0))
  await upload.getByRole('alert').filter({ hasText: '文件为空' }).waitFor()
  await pick(page, button(zone, '选择文件'), '材料.zip')
  await pick(page, button(zone, '更换文件'), '材料.zip')
  assert.equal(await zone.locator('input[type=file]').inputValue(), '')
  await drop(zone, '测试材料.ZIP')
  await zone.getByText('测试材料.ZIP').waitFor()
  await start.click()
  await upload.getByRole('alert').filter({ hasText: '请填写系统名称' }).waitFor()

  await name.focus()
  await name.evaluate(el => {
    el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    el.value = '新系统'
    el.dispatchEvent(new InputEvent('input', { isComposing: true, bubbles: true, data: el.value }))
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }))
  })
  // Allow the 350 ms name lookup debounce to elapse while the IME is still open.
  await page.waitForTimeout(450)
  assert.equal(state.calls.filter(c => c.path === conflictPath).length, 0)
  const lookup = page.waitForResponse(r => new URL(r.url()).pathname === conflictPath)
  await name.evaluate(el => el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: el.value })))
  await lookup
  await name.press('Enter')
  assert.equal(state.creates.length, 0)

  const domains = upload.getByRole('radiogroup', { name: '材料审核类别' })
  await hasSlot(domains, 'radio-group')
  const first = domains.getByRole('radio', { name: /^B 域/ })
  await first.click()
  await first.click()
  assert.ok(await first.isChecked())
  await first.press('ArrowRight')
  await domains.getByRole('radio', { name: /^M 域/, checked: true }).waitFor()
  await button(upload, '从负责人列表选择').click()
  const picker = dialog(page, '从负责人列表选择')
  await picker.getByRole('checkbox', { name: /选择甲测试/ }).check()
  await button(picker, /导入选中的负责人/).click()
  await upload.getByText('甲测试', { exact: true }).waitFor()
  await upload.getByRole('checkbox', { name: '甲测试接收邮件' }).press('Enter')
  assert.equal(state.creates.length, 0)
  await name.focus()
  await saveScreen(page, output, 'upload-new')

  state.checkName = gate()
  await start.click()
  await upload.getByText('正在检查同名系统').waitFor()
  assert.ok(await start.isDisabled() && await name.isDisabled())
  await drop(zone, '意外替换.zip')
  await start.evaluate(el => el.click())
  state.checkName.open()
  await templates(page, state)
  await upload.getByRole('alert').filter({ hasText: '材料名称不符合要求' }).waitFor()
  assert.deepEqual(state.creates, [{
    file_name: '测试材料.ZIP', file_size: zip.length, task_type: 'new_full', system_name: '新系统',
    domain: 'M', contacts: [{ address_book_contact_id: 1, address_book_version: 'person-1', enabled: true }],
  }])
  assert.equal(state.contents.length, 0)
}

async function switchDomain(page, state, upload, output) {
  const name = upload.getByRole('textbox', { name: '系统名称', exact: true })
  await name.fill('同名系统')
  const first = button(upload, /归入「同名甲」/)
  const second = button(upload, /归入「同名乙」/)
  await first.waitFor()
  await hasSlot(first, 'toggle-group-item')
  await first.scrollIntoViewIfNeeded()
  await saveScreen(page, output, 'upload-candidates')
  await button(upload, '开始完整审核').click()
  await upload.getByRole('alert').filter({ hasText: '请选择归入已有系统' }).waitFor()
  const incremental = upload.getByRole('checkbox', { name: '智能增量复审' })
  assert.equal(await incremental.count(), 0)
  await first.press('Space')
  assert.equal(await first.getAttribute('aria-pressed'), 'true')
  await incremental.check()
  assert.ok(!await button(upload, '从负责人列表选择').isVisible())
  await first.press('Space')
  assert.equal(await first.getAttribute('aria-pressed'), 'false')
  assert.equal(await incremental.count(), 0)
  assert.equal(await upload.locator('[data-owner-name]:visible').innerText(), '甲测试')
  await first.click()
  assert.equal(await incremental.isChecked(), false)
  const domains = upload.getByRole('radiogroup', { name: '材料审核类别' })
  await domains.getByRole('radio', { name: /^S 域 应用系统/ }).click()
  const actions = upload.getByRole('radiogroup', { name: '操作方式' })
  assert.ok(await actions.getByRole('radio', { name: /^新增域材料/ }).isChecked())
  await actions.getByRole('radio', { name: /^切换域/ }).click()
  const sources = upload.getByRole('radiogroup', { name: '选择被替换的源域' })
  const confirm = upload.getByRole('checkbox', { name: /我已知晓/ })
  await hasSlot(confirm, 'checkbox')
  assert.ok(await confirm.isDisabled())
  await sources.getByRole('radio', { name: /^B 域/ }).click()
  const zone = upload.getByRole('group', { name: '材料压缩包', exact: true })
  await drop(zone, '临时文件.doc')
  await confirm.press('Space')
  assert.ok(await confirm.isChecked())
  await upload.getByRole('alert').filter({ hasText: '仅支持 .zip' }).waitFor()
  await drop(zone, '测试材料.ZIP')
  await sources.getByRole('radio', { name: /^M 域/ }).click()
  assert.ok(!await confirm.isChecked())
  await confirm.click()
  await domains.getByRole('radio', { name: /OS纳管/ }).click()
  assert.ok(!await confirm.isChecked())
  await confirm.click()
  await second.click()
  assert.ok(!await confirm.isChecked())
  await first.click()
  const submit = button(upload, /切换 M 域 → S 域 · OS纳管 并上传/)
  assert.ok(await submit.isDisabled())
  await confirm.click()
  state.sameName[0].latest_runs_by_domain.M = 203
  await submit.click()
  await upload.getByRole('alert').filter({ hasText: '请先确认已了解切换' }).waitFor()
  assert.ok(!await confirm.isChecked())
  await confirm.click()
  assert.equal(await upload.getByRole('alert').count(), 0)
  await saveScreen(page, output, 'upload-switch')
  await page.setViewportSize({ width: 375, height: 760 })
  const warning = upload.getByRole('group', { name: '选择被替换的源域' })
  await warning.scrollIntoViewIfNeeded()
  await visibleInModal(warning)
  await visibleInModal(confirm)
  await fits(upload.locator('.modal-body'))
  await fits(upload)
  await saveScreen(page, output, 'upload-switch-375')
  await page.setViewportSize({ width: 1440, height: 900 })

  const checklist = dialog(page, '切换材料域前确认材料')
  await submit.click()
  await checklist.getByRole('alert').filter({ hasText: '审核、提取数据' }).waitFor()
  await checklist.getByText('交维设备清单、主机账号清单已填写完成').waitFor()
  const approve = button(checklist, /确认切换为/)
  const retry = button(checklist, '刷新范围')
  await checklist.getByText('预览服务暂不可用').waitFor()
  assert.ok(await approve.isDisabled())
  await retry.click()
  await checklist.getByText(/源域有待发送/).waitFor()
  assert.ok(await approve.isDisabled())
  await retry.click()
  await checklist.locator('dt', { hasText: '台账记录' }).waitFor()
  state.ledgerRows = 13
  await approve.click()
  await checklist.getByText(/影响范围已变化/).waitFor()
  await checklist.getByText('13', { exact: true }).waitFor()
  assert.equal(state.creates.length, 1)
  const request = state.calls.filter(c => c.path.endsWith('/domain-replacement/preview')).at(-1)
  assert.deepEqual(Object.fromEntries(request.params), { source_review_domain: 'M', target_review_domain: 'S-OS', source_base_run_id: '203' })
  await page.setViewportSize({ width: 375, height: 810 })
  await fits(checklist.locator('.modal-body'))
  await saveScreen(page, output, 'upload-impact-375')
  await page.setViewportSize({ width: 1440, height: 900 })
  await saveScreen(page, output, 'upload-impact')
  await button(checklist, '再检查一下').click()
  assert.equal(state.creates.length, 1)

  // A new M-domain run can arrive before either session creation or the content PUT.
  // Neither conflict may implicitly authorize deletion of a newer source history.
  const payload = {
    file_name: '测试材料.ZIP', file_size: zip.length, task_type: 'existing_full', system_id: 1,
    material_domain_action: 'switch_domain', domain: 'S-OS', source_review_domain: 'M', contacts: [],
  }
  for (const [step, previous] of [203, 204].entries()) {
    const from = state.calls.length
    await submit.click()
    await button(checklist, /确认切换为/).click()
    await upload.getByRole('alert').filter({ hasText: stale.message }).waitFor()
    assert.equal(state.creates.length, 2 + step, '源轮次过期后不能自动提交新会话')
    assert.deepEqual(state.staleContents, step ? [zip] : [], '源轮次过期后不能自动发送或重传 ZIP')
    await sources.getByText('审核记录 ID ' + (previous + 1)).waitFor()
    const requests = state.calls.slice(from)
    assert.ok(requests.some(c => c.method === 'GET' && c.path === '/api/systems'), '工作台需刷新系统列表')
    assert.ok(!requests.some(c => c.path.endsWith('/runs')), '不能打断另一系统的详情请求')
    assert.equal(await confirm.isChecked(), false)
    assert.ok(await submit.isDisabled())
    assert.deepEqual(state.creates.at(-1), { ...payload, source_base_run_id: previous })
    assert.equal(state.contents.length, 0)
    await confirm.click()
  }
  assert.equal(state.calls.filter(c => c.path === sessionPath + '/stale' && c.method === 'GET').length, 1)
  await submit.click()
  // A routed request doesn't use a real network. Dispatch browser upload events on
  // the original XHR while the server response is held, without changing its body.
  await page.evaluate(() => {
    const send = XMLHttpRequest.prototype.send
    XMLHttpRequest.prototype.send = function (body) {
      if (body instanceof File) {
        XMLHttpRequest.prototype.send = send
        window.reportBytes = loaded => this.upload.dispatchEvent(new ProgressEvent('progress', {
          loaded, total: body.size, lengthComputable: true,
        }))
      }
      return send.call(this, body)
    }
  })
  const content = page.waitForRequest(r => r.method() === 'PUT' && r.url().endsWith('/sample/content'))
  await button(checklist, /确认切换为/).click()
  await content
  assert.deepEqual(state.creates.at(-1), { ...payload, source_base_run_id: 205 })
}

async function completeUpload(page, state, upload, output) {
  const progress = upload.getByRole('progressbar', { name: '材料传输进度' })
  await progress.waitFor()
  const recovery = await page.evaluate(() => Object.entries(sessionStorage).filter(([key]) => key.startsWith('handover.pendingUpload')))
  assert.deepEqual(recovery, [['handover.pendingUpload.v2.admin', 'sample']])
  await hasSlot(progress, 'progress')
  await visibleInModal(progress)
  await page.evaluate(size => window.reportBytes(size / 4), zip.length)
  await upload.getByText('25%', { exact: true }).waitFor()
  assert.equal(await progress.getAttribute('aria-valuenow'), '25')
  await upload.getByText('31 B / 124 B', { exact: true }).waitFor()
  assert.ok(await button(upload, '上传中…').isDisabled())
  assert.ok(await button(upload, '更换文件').isDisabled())
  await saveScreen(page, output, 'upload-progress')
  assert.deepEqual(state.contents, [{ type: 'application/zip', bytes: zip, data: null }])
  await page.evaluate(size => window.reportBytes(size), zip.length)
  await upload.getByText('上传完成，正在校验并创建审核任务…').waitFor()
  assert.equal(await progress.getAttribute('aria-valuenow'), '100')
  assert.ok(await button(upload, '上传中…').isDisabled())
  state.upload.open()

  const paths = upload.getByRole('list', { name: '旧版 Office 文件相对路径' })
  await paths.waitFor()
  await visibleInModal(paths)
  assert.deepEqual(await paths.getByRole('listitem').allTextContents(), state.paths)
  await slot(upload, 'badge').filter({ hasText: '待确认' }).waitFor()
  assert.ok(!await progress.isVisible())
  assert.equal(await upload.locator('input[type=file]').count(), 0)
  const proceed = button(upload, '继续预审')
  const confirmSwitch = button(page.getByRole('dialog', { name: '继续预审前核对替换范围' }), '确认切换并继续预审')
  await proceed.click()
  await confirmSwitch.click()
  const busy = button(upload, '正在确认…')
  await busy.waitFor()
  assert.ok(await busy.isDisabled() && await button(upload, '修改后重新上传').isDisabled())
  await busy.evaluate(el => el.click())
  state.confirm.open()
  await upload.getByRole('alert').filter({ hasText: '确认未成功，请重试' }).waitFor()
  assert.equal(state.confirms, 1)
  await visibleInModal(upload.getByRole('alert'))
  await saveScreen(page, output, 'upload-confirmation')
  const refresh = page.waitForResponse(r => new URL(r.url()).pathname === '/api/systems')
  await proceed.click()
  await confirmSwitch.click()
  await refresh
  await upload.waitFor({ state: 'hidden' })
  await page.getByText('材料域切换已生效').waitFor()
  await page.getByText(/审核结论未通过，但切换已保存/).waitFor()
  assert.equal(state.confirms, 2)
  assert.equal(state.contents.length, 1)
  assert.equal(state.staleContents.length, 1)
  assert.equal(state.creates.length, 4)
  assert.deepEqual(state.unexpected, [])
}

export default async function uploadFlow(page, _prefix, output) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const state = await setup(page)
  const upload = dialog(page, '投递新系统材料')
  await button(page, '投递纳管材料').click()
  await upload.waitFor()
  assert.equal(await dialog(page, '投递前确认材料').count(), 0)
  await validateNewUpload(page, state, upload, output)
  await switchDomain(page, state, upload, output)
  await completeUpload(page, state, upload, output)
}
