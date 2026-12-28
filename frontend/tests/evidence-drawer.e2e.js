// Repeatable browser check for the review evidence drawer (source evidence list + PDF preview).
//
// Run with a Playwright page (for example the Playwright MCP
// browser_run_code_unsafe tool, passing this file as `filename`) against
// http://127.0.0.1:4173/ (build with `npm --prefix frontend run build`, then
// `npm --prefix frontend run preview -- --port 4173`).
//
// The script stubs /api itself: no backend, database or document service is needed.
// For the public proxy fixture, pass '/material-review' as the second argument.
// Serve its assets only under that prefix so a root-relative Markdown Worker fails the test.
// It covers: 审核证据 / 全部材料 tabs, automatic first-native preview, material IDs routed to
// /materials/..., full relative paths, unreferenced / inherited / restricted labels, list 409s,
// historical evidence run labels, fast row switching with a slow success and slow failure,
// manual retry after 429 / 503, readable PDFs without a match, Blob JSON error decoding,
// closing mid-flight, focus restore, object URL release and a 390px viewport.
async (page, basePath = '', output, readingFixture) => {
  const snapshot = async name => {
    if (!output || basePath) return
    await page.waitForFunction(() => !document.getAnimations().some(a =>
      a.effect.target.matches('.overlay-enter') && a.playState === 'running'))
    await page.screenshot({ path: output + '/reader-' + name + '.png' })
  }
  const BASE = 'http://127.0.0.1:4173' + basePath
  const assert = (condition, message) => {
    if (!condition) throw new Error(message)
  }
  const text = async (locator) => (await locator.innerText()).replace(/\s+/g, ' ').trim()
  const bodyText = async () => (await page.locator('body').innerText()).replace(/\s+/g, ' ')

  if (typeof page.unrouteAll === 'function') await page.unrouteAll({ behavior: 'ignoreErrors' })
  // The offline runner intercepts all requests. Let Chrome's built-in PDF viewer
  // read its local scripts and styles without allowing any extra HTTP traffic.
  await page.route(/^chrome(?:-extension:\/\/mhjfbmdgcfjbbpaeojofohoefgiehjai|:\/\/resources)\//, route => route.continue())
  page.removeAllListeners('dialog')
  page.on('dialog', (dialog) => dialog.accept().catch(() => {}))

  // Track object URLs so leak assertions can see both creation and revocation.
  await page.addInitScript(() => {
    const created = []
    const revoked = []
    const create = URL.createObjectURL.bind(URL)
    const revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = (blob) => {
      const url = create(blob)
      created.push(url)
      return url
    }
    URL.revokeObjectURL = (url) => {
      revoked.push(url)
      revoke(url)
    }
    window.__evidenceUrls = { created, revoked }
  })

  // Hold the first layout reply until the test has observed its loading state.
  await page.addInitScript(() => {
    const nativeOnMessage = Object.getOwnPropertyDescriptor(Worker.prototype, 'onmessage')
    if (!nativeOnMessage?.get || !nativeOnMessage?.set) return
    window.Worker = class DelayedWorker extends Worker {
      get onmessage() {
        return nativeOnMessage.get.call(this)
      }
      set onmessage(handler) {
        nativeOnMessage.set.call(this, handler && ((event) => {
          if (window.__layoutGate) window.__layoutGate.then(() => handler(event))
          else handler(event)
        }))
      }
    }
  })

  const SYSTEM_ID = 11
  const ITEM_ONE = 501
  const ITEM_TWO = 502
  const ITEM_THREE = 503
  const ITEM_FOUR = 504
  // Primary keys and system-global round numbers are deliberately different, and the domain
  // round numbers differ too: the drawer must display run_no and never fall back to either id.
  const RUN_ONE = 101
  const RUN_TWO = 102
  const RUN_THREE = 103
  const RUN_FOUR = 104
  const HISTORIC_RUN = 77
  const ROUND_ONE = 3
  const ROUND_TWO = 4
  const ROUND_THREE = 5
  const ROUND_FOUR = 6
  const ROUND_HISTORIC = 2

  const system = {
    id: SYSTEM_ID,
    system_name: '临港生产系统',
    display_name: '临港生产系统',
    review_domain: 'B',
    review_domains: ['B', 'S', 'M', 'S-OS'],
    system_type: '应用系统',
    run_count: 4,
    latest_review_at: '2026-12-12T09:30:00',
    latest_status: 'failed',
    latest_score: 72.5,
    overall_status: 'failed',
    overall_score: 72.5,
    overall_coverage_rate: 88,
  }

  const itemOne = {
    id: ITEM_ONE,
    review_item_id: ITEM_ONE,
    run_id: RUN_ONE,
    run_no: ROUND_ONE,
    domain_run_no: 9,
    system_id: SYSTEM_ID,
    review_domain: 'B',
    item_name: '网络访问控制',
    reason: '边界访问控制策略缺少默认拒绝说明。',
    score: 72,
    passed: false,
    pass: false,
    review_status: 'failed',
    fields: { source_ip: { value: '10.20.30.40', source: 'A-网络配置.docx', evidence: '10.20.30.40' } },
  }
  const itemTwo = {
    id: ITEM_TWO,
    review_item_id: ITEM_TWO,
    run_id: RUN_TWO,
    run_no: ROUND_TWO,
    domain_run_no: 8,
    system_id: SYSTEM_ID,
    review_domain: 'S',
    item_name: '访问控制策略',
    reason: '策略命中顺序缺少说明。',
    score: 65,
    passed: false,
    pass: false,
    review_status: 'failed',
    fields: { policy: { value: 'deny all', source: 'B-访问控制.xlsx', evidence: 'deny all' } },
  }

  const itemThree = {
    id: ITEM_THREE,
    review_item_id: ITEM_THREE,
    run_id: RUN_THREE,
    run_no: ROUND_THREE,
    domain_run_no: 7,
    system_id: SYSTEM_ID,
    review_domain: 'M',
    item_name: '人工确认复核',
    reason: '人工确认轮次沿用基准轮次的原句证据。',
    score: 80,
    passed: true,
    pass: true,
    review_status: 'warning',
    fields: { conclusion: { value: '确认通过', source: 'H-确认单.pdf', evidence: '确认通过' } },
  }

  // A check item whose saved evidence has no native-previewable row: the drawer must fall back
  // to the materials list, preview its first native material and never auto-convert markdown.
  const itemFour = {
    id: ITEM_FOUR,
    review_item_id: ITEM_FOUR,
    run_id: RUN_FOUR,
    run_no: ROUND_FOUR,
    domain_run_no: 6,
    system_id: SYSTEM_ID,
    review_domain: 'S-OS',
    item_name: '材料清单边界',
    reason: '检查项目录内既有未引用附件，也有不支持原生预览的说明文件。',
    score: 55,
    passed: false,
    pass: false,
    review_status: 'failed',
    fields: { note: { value: '补充说明', source: '说明.txt', evidence: '边界材料已归档' } },
  }

  let markdownReads = 0
  let materialMarkdownReads = 0
  let readingScenario = 'ok'
  let releaseFirstRead
  const firstReadGate = new Promise(resolve => { releaseFirstRead = resolve })
  // Per-evidence Markdown delay, keyed by evidence id, so slow success / cancellation is stable.
  const readingDelays = {}
  let comparisonMode = 'changed'
  const columns = Array.from({ length: 28 }, (_, i) => '字段 ' + (i + 1))
  const longReading = [
    '## 网络访问控制',
    '对照测试环境的访问清单，核对访问源、目标、协议、端口、有效期与审批依据。',
    '| ' + columns.join(' | ') + ' |',
    '| ' + columns.map(() => '---').join(' | ') + ' |',
    '| ' + columns.map((_, i) => '值 ' + (i + 1)).join(' | ') + ' |',
    ...Array.from({ length: 110 }, (_, i) => i === 60 ? '## 核对说明' : '第 ' + i + ' 条策略。核对当前访问策略的来源、端口和执行顺序。'),
  ].join('\n')
  const evidenceOne = {
    can_compare: true,
    run_id: RUN_ONE,
    run_no: ROUND_ONE,
    item_id: ITEM_ONE,
    item_name: itemOne.item_name,
    evidences: [
      {
        id: 'ev-a',
        markdown_status: 'available',
        field_name: '源 IP 地址',
        value: '10.20.30.40',
        source_file_name: 'A-网络配置.docx',
        evidence: '10.20.30.40',
        evidence_run_id: HISTORIC_RUN,
        evidence_run_no: ROUND_HISTORIC,
        status: 'ready',
      },
      {
        id: 'ev-b',
        field_name: '监听端口',
        value: 'TCP 443',
        source_file_name: 'B-访问控制.xlsx',
        evidence: 'TCP 443',
        evidence_run_id: RUN_ONE,
        evidence_run_no: ROUND_ONE,
        status: 'ready',
      },
      {
        // Old row from an API version without evidence_run_no: the record id must be labelled
        // as a record id, never rendered as a round number.
        id: 'ev-c',
        field_name: '扫描件说明',
        value: '边界策略已评审',
        source_file_name: 'C-扫描.pdf',
        evidence: '边界策略已评审',
        evidence_run_id: HISTORIC_RUN,
        status: 'ready',
      },
      {
        id: 'ev-d',
        field_name: '运维账号',
        value: 'admin',
        source_file_name: 'D-账号.xlsx',
        evidence: 'admin',
        evidence_run_id: HISTORIC_RUN,
        evidence_run_no: ROUND_HISTORIC,
        status: 'privacy_redacted',
      },
      {
        id: 'ev-e',
        field_name: '接口地址',
        value: 'https://docs.internal',
        source_file_name: 'E-接口配置.docx',
        evidence: 'https://docs.internal',
        evidence_run_id: RUN_ONE,
        evidence_run_no: ROUND_ONE,
        status: 'ready',
      },
      {
        id: 'ev-f',
        field_name: '服务响应',
        value: 'invalid',
        source_file_name: 'F-服务.docx',
        evidence: 'invalid',
        evidence_run_id: RUN_ONE,
        evidence_run_no: ROUND_ONE,
        status: 'ready',
      },
      {
        // No traceable source origin at all: both the record id and the round number are empty.
        id: 'ev-i',
        field_name: '未归属来源',
        value: 'n/a',
        source_file_name: 'I-旧档案.txt',
        evidence: '历史片段',
        evidence_run_id: null,
        evidence_run_no: null,
        status: 'archive_missing',
      },
    ],
  }

  const evidenceThree = {
    run_id: RUN_THREE,
    run_no: ROUND_THREE,
    item_id: ITEM_THREE,
    item_name: itemThree.item_name,
    evidences: [
      {
        id: 'ev-h',
        field_name: '确认结论',
        value: '确认通过',
        source_file_name: 'H-确认单.pdf',
        evidence: '确认通过',
        evidence_run_id: RUN_ONE,
        evidence_run_no: ROUND_ONE,
        status: 'ready',
      },
    ],
  }

  const evidenceFour = {
    can_compare: true,
    run_id: RUN_FOUR,
    run_no: ROUND_FOUR,
    item_id: ITEM_FOUR,
    item_name: itemFour.item_name,
    evidences: [
      {
        id: 'ev-j',
        field_name: '补充说明',
        value: '边界材料已归档',
        source_file_name: '说明.txt',
        evidence: '边界材料已归档',
        evidence_run_id: RUN_FOUR,
        evidence_run_no: ROUND_FOUR,
        status: 'unsupported_format',
        markdown_status: 'available',
      },
      {
        id: 'ev-k',
        field_name: '缺失附件',
        value: 'n/a',
        source_file_name: '缺失件.pdf',
        evidence: '缺失件',
        evidence_run_id: HISTORIC_RUN,
        evidence_run_no: ROUND_HISTORIC,
        status: 'archive_missing',
      },
    ],
  }

  const m = (id, file_name, path, rest = {}) => ({
    id,
    file_name,
    path,
    source_file_name: file_name,
    evidence_run_id: RUN_ONE,
    evidence_run_no: ROUND_ONE,
    inherited: false,
    referenced: false,
    can_compare: false,
    parse_status: 'unknown',
    status: 'ready',
    markdown_status: 'available',
    ...rest,
  })

  // Same file name appears under two complete relative paths; the drawer must distinguish them.
  const materialsOne = {
    run_id: RUN_ONE,
    run_no: ROUND_ONE,
    item_id: ITEM_ONE,
    can_compare: true,
    materials: [
      m('mat_doc_ready', 'A-网络配置.docx', '二、网络/网络访问控制/配置/A-网络配置.docx', {
        referenced: true, parse_status: 'warning',
      }),
      m('mat_txt', '说明.txt', '二、网络/网络访问控制/说明.txt', {
        status: 'unsupported_format',
      }),
      m('mat_sensitive', '账号清单.xlsx', '二、网络/网络访问控制/账号清单.xlsx', {
        status: 'sensitive_source', markdown_status: 'sensitive_source', parse_status: 'restricted',
      }),
      m('mat_limit', '超长附件.pdf', '二、网络/网络访问控制/附件/超长附件.pdf', {
        status: 'document_limit_exceeded', markdown_status: 'disabled', parse_status: 'error',
        referenced: null,
      }),
      m('mat_missing', '缺失件.pdf', '二、网络/网络访问控制/缺失件.pdf', {
        status: 'source_missing', markdown_status: 'source_missing',
        evidence_run_id: null, evidence_run_no: null, referenced: null,
      }),
      m('mat_unsupported', '归档.7z', '二、网络/网络访问控制/归档.7z', {
        status: 'unsupported_format', markdown_status: 'unsupported_format', parse_status: 'unsupported',
      }),
      m('mat_inherited', '年度报告.pdf', '二、网络/网络访问控制/历史/年度报告.pdf', {
        evidence_run_id: HISTORIC_RUN, evidence_run_no: ROUND_HISTORIC, inherited: true, referenced: true,
      }),
      m('mat_prev', 'A-网络配置.docx', '二、网络/网络访问控制/历史/A-网络配置.docx', {
        evidence_run_id: HISTORIC_RUN, evidence_run_no: ROUND_HISTORIC,
        referenced: true, can_compare: true, parse_status: 'warning',
      }),
      m('mat_broken', '损坏文件.pdf', '二、网络/网络访问控制/损坏文件.pdf', {
        status: 'ready', markdown_status: 'unsupported_format', parse_status: 'error',
      }),
    ],
  }

  const materialsFour = {
    run_id: RUN_FOUR,
    run_no: ROUND_FOUR,
    item_id: ITEM_FOUR,
    can_compare: true,
    materials: [
      m('mat_four_docx', '网络边界.docx', '二、网络/材料清单边界/网络边界.docx', {
        evidence_run_id: RUN_FOUR, evidence_run_no: ROUND_FOUR, referenced: true,
      }),
      m('mat_four_txt', '边界说明.txt', '二、网络/材料清单边界/边界说明.txt', {
        evidence_run_id: RUN_FOUR, evidence_run_no: ROUND_FOUR, status: 'unsupported_format',
      }),
      m('mat_four_sensitive', '账号清单.xlsx', '二、网络/材料清单边界/账号清单.xlsx', {
        evidence_run_id: RUN_FOUR, evidence_run_no: ROUND_FOUR,
        status: 'sensitive_source', markdown_status: 'sensitive_source', parse_status: 'restricted',
      }),
    ],
  }

  const evidenceTwo = {
    run_id: RUN_TWO,
    run_no: ROUND_TWO,
    item_id: ITEM_TWO,
    item_name: itemTwo.item_name,
    evidences: [
      {
        id: 'ev-g',
        field_name: '默认策略',
        value: 'deny all',
        source_file_name: 'G-策略.xlsx',
        evidence: 'deny all',
        evidence_run_id: RUN_TWO,
        evidence_run_no: ROUND_TWO,
        status: 'ready',
      },
    ],
  }

  // Simulates an older backend: no top-level run_no and no per-row evidence_run_no.
  const legacyEvidence = (payload) => {
    const { run_no, ...rest } = payload
    return {
      ...rest,
      evidences: rest.evidences.map(({ evidence_run_no, ...row }) => row),
    }
  }
  let stripRounds = false
  // Optional per-request delay for the evidence list, keyed "runId:itemId".
  const evidenceDelays = {}
  // Materials are a separate list request. The auto fallback must not start before the evidence
  // list succeeds, and a slow materials response must never replace a user's manual choice.
  const materialDelays = {}
  const materialPlans = {}

  const materialsByItem = (runId, itemId) => {
    if (runId === RUN_ONE && itemId === ITEM_ONE) return materialsOne
    if (runId === RUN_FOUR && itemId === ITEM_FOUR) return materialsFour
    return null
  }

  const materialById = (runId, itemId, id) => materialsByItem(runId, itemId)?.materials.find((row) => row.id === id) || null

  // Per-evidence preview plan. Handlers read this object at request time, so a test step can
  // change the plan before clicking. `mode`: matches | no-match | ambiguous | down | config |
  // invalid | busy1 | busy2.
  const previews = {
    'ev-a': { delay: 70, mode: 'matches', matches: '2:100:200,3:10:20' },
    'ev-b': { delay: 60, mode: 'matches', matches: '1:11:22' },
    'ev-c': { delay: 40, mode: 'no-match' },
    'ev-e': { delay: 40, mode: 'config' },
    'ev-f': { delay: 40, mode: 'invalid' },
    'ev-g': { delay: 40, mode: 'matches', matches: '1:5:6' },
    'ev-h': { delay: 40, mode: 'matches', matches: '1:7:8' },
    'mat_doc_ready': { delay: 50, mode: 'matches', matches: '1:9:9' },
    'mat_inherited': { delay: 40, mode: 'matches', matches: '1:4:4' },
    'mat_prev': { delay: 40, mode: 'matches', matches: '2:8:8' },
    'mat_broken': { delay: 40, mode: 'damaged' },
    'mat_four_docx': { delay: 50, mode: 'matches', matches: '1:3:4' },
  }
  const attempts = {}
  // A complete three-page PDF with a cross-reference table. The native viewer owns
  // rendering. Assert page/zoom instructions separately from the iframe's dimensions.
  function samplePdf() {
    const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 5 0 R 7 0 R] /Count 3 >>']
    for (let i = 1; i <= 3; i++) {
      const stream = [
        '0.13 0.31 0.72 rg 55 730 500 3 re f',
        'BT /F1 24 Tf 55 750 Td (Network access review    /    Page ' + i + ') Tj ET',
        '0.12 0.17 0.23 rg BT /F1 16 Tf 55 665 Td (Source IP: 10.20.30.40) Tj ET',
        'BT /F1 14 Tf 55 630 Td (Protocol: TCP     Port: 443) Tj ET',
        '0.96 0.89 0.43 rg 130 515 325 25 re f',
        '0.12 0.17 0.23 rg BT /F1 14 Tf 135 523 Td (Rule ' + i + ': allow traffic from 10.20.30.40) Tj ET',
        'BT /F1 14 Tf 135 480 Td (Source: 10.20.30.40) Tj ET',
        'BT /F1 14 Tf 135 440 Td (Destination: 10.20.30.50) Tj ET',
        'BT /F1 14 Tf 135 400 Td (Action: Allow TCP 443) Tj ET',
      ].join('\n') + '\n'
      objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 9 0 R >> >> /Contents ' + (i * 2 + 2) + ' 0 R >>')
      objects.push('<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream')
    }
    objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
    let pdf = '%PDF-1.4\n'
    const offsets = ['0000000000 65535 f ']
    for (const [i, body] of objects.entries()) {
      offsets.push(String(pdf.length).padStart(10, '0') + ' 00000 n ')
      pdf += (i + 1) + ' 0 obj\n' + body + '\nendobj\n'
    }
    const start = pdf.length
    pdf += 'xref\n0 10\n' + offsets.join('\n') + '\ntrailer\n<< /Root 1 0 R /Size 10 >>\nstartxref\n' + start + '\n%%EOF\n'
    return Buffer.from(pdf, 'ascii')
  }
  const pdfBytes = samplePdf()
  const previewPaths = []
  const evidencePaths = []
  const materialsPaths = []
  const restrictedReads = []

  const json = (route, data, status = 200, headers = {}) => route.fulfill({
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
    body: JSON.stringify(data),
  })
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

  await page.route(`${BASE}/api/**`, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname.slice(basePath.length)
    if (/\/(?:mat_sensitive|mat_limit|mat_four_sensitive|ev-d)\//.test(path)) restrictedReads.push(path)

    if (path === '/api/auth/session') return json(route, { state: 'authenticated', username: 'admin' })
    if (path === '/api/systems') return json(route, { items: [system] })
    if (path === '/api/review-tasks') return json(route, { items: [] })
    if (path === `/api/systems/${SYSTEM_ID}/review-summary`) {
      return json(route, {
        average_score: 72.5,
        passed: 5,
        total: 8,
        coverage_rate: 88,
        domains: [{
          id: RUN_ONE,
          run_no: ROUND_ONE,
          domain_run_no: 9,
          status: 'failed',
          review_domain: 'B',
          average_score: 72.5,
          reviewed_at: '2026-12-01T10:00:00',
        }, ...[itemTwo, itemThree, itemFour].map(item => ({
          id: item.run_id, run_no: item.run_no, domain_run_no: item.domain_run_no,
          review_domain: item.review_domain, status: item.passed ? 'passed' : 'failed',
        }))],
      })
    }
    if (path === `/api/systems/${SYSTEM_ID}/review-items`) {
      return json(route, { items: [itemOne, itemTwo, itemThree, itemFour], total: 4, run_ids: [RUN_ONE, RUN_TWO, RUN_THREE, RUN_FOUR] })
    }
    const run = { id: RUN_ONE, run_no: ROUND_ONE, review_domain: 'B', status: 'failed' }
    if (path === `/api/systems/${SYSTEM_ID}/runs`) return json(route, { runs: [run] })
    if (path === `/api/review-runs/${RUN_ONE}`) {
      const legacy = { item_name: '无来源记录', reason: '仅供查看' }
      return json(route, { run, report: { check_results: [itemOne, legacy] } })
    }

    const evidenceMatch = path.match(new RegExp(`^/api/review-runs/(\\d+)/items/(\\d+)/evidence$`))
    if (evidenceMatch) {
      evidencePaths.push(path)
      const runId = Number(evidenceMatch[1])
      const itemId = Number(evidenceMatch[2])
      const delay = evidenceDelays[`${runId}:${itemId}`] || 0
      if (delay) await sleep(delay)
      let payload = null
      if (runId === RUN_ONE && itemId === ITEM_ONE) payload = evidenceOne
      else if (runId === RUN_TWO && itemId === ITEM_TWO) payload = evidenceTwo
      else if (runId === RUN_THREE && itemId === ITEM_THREE) payload = evidenceThree
      else if (runId === RUN_FOUR && itemId === ITEM_FOUR) payload = evidenceFour
      try {
        if (!payload) return await json(route, { detail: { code: 'item_missing', message: '检查项不存在。' } }, 404)
        return await json(route, stripRounds ? legacyEvidence(payload) : payload)
      } catch (_error) {
        // The drawer aborted this list request (close, item switch): nothing left to answer.
        return undefined
      }
    }

    const materialsMatch = path.match(new RegExp(`^/api/review-runs/(\\d+)/items/(\\d+)/materials$`))
    if (materialsMatch) {
      materialsPaths.push(path)
      const runId = Number(materialsMatch[1])
      const itemId = Number(materialsMatch[2])
      const delay = materialDelays[`${runId}:${itemId}`] || 0
      if (delay) await sleep(delay)
      const plan = materialPlans[`${runId}:${itemId}`] || 'ok'
      try {
        if (plan === 'archive-missing') {
          return await json(route, { detail: { code: 'archive_missing', message: '该轮次的原始材料压缩包已不存在。' } }, 409)
        }
        if (plan === 'ambiguous') {
          return await json(route, { detail: { code: 'source_ambiguous', message: '检查项目录归一化后冲突，无法确定材料归属。' } }, 409)
        }
        let payload = materialsByItem(runId, itemId)
        if (!payload) return await json(route, { detail: { code: 'item_missing', message: '检查项不存在。' } }, 404)
        if (plan === 'empty') payload = { ...payload, materials: [] }
        if (plan === 'wrong-item') payload = { ...payload, item_id: ITEM_TWO }
        if (plan === 'no-native') {
          payload = { ...payload, materials: payload.materials.filter((row) => row.status !== 'ready') }
        }
        return await json(route, payload)
      } catch (_error) {
        // The drawer aborted this list request (tab switch, close, item switch).
        return undefined
      }
    }

    if (path.endsWith('/materials/mat_prev/comparison')) {
      const side = markdown => ({ file_name: 'A-网络配置.docx', markdown, warnings: [] })
      return json(route, {
        run_id: RUN_ONE, item_id: ITEM_ONE, evidence_id: 'mat_prev', evidence_run_id: HISTORIC_RUN,
        previous_run_no: ROUND_HISTORIC, base_run_no: ROUND_HISTORIC, current_run_no: ROUND_ONE, status: 'changed',
        before: side('旧配置'), after: side('新配置'), lines: [[1, null, '旧配置'], [null, 1, '新配置']],
      })
    }

    const materialMarkdownMatch = path.match(new RegExp(`^/api/review-runs/(\\d+)/items/(\\d+)/materials/([^/]+)/markdown$`))
    if (materialMarkdownMatch) {
      materialMarkdownReads++
      const runId = Number(materialMarkdownMatch[1])
      const itemId = Number(materialMarkdownMatch[2])
      const materialId = decodeURIComponent(materialMarkdownMatch[3])
      const row = materialById(runId, itemId, materialId)
      if (!row) return json(route, { detail: { code: 'material_missing', message: '材料不存在。' } }, 404)
      return json(route, {
        run_id: runId, item_id: itemId, evidence_id: materialId,
        evidence_run_id: row.evidence_run_id, evidence_run_no: row.evidence_run_no,
        file_name: row.file_name, format: 'txt',
        markdown: `## ${row.file_name}\n\n材料正文：${row.path}\n\n- 未引用附件也可阅读\n- 按完整相对路径区分`, warnings: [],
      })
    }

    if (path.endsWith('/evidence/ev-a/comparison')) {
      const side = markdown => ({ file_name: 'A-网络配置.docx', markdown, warnings: [] })
      if (comparisonMode === 'error') return json(route, { detail: { code: 'source_ambiguous', message: '无法配对。' } }, 409)
      if (comparisonMode === 'slow') await page.waitForTimeout(600)
      return json(route, {
        run_id: RUN_ONE, item_id: ITEM_ONE, evidence_id: 'ev-a', evidence_run_id: comparisonMode === 'mismatch' ? RUN_ONE : HISTORIC_RUN,
        previous_run_no: 2, base_run_no: 2, current_run_no: 3, status: 'changed',
        before: side('变更前'), after: side('变更后'),
        lines: comparisonMode === 'long' ? Array.from({ length: 130 }, (_, i) => [null, i + 1, '核对新增策略 ' + (i + 1)])
          : [[1, null, '变更前'], [null, 1, '变更后']],
      })
    }
    if (path.endsWith('/evidence/ev-b/markdown')) {
      if (readingScenario === 'revoked') return route.fulfill({ status: 404, json: { detail: '不可访问' } })
      return route.fulfill(readingFixture(true, new URL(route.request().url()).searchParams.has('range')))
    }
    if (path.endsWith('/evidence/ev-a/markdown')) {
      markdownReads++
      if (readingScenario === 'package') return route.fulfill(readingFixture())
      const plan = readingScenario
      if (plan === 'first') await firstReadGate
      const delay = readingDelays['ev-a'] || 0
      if (delay) await sleep(delay)
      try {
        if (plan === 'busy') {
          return await json(route, { detail: { code: 'HEAVY_REQUEST_BUSY', message: '服务繁忙' } }, 429, { 'Retry-After': '1' })
        }
        if (plan === 'down') {
          return await json(route, { detail: { code: 'service_unavailable', message: '正文服务暂时不可用。' } }, 503)
        }
        return await json(route, {
          run_id: RUN_ONE, item_id: ITEM_ONE, evidence_id: 'ev-a',
          evidence_run_id: plan === 'mismatch' ? RUN_ONE : HISTORIC_RUN,
          evidence_run_no: ROUND_HISTORIC, file_name: 'A-网络配置.docx', format: 'docx',
          markdown: plan === 'long' ? longReading : '## 概况\n\n| 位置 | 说明 |\n| --- | --- |\n| 甲 | 交接记录 |\n\n## 步骤\n\n- 交接记录\n\n<img src="https://example.invalid/x">', warnings: [],
        })
      } catch (_error) {
        // Switching rows/tabs or closing aborts this read; nothing left to answer.
        return undefined
      }
    }

    if (path.endsWith('/evidence/ev-j/markdown')) {
      markdownReads++
      try {
        return await json(route, {
          run_id: RUN_FOUR, item_id: ITEM_FOUR, evidence_id: 'ev-j',
          evidence_run_id: RUN_FOUR, evidence_run_no: ROUND_FOUR, file_name: '说明.txt', format: 'txt',
          markdown: '## 边界说明\n\n边界材料已归档。\n\n- 不支持的格式只能走 md 格式展示', warnings: [],
        })
      } catch (_error) {
        return undefined
      }
    }

    const previewMatch = path.match(new RegExp(`^/api/review-runs/(\\d+)/items/(\\d+)/(evidence|materials)/([^/]+)/preview\\.pdf$`))
    if (previewMatch) {
      const kind = previewMatch[3]
      const evidenceId = decodeURIComponent(previewMatch[4])
      previewPaths.push({ path, kind, runId: Number(previewMatch[1]), itemId: Number(previewMatch[2]), evidenceId })
      const plan = previews[evidenceId] || { delay: 40, mode: 'matches', matches: '' }
      attempts[evidenceId] = (attempts[evidenceId] || 0) + 1
      const attempt = attempts[evidenceId]
      await sleep(plan.delay || 0)
      try {
        if (plan.mode === 'matches') {
          return await route.fulfill({
            status: 200,
            headers: {
              'content-type': 'application/pdf',
              'x-evidence-preview-status': 'ready',
              'x-evidence-matches': plan.matches || '',
              'cache-control': 'no-store',
            },
            body: pdfBytes,
          })
        }
        if (plan.mode === 'no-match' || plan.mode === 'scanned') {
          return await route.fulfill({
            status: 200,
            headers: {
              'content-type': 'application/pdf',
              'x-evidence-preview-status': plan.mode === 'scanned' ? 'scanned_pdf_unsupported' : 'evidence_not_found',
              'x-evidence-matches': '',
              'cache-control': 'no-store',
            },
            body: pdfBytes,
          })
        }
        if (plan.mode === 'ambiguous') {
          return await json(route, { detail: { code: 'source_ambiguous', message: '同名来源不唯一，无法确定原件。' } }, 409)
        }
        if (plan.mode === 'down') {
          return await json(route, { detail: { code: 'service_unavailable', message: '文档服务暂时不可用。' } }, 503)
        }
        if (plan.mode === 'damaged') {
          return await json(route, { detail: { code: 'conversion_failed', message: '来源文件无法打开。' } }, 409)
        }
        if (plan.mode === 'non-pdf') {
          return await route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Preview temporarily unavailable</p>' })
        }
        if (plan.mode === 'config') {
          return await json(route, { detail: { code: 'service_configuration_error', message: '文档服务配置无效。' } }, 503)
        }
        if (plan.mode === 'invalid') {
          return await json(route, {
            detail: { code: 'service_response_invalid', message: '文档服务响应无效。', request_id: 'a'.repeat(32) },
          }, 502, { 'x-request-id': 'b'.repeat(32) })
        }
        if (plan.mode === 'busy1' && attempt <= 1) {
          return await json(route, { detail: { code: 'HEAVY_REQUEST_BUSY', message: '平台请求过于频繁。' } }, 429, { 'retry-after': '1' })
        }
        if (plan.mode === 'busy2' && attempt <= 2) {
          return await json(route, { detail: { code: 'HEAVY_REQUEST_BUSY', message: '平台请求过于频繁。' } }, 429, { 'retry-after': '1' })
        }
        // busy1 / busy2 recover after their 429 budget; everything else falls back to a match.
        return await route.fulfill({
          status: 200,
          headers: {
            'content-type': 'application/pdf',
            'x-evidence-preview-status': 'ready',
            'x-evidence-matches': plan.matches || '',
            'cache-control': 'no-store',
          },
          body: pdfBytes,
        })
      } catch (_error) {
        // The page aborted the request (row/item switch, close): nothing left to answer.
        return undefined
      }
    }

    return json(route, { detail: { code: 'not_found', message: `unmocked ${request.method()} ${path}` } }, 404)
  })

  const urls = () => page.evaluate(() => window.__evidenceUrls)
  const previewFrame = () => page.locator('iframe[title="带证据高亮的源文件预览"]')
  const frameSrc = () => previewFrame().getAttribute('src')
  const previewTitle = () => drawer().locator('[data-reader-title]')
  const locate = (fieldName) => page.getByRole('button', { name: `预览原文件：${fieldName}` })
  const readMarkdown = (fieldName) => page.getByRole('button', { name: `渲染 Markdown：${fieldName}` })
  const drawer = () => page.locator('section[aria-modal="true"][aria-label$="源文件"]')
  const drawerText = async () => text(drawer())
  const menuButton = () => drawer().getByRole('button', { name: '材料列表', exact: true })
  const sidebar = () => drawer().locator('#reader-materials')
  const toolbarMode = name => drawer().locator('header').getByRole('button', { name, exact: true })
  async function expectSidebarOpen() {
    await drawer().waitFor()
    assert(await menuButton().getAttribute('aria-expanded') === 'true', 'the material list should be expanded')
    await sidebar().waitFor()
  }
  async function openSidebar() {
    assert(await menuButton().getAttribute('aria-expanded') === 'false', 'the list should remain hidden until reopened')
    await menuButton().click()
    await expectSidebarOpen()
  }

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${BASE}/?e2e=${Date.now()}`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '快览' }).first().waitFor()
  await page.getByRole('button', { name: '快览' }).first().click()
  const quickDrawer = page.locator('div[role="dialog"][aria-label$="快速预览"]')
  await quickDrawer.waitFor()
  await quickDrawer.getByRole('button', { name: '源文件', exact: true }).first().waitFor()
  await quickDrawer.getByRole('button', { name: '源文件', exact: true }).first().click()
  await expectSidebarOpen()
  await drawer().waitFor()

  // 1. History source: evidence run differs from the check item's own run, but the request still
  //    uses the item's own run id, and the excerpt/report context stays visible. Displayed rounds
  //    are the system-global run_no values, which differ from both primary keys and domain rounds.
  await locate('源 IP 地址').waitFor()
  const readingHint = sidebar().getByText('点「渲染 Markdown」可查找正文、浏览图片或切换工作表。')
  await readingHint.waitFor()
  const modeNames = ['预览原文件', '渲染 Markdown', '对比两轮']
  for (const name of modeNames) {
    const control = sidebar().getByRole('button', { name: name + '：源 IP 地址', exact: true })
    assert(await control.innerText() === name, '材料栏按钮应直接说明阅读方式')
    assert(await toolbarMode(name).innerText() === name, '顶部与材料栏的操作名称必须一致')
  }
  assert((await toolbarMode('渲染 Markdown').getAttribute('title')).includes('方便阅读和搜索'), '说明渲染正文的用途')
  assert(evidencePaths.includes(`/api/review-runs/${RUN_ONE}/items/${ITEM_ONE}/evidence`), 'evidence list must use the item run id')
  await toolbarMode('审核说明').click()
  const firstText = await drawerText()
  await toolbarMode('审核说明').click()
  assert(firstText.includes('检查项所属轮次 第 3 轮'), `item round must use the global run_no, got "${firstText}"`)
  assert(!firstText.includes('检查项所属轮次 #101'), 'item round must not fall back to the primary key')
  assert(firstText.includes('证据来源轮次 第 2 轮'), 'historical evidence source round must use the global run_no')
  assert(firstText.includes('历史轮次'), 'historical evidence must be labelled as a historical run')
  assert(!firstText.includes('证据来源轮次 #'), 'evidence source round must not fall back to the primary key')
  assert(!firstText.includes('第 77 轮') && !firstText.includes('第 101 轮'), 'primary keys must never be rendered as round numbers')
  assert(!firstText.includes('第 9 轮'), 'domain_run_no must never be rendered as the system round')
  assert(firstText.includes('来源记录 ID #77'), 'old row without evidence_run_no must label its primary key as a record id')
  // ev-c (old API row) and ev-i (no traceable source at all) both show an explicit missing round.
  const notRecordedCount = (firstText.match(/证据来源轮次 未记录/g) || []).length
  assert(notRecordedCount === 2, `missing source rounds must be shown as 未记录, got ${notRecordedCount} labels`)
  assert(firstText.includes('I-旧档案.txt'), 'empty-source evidence must still list its saved source name')
  assert(!firstText.includes('证据来源轮次 null'), 'missing source round must not render null')
  assert(firstText.includes('原文摘录'), 'evidence excerpt must stay visible')
  assert(firstText.includes('复制原文'), 'excerpt copy action must stay available')
  assert(firstText.includes('边界访问控制策略缺少默认拒绝说明。'), 'check item reason must stay visible')

  assert(markdownReads === 0, 'should not prefetch markdown')
  // First use also fetches the reader's lazy chunk. Delay it, the request and the worker reply so
  // the boot fallback, request wait and layout wait are all observable and repeatable.
  let readerChunkReads = 0
  let releaseReader
  const readerGate = new Promise(resolve => { releaseReader = resolve })
  const readerChunkRoute = /\/assets\/EvidenceMarkdown-[^/]+\.js(?:\?.*)?$/
  await page.route(readerChunkRoute, async (route) => {
    readerChunkReads += 1
    await readerGate
    return route.fallback()
  })
  await page.evaluate(() => {
    window.__layoutGate = new Promise(resolve => { window.__releaseLayout = resolve })
  })
  readingScenario = 'first'
  await readMarkdown('源 IP 地址').click()
  const reader = drawer().locator('section[aria-label="材料正文"]')
  await page.getByText('正在打开正文阅读器…').waitFor()
  assert((await reader.getByRole('status').count()) === 0, 'the boot fallback must show before the reader mounts')
  const readingStatus = reader.getByRole('status')
  releaseReader()
  await readingStatus.getByText('正在读取正文…').waitFor()
  assert(readerChunkReads === 1, 'the Markdown reader chunk must load only when needed')
  await page.getByText('正在打开正文阅读器…').waitFor({ state: 'detached' })
  const readingSpinner = readingStatus.locator('svg')
  assert((await readingSpinner.getAttribute('aria-hidden')) === 'true', 'the loading spinner must stay decorative')
  assert(((await readingSpinner.getAttribute('class')) || '').includes('motion-safe:animate-spin'), 'the loading spinner must respect reduced motion')
  releaseFirstRead()
  await readingStatus.getByText('正在渲染 Markdown…').waitFor()
  await page.evaluate(() => {
    window.__releaseLayout()
    delete window.__layoutGate
    delete window.__releaseLayout
  })
  await reader.locator('table').waitFor({ timeout: 6000 })
  await reader.getByText(/重新排版的正文/).waitFor()
  assert(await toolbarMode('渲染 Markdown').getAttribute('aria-pressed') === 'true', '阅读模式与当前内容一致')
  assert((await reader.getByRole('status').count()) === 0, 'a successful read must remove the loading status')
  await page.unroute(readerChunkRoute)
  readingScenario = 'ok'
  assert(await reader.locator('img, a, script').count() === 0, 'no live HTML')
  await reader.getByRole('button', { name: '目录', exact: true }).click()
  await reader.getByRole('button', { name: '步骤' }).click()
  await reader.getByPlaceholder('在正文中查找').fill('交接记录')
  await reader.locator('table mark').waitFor()
  await reader.getByRole('button', { name: '下一个搜索结果' }).click()
  await reader.locator('p mark').waitFor()
  const downloadReady = page.waitForEvent('download')
  await reader.getByRole('button', { name: '下载 Markdown' }).click()
  const download = await downloadReady
  assert(download.suggestedFilename() === 'A-网络配置.md', 'markdown filename')
  assert(markdownReads === 1, 'one request including search and download')

  const afterDownload = await urls()
  assert(afterDownload.created.every((url) => afterDownload.revoked.includes(url)), 'release markdown download URL and the automatic preview URL')

  const compare = drawer().getByRole('button', { name: '对比两轮：源 IP 地址' })
  await compare.click()
  const comparison = drawer().locator('section[aria-label="复审材料对比"]')
  await comparison.getByText('内容变化待核').waitFor()
  assert((await text(comparison)).includes('变更前') && (await text(comparison)).includes('变更后'), 'both sides of comparison')
  for (const [side, no] of [['基准', 2], ['本轮', 3]]) {
    const ready = page.waitForEvent('download')
    await comparison.getByRole('button', { name: '下载' + side + ' Markdown' }).click()
    assert((await ready).suggestedFilename().startsWith('第' + no + '轮-'), 'download identifies source')
  }
  const comparisonDownloads = await urls()
  assert(comparisonDownloads.created.every(url => comparisonDownloads.revoked.includes(url)), "release comparison URLs")
  assert(comparisonDownloads.created.length === afterDownload.created.length + 2, 'paired comparison downloads')
  comparisonMode = 'error'
  await readMarkdown('源 IP 地址').click()
  await reader.locator('table').waitFor()
  await compare.click()
  await comparison.getByText(/无法配对/).waitFor()
  assert(!(await text(comparison)).includes('变更前'), 'error clears old content')
  comparisonMode = 'slow'
  await readMarkdown('源 IP 地址').click()
  await reader.locator('table').waitFor()
  await compare.click()
  await comparison.getByText(/正在核对/).waitFor()

  // 2. Fast row switching: a slow success for row A must not replace the current row B preview.
  previews['ev-a'].delay = 800
  previews['ev-b'].delay = 60
  await locate('源 IP 地址').click()
  await locate('监听端口').click()
  await previewFrame().waitFor()
  let title = await text(previewTitle())
  assert(title.includes('B-访问控制.xlsx'), `slow success must not impersonate the current row, got "${title}"`)
  assert(title.includes('来源轮次 第 3 轮'), 'preview title must show the current evidence global run_no')
  assert(!title.includes('#101'), 'preview title must not show the primary key as a round')
  let src = await frameSrc()
  assert(src.includes('#page=1&zoom=125,11,22'), `current match highlight expected, got ${src}`)
  await page.waitForTimeout(1000)
  src = await frameSrc()
  title = await text(previewTitle())
  assert(title.includes('B-访问控制.xlsx'), 'stale slow success must not update the preview title later')
  assert(src.includes('#page=1&zoom=125,11,22'), 'stale slow success must not replace match points')
  let state = await urls()
  const staleUrls = state.created.slice(comparisonDownloads.created.length).filter((url) => state.revoked.includes(url))
  assert(state.created.length === comparisonDownloads.created.length + 1, `aborted requests must not create object URLs, created ${state.created.length}`)
  assert(staleUrls.length === 0, 'the displayed object URL must still be alive')

  // 3. Switching after a successful preview frees the old PDF immediately.
  const bUrl = src.split('#')[0]
  previews['ev-a'].delay = 500
  await locate('源 IP 地址').click()
  await page.getByText('正在生成原文件预览…').waitFor()
  state = await urls()
  assert(state.revoked.includes(bUrl), 'the previous PDF object URL must be revoked when switching rows')
  await previewFrame().waitFor()
  title = await text(previewTitle())
  src = await frameSrc()
  assert(title.includes('A-网络配置.docx') && title.includes('来源轮次 第 2 轮'), `historical preview title expected, got "${title}"`)
  assert(!title.includes('#77'), 'historical preview title must not show the primary key as a round')
  assert(src.includes('#page=2&zoom=125,100,200'), 'first match of the slow success should be highlighted')
  assert((await bodyText()).includes('第 2 页 · 1/2'), 'match counter must use the parsed page/coordinate header')
  await page.getByRole('button', { name: '下一处证据' }).click()
  src = await frameSrc()
  assert(src.includes('#page=3&zoom=125,10,20'), 'next match navigation must move to the second match point')

  // 4. A slow failure from an abandoned row must never surface on the current evidence.
  previews['ev-a'] = { delay: 700, mode: 'ambiguous' }
  previews['ev-b'].delay = 50
  await locate('源 IP 地址').click()
  await locate('监听端口').click()
  await page.waitForTimeout(950)
  assert(!(await bodyText()).includes('无法预览该证据'), 'stale slow failure must not show an error for the current row')
  assert(!(await bodyText()).includes('source_ambiguous'), 'stale failure code must not leak into the drawer')
  assert((await text(previewTitle())).includes('B-访问控制.xlsx'), 'current preview must survive a stale failure')

  // 5. Current row failure: Blob JSON detail is decoded, reason + stable code are shown, and only
  //    non-retryable failures hide the manual retry.
  previews['ev-a'] = { delay: 120, mode: 'ambiguous' }
  await locate('源 IP 地址').click()
  await page.getByText('无法预览该证据').waitFor()
  const failureText = await bodyText()
  assert(failureText.includes('同名来源不唯一，无法确定原件。'), `Blob error detail must be decoded, got "${failureText}"`)
  assert(failureText.includes('错误码 source_ambiguous'), 'stable error code must be shown')
  assert(failureText.includes('同名文件'), 'ambiguous source must explain its own reason')
  assert((await page.getByRole('button', { name: '重试当前证据' }).count()) === 0, 'ambiguous evidence must not offer a retry')
  assert((await previewFrame().count()) === 0, 'a failed preview must not keep the previous PDF')

  // 6. 503 service_unavailable: manual retry for the current evidence, then success.
  previews['ev-b'] = { delay: 80, mode: 'down' }
  await locate('监听端口').click()
  await page.getByText('无法预览该证据').waitFor()
  assert((await bodyText()).includes('文档服务暂时不可用'), 'unavailable service reason must be shown')
  const retryButton = page.getByRole('button', { name: '重试当前证据' })
  assert(await retryButton.count() === 1, 'service_unavailable must offer a manual retry')
  previews['ev-b'] = { delay: 50, mode: 'matches', matches: '1:11:22' }
  attempts['ev-b'] = 0
  await retryButton.click()
  await previewFrame().waitFor()
  assert(!(await bodyText()).includes('无法预览该证据'), 'successful retry must clear the failure panel')
  assert(!(await bodyText()).includes('重试当前证据'), 'retry action must disappear after success')
  assert((await frameSrc()).includes('#page=1&zoom=125,11,22'), 'retry must load the current evidence preview')

  // 7. 429 keeps the platform auto-retry (once, honouring Retry-After) and then offers the
  //    manual retry for the current evidence.
  // A click on an already visible PDF now just reveals it. Leave that row before simulating a new request.
  await locate('扫描件说明').click()
  await previewFrame().waitFor()
  previews['ev-b'] = { delay: 30, mode: 'busy1' }
  attempts['ev-b'] = 0
  await locate('监听端口').click()
  await previewFrame().waitFor({ timeout: 8000 })
  assert(attempts['ev-b'] === 2, `HEAVY_REQUEST_BUSY must auto-retry once, got ${attempts['ev-b']} attempts`)

  await locate('扫描件说明').click()
  await previewFrame().waitFor()
  previews['ev-b'] = { delay: 30, mode: 'busy2' }
  attempts['ev-b'] = 0
  await locate('监听端口').click()
  await page.getByText('无法预览该证据').waitFor({ timeout: 8000 })
  const busyText = await bodyText()
  assert(busyText.includes('平台请求过于频繁。'), '429 server message must be shown')
  assert(busyText.includes('请等待 1 秒后重试'), '429 must keep the Retry-After hint')
  assert(await page.getByRole('button', { name: '重试当前证据' }).count() === 1, '429 must offer a manual retry')
  previews['ev-b'] = { delay: 40, mode: 'matches', matches: '1:11:22' }
  attempts['ev-b'] = 0
  await page.getByRole('button', { name: '重试当前证据' }).click()
  await previewFrame().waitFor()
  assert(!(await bodyText()).includes('无法预览该证据'), 'manual retry after 429 must recover')

  // 8. Readable PDF without a match: the PDF stays available, the hint replaces the error, and
  //    there is no match navigation or retry.
  previews['ev-c'] = { delay: 40, mode: 'no-match' }
  await locate('扫描件说明').click()
  await previewFrame().waitFor()
  const noMatchText = await bodyText()
  assert(noMatchText.includes('保存的证据原句未在文件中精确命中'), 'no-match PDF must explain why there is no highlight')
  assert((await previewFrame().count()) === 1, 'no-match PDF must still be readable')
  assert((await page.getByRole('button', { name: '下一处证据' }).count()) === 0, 'no-match PDF must not show match navigation')
  assert((await page.getByRole('button', { name: '重试当前证据' }).count()) === 0, 'no-match PDF is not an error and must not offer a retry')

  // 9. Configuration / invalid response errors: tell the user to contact the administrator and
  //    do not offer retry; expose the safe request id when the service returns one.
  previews['ev-e'] = { delay: 40, mode: 'config' }
  await locate('接口地址').click()
  await page.getByText('无法预览该证据').waitFor()
  let errorText = await bodyText()
  assert(errorText.includes('联系管理员检查配置'), 'configuration errors must point to the administrator')
  assert((await page.getByRole('button', { name: '重试当前证据' }).count()) === 0, 'configuration errors must not offer retry')

  previews['ev-f'] = { delay: 40, mode: 'invalid' }
  await locate('服务响应').click()
  await page.getByText('无法预览该证据').waitFor()
  errorText = await bodyText()
  assert(errorText.includes('联系管理员核对服务版本'), 'invalid responses must point to the administrator')
  assert(errorText.includes('请求标识 ' + 'b'.repeat(32)), 'platform request id must remain available')
  assert(errorText.includes('文档服务请求标识 ' + 'a'.repeat(32)), 'document service request id must remain available')
  assert((await page.getByRole('button', { name: '重试当前证据' }).count()) === 0, 'invalid responses must not offer retry')

  for (const [mode, reason] of [['damaged', '来源文件无法打开'], ['non-pdf', '未返回有效的 PDF']]) {
    previews['ev-f'] = { mode }
    await locate('服务响应').click()
    await page.getByText(reason, { exact: false }).waitFor()
    assert(await previewFrame().count() === 0, 'invalid content must not open in the preview frame')
    assert(await retryButton.count() === 0, 'file and protocol errors must not prompt an immediate retry')
  }

  // 10. Non-ready rows keep their own reason and do not start a preview.
  assert((await bodyText()).includes('未开放原文'), 'privacy_redacted row must show its own reason')
  assert((await page.getByRole('button', { name: '预览原文件：运维账号' }).count()) === 0, 'non-ready rows must not offer a preview button')

  // 11. Close during a slow preview: the request is cancelled, nothing is applied, focus returns
  //     to the trigger, and an already displayed object URL is revoked on close.
  previews['ev-a'] = { delay: 700, mode: 'matches', matches: '2:100:200' }
  await locate('源 IP 地址').click()
  await page.waitForTimeout(120)
  const beforeClose = await urls()
  await page.keyboard.press('Escape')
  await drawer().waitFor({ state: 'detached' })
  await page.waitForTimeout(900)
  state = await urls()
  assert(state.created.length === beforeClose.created.length, 'a cancelled preview must not create an object URL after close')
  assert(!(await bodyText()).includes('无法预览该证据'), 'cancelled previews must not render errors')
  const focusedName = await page.evaluate(() => document.activeElement?.innerText?.replace(/\s+/g, ' ').trim() || '')
  assert(focusedName === '源文件', `closing must restore focus to the trigger, got "${focusedName}"`)

  // 12. Reopen, get a preview, close: the displayed object URL is released.
  await quickDrawer.getByRole('button', { name: '源文件', exact: true }).first().click()
  await expectSidebarOpen()
  await locate('源 IP 地址').waitFor()
  previews['ev-a'] = { delay: 50, mode: 'matches', matches: '2:100:200' }
  await locate('源 IP 地址').click()
  await previewFrame().waitFor()
  const liveUrl = (await frameSrc()).split('#')[0]
  await page.keyboard.press('Escape')
  await drawer().waitFor({ state: 'detached' })
  state = await urls()
  assert(state.revoked.includes(liveUrl), 'closing must revoke the displayed PDF object URL')

  // 13. Switching check item/run: the drawer requests evidence with the new item's own run id and
  //     never reuses the previous item's preview state.
  await quickDrawer.waitFor()
  await quickDrawer.getByRole('button', { name: '源文件', exact: true }).nth(1).click()
  await expectSidebarOpen()
  await drawer().waitFor()
  await locate('默认策略').waitFor()
  await page.waitForTimeout(100)
  assert(evidencePaths.includes(`/api/review-runs/${RUN_TWO}/items/${ITEM_TWO}/evidence`), 'switching items must query the new item run')
  assert((await drawerText()).includes('检查项所属轮次 第 4 轮'), 'the drawer must show the current item global run_no')
  assert(!(await drawerText()).includes('第 8 轮'), 'domain_run_no must not replace the global run_no')
  assert(!(await drawerText()).includes('第 3 轮'), 'the previous item round must not survive the switch')
  assert(!(await bodyText()).includes('A-网络配置.docx'), 'the previous item evidence must not survive the switch')
  previews['ev-g'] = { delay: 40, mode: 'matches', matches: '1:5:6' }
  await locate('默认策略').click()
  await previewFrame().waitFor()
  assert((await text(previewTitle())).includes('来源轮次 第 4 轮'), 'the new item preview must carry its own global run_no')
  assert((await bodyText()).includes('本轮'), 'same-run evidence must be labelled as the current round')

  // 14. Mobile readability: at 390px the evidence rows, source-run label and retry flow stay
  //     usable and the page does not overflow horizontally.
  const smallPreview = page.getByRole('button', { name: '重试当前证据' })
  await menuButton().click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(150)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert(overflow <= 1, `mobile drawer must not overflow horizontally (${overflow}px)`)
  const mobileTitle = page.getByText('G-策略.xlsx · 来源轮次 第 4 轮')
  assert(await mobileTitle.isVisible(), 'mobile preview title must stay readable')
  await mobileTitle.scrollIntoViewIfNeeded()
  const titleBox = await mobileTitle.boundingBox()
  assert(titleBox && titleBox.y >= 0 && titleBox.y + titleBox.height <= 845, 'mobile preview title must scroll into view')
  const mobileFrameBox = await previewFrame().boundingBox()
  assert(mobileFrameBox && mobileFrameBox.height >= 200, `mobile preview iframe must keep a usable height, got ${mobileFrameBox?.height}`)
  await drawer().getByRole('button', { name: '关闭' }).click()
  await drawer().waitFor({ state: 'detached' })
  await quickDrawer.waitFor()
  await quickDrawer.getByRole('button', { name: '源文件', exact: true }).first().click()
  await expectSidebarOpen()
  await locate('监听端口').waitFor()
  const readFirst = readMarkdown('源 IP 地址')
  readingScenario = 'busy'
  await readFirst.click()
  await reader.getByRole('alert').waitFor({ timeout: 4000 })
  await reader.getByRole('button', { name: '重试读取' }).waitFor({ timeout: 4000 })
  assert(markdownReads === 4, 'a busy reader must not automatically re-submit')
  readingScenario = 'ok'
  await reader.getByRole('button', { name: '重试读取' }).click()
  await reader.locator('table').waitFor({ timeout: 4000 })
  assert(markdownReads === 5, 'manual retry must send exactly one request')
  const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  assert(mobileOverflow <= 1, 'mobile reader must not overflow the viewport')
  await toolbarMode('预览原文件').click()
  await reader.waitFor({ state: 'detached' })
  readingScenario = 'mismatch'
  await openSidebar()
  await readFirst.click()
  await reader.getByText(/无法核对正文与证据来源/).waitFor({ timeout: 4000 })
  assert(await reader.locator('table').count() === 0, 'discard a response for another source run')
  assert(await reader.getByRole('button', { name: '下载 Markdown' }).count() === 0, 'do not download mismatched content')
  readingScenario = 'ok'
  previews['ev-b'] = { delay: 40, mode: 'down' }
  await openSidebar()
  await locate('监听端口').click()
  await page.getByText('无法预览该证据').waitFor()
  assert(await smallPreview.count() === 1, 'mobile failure must expose the manual retry')
  await smallPreview.scrollIntoViewIfNeeded()
  const retryBox = await smallPreview.boundingBox()
  assert(retryBox && retryBox.y >= 0 && retryBox.y + retryBox.height <= 845, 'mobile retry must be reachable by scrolling the drawer')
  previews['ev-b'] = { delay: 40, mode: 'matches', matches: '1:11:22' }
  attempts['ev-b'] = 0
  await smallPreview.click()
  await previewFrame().waitFor()
  const recoveredBox = await previewFrame().boundingBox()
  assert(recoveredBox && recoveredBox.height >= 200, 'mobile retry result must stay readable')
  await drawer().getByRole('button', { name: '关闭' }).click()
  await drawer().waitFor({ state: 'detached' })

  // 15. Recheck / manual-confirmation shaped data: the check item belongs to a later run while
  //     the saved evidence points to the base run. The preview must query the item's own run and
  //     the drawer must label the base run as historical.
  await page.setViewportSize({ width: 1440, height: 900 })
  await quickDrawer.waitFor()
  await quickDrawer.getByRole('button', { name: '源文件', exact: true }).nth(2).click()
  await expectSidebarOpen()
  await drawer().waitFor()
  await locate('确认结论').waitFor()
  assert(evidencePaths.includes(`/api/review-runs/${RUN_THREE}/items/${ITEM_THREE}/evidence`), 'recheck evidence list must use the recheck run id')
  const recheckText = await drawerText()
  assert(recheckText.includes('检查项所属轮次 第 5 轮'), 'recheck item global run_no must be displayed')
  assert(recheckText.includes('证据来源轮次 第 3 轮'), 'recheck evidence must point at its base run global run_no')
  assert(!recheckText.includes('检查项所属轮次 #103') && !recheckText.includes('证据来源轮次 #101'), 'recheck rounds must not show primary keys')
  assert(recheckText.includes('历史轮次'), 'base-run evidence must be labelled historical')
  await locate('确认结论').click()
  await previewFrame().waitFor()
  assert((await text(previewTitle())).includes('H-确认单.pdf · 来源轮次 第 3 轮'), 'recheck preview title must show the base global run_no')
  assert(previewPaths.some((entry) => entry.runId === RUN_THREE && entry.itemId === ITEM_THREE && entry.evidenceId === 'ev-h'), 'recheck preview must query the recheck run')
  await drawer().getByRole('button', { name: '关闭' }).click()
  await drawer().waitFor({ state: 'detached' })

  // 16. Loading / close / late list response: a pending list shows 读取中… instead of a stale round,
  //     and a slow response from a closed drawer must not repopulate a later item's rows or round.
  evidenceDelays[`${RUN_ONE}:${ITEM_ONE}`] = 600
  await quickDrawer.waitFor()
  await quickDrawer.getByRole('button', { name: '源文件', exact: true }).first().click()
  await expectSidebarOpen()
  await drawer().waitFor()
  await page.getByText('检查项所属轮次 读取中…').waitFor()
  const loadingText = await drawerText()
  assert(loadingText.includes('检查项所属轮次 读取中…'), `pending list must show a loading round, got "${loadingText}"`)
  assert(!loadingText.includes('检查项所属轮次 第 5 轮'), 'pending list must clear the previous item round')
  await page.keyboard.press('Escape')
  await drawer().waitFor({ state: 'detached' })
  await page.waitForTimeout(800)
  await quickDrawer.waitFor()
  await quickDrawer.getByRole('button', { name: '源文件', exact: true }).nth(1).click()
  await expectSidebarOpen()
  await drawer().waitFor()
  await locate('默认策略').waitFor()
  await page.waitForTimeout(400)
  const afterLate = await drawerText()
  assert(afterLate.includes('检查项所属轮次 第 4 轮'), 'a late response must not replace the current item round')
  assert(afterLate.includes('证据来源轮次 第 4 轮'), 'a late response must not replace the current item rows')
  assert(!afterLate.includes('A-网络配置.docx'), 'a late response from a closed drawer must not repopulate rows')
  delete evidenceDelays[`${RUN_ONE}:${ITEM_ONE}`]
  await drawer().getByRole('button', { name: '关闭' }).click()
  await drawer().waitFor({ state: 'detached' })

  // 17. Legacy API without run_no / evidence_run_no: the item round, every source round and the
  //     preview title explicitly say 未记录, while primary keys stay labelled as record ids only.
  stripRounds = true
  await quickDrawer.waitFor()
  await quickDrawer.getByRole('button', { name: '源文件', exact: true }).first().click()
  await expectSidebarOpen()
  await drawer().waitFor()
  await locate('源 IP 地址').waitFor()
  const legacyText = await drawerText()
  assert(legacyText.includes('检查项所属轮次 未记录'), 'legacy item without run_no must show 未记录')
  assert(!legacyText.includes('检查项所属轮次 #101'), 'legacy item must not show its primary key as a round')
  assert(legacyText.includes('来源记录 ID #77'), 'legacy source id must be labelled as a record id')
  assert(!legacyText.includes('第 2 轮') && !legacyText.includes('第 77 轮') && !legacyText.includes('第 101 轮'), 'legacy response must not invent a round number')
  assert(!legacyText.includes('第 9 轮'), 'legacy item must not use domain_run_no as a round')
  const legacyNotRecorded = (legacyText.match(/证据来源轮次 未记录/g) || []).length
  assert(legacyNotRecorded === 7, `every legacy row must show an explicit missing round, got ${legacyNotRecorded}`)
  assert(!legacyText.includes('证据来源轮次 null'), 'legacy missing round must not render null')
  previews['ev-a'] = { delay: 40, mode: 'matches', matches: '2:100:200' }
  await locate('源 IP 地址').click()
  await previewFrame().waitFor()
  const legacyTitle = await text(previewTitle())
  assert(legacyTitle.includes('来源轮次未记录'), `legacy preview title must say 未记录, got "${legacyTitle}"`)
  assert(legacyTitle.includes('记录 ID #77'), 'legacy preview title must label the primary key as a record id')
  assert(!legacyTitle.includes('第 2 轮') && !legacyTitle.includes('第 77 轮'), 'legacy preview title must not fake a round number')
  assert(previewPaths.some((entry) => entry.runId === RUN_ONE && entry.itemId === ITEM_ONE && entry.evidenceId === 'ev-a'), 'legacy preview must still query by primary key ids')
  await drawer().getByRole('button', { name: '关闭' }).click()
  await drawer().waitFor({ state: 'detached' })
  stripRounds = false

  // 18. Switching back to the current API shows the global rounds again: no stale 未记录 survives.
  await quickDrawer.waitFor()
  await quickDrawer.getByRole('button', { name: '源文件', exact: true }).first().click()
  await expectSidebarOpen()
  await drawer().waitFor()
  await locate('源 IP 地址').waitFor()
  const restoredText = await drawerText()
  assert(restoredText.includes('检查项所属轮次 第 3 轮'), 'restored response must show the item global run_no again')
  assert(!restoredText.includes('检查项所属轮次 未记录'), 'a stale 未记录 must not survive a fresh response')
  assert(restoredText.includes('证据来源轮次 第 2 轮'), 'restored rows must show their global run_no again')
  await drawer().getByRole('button', { name: '关闭' }).click()
  await drawer().waitFor({ state: 'detached' })

  // 19. 全部材料：本检查项目录内的未引用附件、继承项、同名不同路径、解析异常和敏感材料
  //     都保留在清单里；原生格式与 md 格式入口分开，对比只出现在可配对的提交项。
  previews['ev-a'] = { delay: 40, mode: 'matches', matches: '2:100:200' }
  const drawerTab = (name) => drawer().getByRole('tab', { name })
  const materialArticle = (id) => drawer().locator(`[data-source-id="${id}"]`)
  await quickDrawer.waitFor()
  await quickDrawer.getByRole('button', { name: '源文件', exact: true }).first().click()
  await expectSidebarOpen()
  await drawer().waitFor()
  await locate('源 IP 地址').waitFor()
  assert(previewPaths.some((entry) => entry.kind === 'evidence' && entry.evidenceId === 'ev-a' && entry.itemId === ITEM_ONE), 'opening must auto-preview the first native evidence')
  assert(materialsPaths.length === 0, 'native evidence must not trigger a materials request')
  await drawerTab('全部材料').click()
  await drawer().getByText(materialsOne.materials[0].path, { exact: true }).waitFor()
  assert(materialsPaths.includes(`/api/review-runs/${RUN_ONE}/items/${ITEM_ONE}/materials`), 'materials tab must request the item materials list')
  assert(await drawerTab('全部材料').getAttribute('aria-selected') === 'true', 'materials tab must be selected')
  const listText = await text(drawer().locator('#source-panel-materials'))
  assert(listText.includes('未引用'), 'unreferenced material must be labelled')
  assert(listText.includes('引用状态无法确认'), 'uncertain reference must not be shown as referenced')
  assert(listText.includes('沿用第 2 轮'), 'inherited material must show its source round')
  assert(listText.includes('来源轮次 第 3 轮') && listText.includes('来源轮次 第 2 轮'), 'materials must show both current and inherited source rounds')
  assert(listText.includes('解析告警') && listText.includes('解析失败'), 'parse records must be labelled without inferring success')
  assert(listText.includes('没有可核实的解析记录'), 'unknown parse record must stay unknown')
  assert(listText.includes(materialsOne.materials[0].path) && listText.includes(materialsOne.materials[7].path), 'same file name under two paths must both be listed in full')
  assert(listText.includes('敏感材料') && listText.includes('超出文档限制') && listText.includes('来源缺失'), 'restricted materials must keep their own labels')
  assert((await materialArticle('mat_sensitive').getByRole('button', { name: /预览原文件|渲染 Markdown/ }).count()) === 0, 'sensitive material must not offer new previews or exports')
  assert((await materialArticle('mat_txt').getByRole('button', { name: `预览原文件：${materialsOne.materials[1].path}` }).count()) === 0, 'TXT must not offer native preview')
  assert((await materialArticle('mat_txt').getByRole('button', { name: `渲染 Markdown：${materialsOne.materials[1].path}` }).count()) === 1, 'TXT must offer md display')
  assert((await materialArticle('mat_inherited').getByRole('button', { name: /对比两轮/ }).count()) === 0, 'inherited material must not compare with itself')

  const evidenceMarkdownReadsBeforeMaterials = markdownReads
  await materialArticle('mat_txt').getByRole('button', { name: `渲染 Markdown：${materialsOne.materials[1].path}` }).click()
  const materialReader = drawer().locator('section[aria-label="材料正文"]')
  await materialReader.getByText(materialsOne.materials[1].path).waitFor({ timeout: 6000 })
  assert(materialMarkdownReads === 1, 'md display must request the materials markdown endpoint exactly once')
  assert(markdownReads === evidenceMarkdownReadsBeforeMaterials, 'materials markdown must not share the evidence markdown request')

  await materialArticle('mat_doc_ready').getByRole('button', { name: `预览原文件：${materialsOne.materials[0].path}` }).click()
  await previewFrame().waitFor()
  const materialPreview = previewPaths.at(-1)
  assert(materialPreview.kind === 'materials' && materialPreview.evidenceId === 'mat_doc_ready', 'material native preview must use the materials subpath')
  assert(!decodeURIComponent(materialPreview.path).includes('二、网络') && !decodeURIComponent(materialPreview.path).includes('A-网络配置.docx'), 'native preview must send the server-issued id, never a file path')
  const materialTitle = await text(previewTitle())
  assert(materialTitle.includes(materialsOne.materials[0].path) && materialTitle.includes('来源轮次 第 3 轮'), `material preview title must show its full path and source round, got "${materialTitle}"`)

  await materialArticle('mat_prev').getByRole('button', { name: `对比两轮：${materialsOne.materials[7].path}` }).click()
  const materialComparison = drawer().locator('section[aria-label="复审材料对比"]')
  await materialComparison.getByText('内容变化待核').waitFor()
  assert((await text(materialComparison)).includes('旧配置') && (await text(materialComparison)).includes('新配置'), 'material comparison must show both sides')
  assert(previewPaths.some((entry) => entry.kind === 'evidence' && entry.evidenceId === 'ev-a'), 'material comparison must not replace the evidence preview request history')

  await materialArticle('mat_broken').getByRole('button', { name: `预览原文件：${materialsOne.materials[8].path}` }).click()
  await page.getByText('无法预览该材料').waitFor()
  const brokenText = await bodyText()
  assert(brokenText.includes('来源文件无法打开'), 'damaged material must show the decoded service reason')
  assert((await page.getByRole('button', { name: '重试当前材料' }).count()) === 0, 'damaged material must not offer an immediate retry')
  assert((await previewFrame().count()) === 0, 'failed material preview must not keep an old PDF')
  await drawer().getByRole('button', { name: '关闭' }).click()
  await drawer().waitFor({ state: 'detached' })

  // 20. Materials list failures (409 archive_missing / source_ambiguous) keep a manual retry;
  //     the retry can recover without leaving the tab.
  materialPlans[`${RUN_ONE}:${ITEM_ONE}`] = 'archive-missing'
  await quickDrawer.waitFor()
  await quickDrawer.getByRole('button', { name: '源文件', exact: true }).first().click()
  await expectSidebarOpen()
  await drawer().waitFor()
  await locate('源 IP 地址').waitFor()
  await drawerTab('全部材料').click()
  await drawer().getByText('该轮次的原始材料压缩包已不存在。').waitFor()
  assert(await drawer().getByRole('button', { name: '重试读取材料' }).count() === 1, 'missing archive must keep a materials retry')
  materialPlans[`${RUN_ONE}:${ITEM_ONE}`] = 'ambiguous'
  await drawer().getByRole('button', { name: '重试读取材料' }).click()
  await drawer().getByText('检查项目录归一化后冲突，无法确定材料归属。').waitFor()
  materialPlans[`${RUN_ONE}:${ITEM_ONE}`] = 'ok'
  await drawer().getByRole('button', { name: '重试读取材料' }).click()
  await drawer().getByText(materialsOne.materials[0].path, { exact: true }).waitFor()
  await drawer().getByRole('button', { name: '关闭' }).click()
  await drawer().waitFor({ state: 'detached' })

  // 20b. The materials list has its own light loading status; a slow list cannot leak into the
  //      evidence tab or overwrite a later item.
  materialDelays[`${RUN_ONE}:${ITEM_ONE}`] = 500
  await quickDrawer.getByRole('button', { name: '源文件', exact: true }).first().click()
  await expectSidebarOpen()
  await drawer().waitFor()
  await locate('源 IP 地址').waitFor()
  await drawerTab('全部材料').click()
  await drawer().getByText('正在读取全部材料…').waitFor()
  assert(await drawer().locator('#source-panel-materials [role="status"]').count() === 1, 'materials loading must be announced')
  await drawer().getByText(materialsOne.materials[0].path, { exact: true }).waitFor()
  delete materialDelays[`${RUN_ONE}:${ITEM_ONE}`]
  await drawer().getByRole('button', { name: '关闭' }).click()
  await drawer().waitFor({ state: 'detached' })

  // 21. Evidence has no native candidate: query materials, switch to that tab and auto-preview
  //     the first native material once. No markdown is exported automatically.
  await page.setViewportSize({ width: 1440, height: 900 })
  previews['mat_four_docx'] = { delay: 60, mode: 'matches', matches: '1:3:4' }
  const readsBeforeAutoMaterials = markdownReads
  await quickDrawer.waitFor()
  await quickDrawer.getByRole('button', { name: '源文件', exact: true }).nth(3).click()
  await expectSidebarOpen()
  await drawer().waitFor()
  await page.getByText('检查项所属轮次 第 6 轮').waitFor()
  await drawer().locator('#source-panel-materials').waitFor({ state: 'visible' })
  await previewFrame().waitFor()
  assert(materialsPaths.includes(`/api/review-runs/${RUN_FOUR}/items/${ITEM_FOUR}/materials`), 'no native evidence must trigger the materials list')
  assert(previewPaths.some((entry) => entry.kind === 'materials' && entry.evidenceId === 'mat_four_docx' && entry.itemId === ITEM_FOUR), 'first native material must be auto-previewed')
  assert(await drawerTab('全部材料').getAttribute('aria-selected') === 'true', 'auto material preview must reveal its list tab')
  assert(markdownReads === readsBeforeAutoMaterials, 'no native candidate must not auto-export markdown')
  const autoMaterialTitle = await text(previewTitle())
  assert(autoMaterialTitle.includes(materialsFour.materials[0].path) && autoMaterialTitle.includes('来源轮次 第 6 轮'), `auto material title expected full path and round, got "${autoMaterialTitle}"`)
  const autoMaterialUrl = (await frameSrc()).split('#')[0]
  await drawerTab('审核证据').click()
  await page.waitForTimeout(100)
  assert((await urls()).revoked.includes(autoMaterialUrl), 'switching tabs must release the auto-preview PDF URL')
  await drawerTab('全部材料').click()
  await materialArticle('mat_four_docx').getByRole('button', { name: `预览原文件：${materialsFour.materials[0].path}` }).click()
  await previewFrame().waitFor()
  await drawer().getByRole('button', { name: '关闭' }).click()
  await drawer().waitFor({ state: 'detached' })

  // 22. A slow materials list must not take over after the user manually opens evidence markdown.
  materialDelays[`${RUN_FOUR}:${ITEM_FOUR}`] = 700
  await quickDrawer.waitFor()
  await quickDrawer.getByRole('button', { name: '源文件', exact: true }).nth(3).click()
  await expectSidebarOpen()
  await drawer().waitFor()
  const overrideReader = drawer().locator('section[aria-label="材料正文"]')
  await drawer().getByRole('button', { name: '渲染 Markdown：补充说明' }).click()
  await overrideReader.getByText('边界材料已归档。').waitFor({ timeout: 6000 })
  await page.waitForTimeout(1000)
  assert(await overrideReader.isVisible(), 'late materials response must not replace the user\'s markdown view')
  assert((await previewFrame().count()) === 0, 'late automatic selection must not open a PDF over the reader')
  assert(await drawerTab('全部材料').getAttribute('aria-selected') === 'false', 'late automatic selection must not switch tabs')
  assert((await bodyText()).includes('自动选择') === false, 'no stale automatic-selection notice should remain')
  delete materialDelays[`${RUN_FOUR}:${ITEM_FOUR}`]
  await drawer().getByRole('button', { name: '关闭' }).click()
  await drawer().waitFor({ state: 'detached' })

  // 23. One automatic preview failure only offers a manual retry for the same material.
  previews['mat_four_docx'] = { delay: 40, mode: 'down' }
  attempts['mat_four_docx'] = 0
  const readsBeforeAutoFailure = markdownReads
  await quickDrawer.waitFor()
  await quickDrawer.getByRole('button', { name: '源文件', exact: true }).nth(3).click()
  await expectSidebarOpen()
  await drawer().waitFor()
  await page.getByText('无法预览该材料').waitFor()
  assert(await drawer().getByRole('button', { name: '重试当前材料' }).count() === 1, 'retryable auto preview failure must offer one manual retry')
  assert(markdownReads === readsBeforeAutoFailure, 'auto preview failure must not rotate into markdown')
  assert(await drawerTab('全部材料').getAttribute('aria-selected') === 'true', 'auto failure must keep the materials context')
  previews['mat_four_docx'] = { delay: 40, mode: 'matches', matches: '1:3:4' }
  attempts['mat_four_docx'] = 0
  await drawer().getByRole('button', { name: '重试当前材料' }).click()
  await previewFrame().waitFor()
  assert(!(await bodyText()).includes('无法预览该材料'), 'manual retry must clear the failure')
  await drawer().getByRole('button', { name: '关闭' }).click()
  await drawer().waitFor({ state: 'detached' })

  // 24. Evidence auto-preview failure does not silently query materials or rotate formats.
  previews['ev-a'] = { delay: 40, mode: 'ambiguous' }
  const materialsBeforeFailure = materialsPaths.length
  await quickDrawer.waitFor()
  await quickDrawer.getByRole('button', { name: '源文件', exact: true }).first().click()
  await expectSidebarOpen()
  await drawer().waitFor()
  await page.getByText('无法预览该证据').waitFor()
  assert(materialsPaths.length === materialsBeforeFailure, 'failed evidence auto-preview must not query materials')
  assert((await drawer().locator('section[aria-label="材料正文"]').count()) === 0, 'failed evidence auto-preview must not open markdown')
  await drawerTab('全部材料').click()
  await drawer().getByText(materialsOne.materials[0].path, { exact: true }).waitFor()
  assert(materialsPaths.length === materialsBeforeFailure + 1, 'user can still request materials manually after a failed auto preview')
  await drawer().getByRole('button', { name: '关闭' }).click()
  await drawer().waitFor({ state: 'detached' })
  previews['ev-a'] = { delay: 40, mode: 'matches', matches: '2:100:200' }

  // 25. No native candidate anywhere: keep the lists and available actions, show a status and
  //     never auto-open markdown.
  materialPlans[`${RUN_FOUR}:${ITEM_FOUR}`] = 'no-native'
  const readsBeforeNoNative = markdownReads
  await quickDrawer.waitFor()
  await quickDrawer.getByRole('button', { name: '源文件', exact: true }).nth(3).click()
  await expectSidebarOpen()
  await drawer().waitFor()
  await page.getByText('无法预览原文件。请在材料栏点击「渲染 Markdown」阅读正文。').waitFor()
  assert((await previewFrame().count()) === 0, 'no native candidate must not open a PDF')
  assert((await drawer().locator('section[aria-label="材料正文"]').count()) === 0, 'no native candidate must not open markdown')
  assert(markdownReads === readsBeforeNoNative, 'no native candidate must not export markdown')
  assert(await drawerTab('全部材料').getAttribute('aria-selected') === 'false', 'no native candidate must keep the evidence list in place')
  await drawerTab('全部材料').click()
  assert((await materialArticle('mat_four_txt').getByRole('button', { name: `渲染 Markdown：${materialsFour.materials[1].path}` }).count()) === 1, 'no native candidate must keep available md actions')
  await drawer().getByRole('button', { name: '关闭' }).click()
  await drawer().waitFor({ state: 'detached' })
  delete materialPlans[`${RUN_FOUR}:${ITEM_FOUR}`]

  // 26. Narrow screen: automatic selection never displaces the user. The mobile
  //     overlay closes before the reader and selecting the current file only reveals it.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => {
    window.__scrollIntoViewCalls = 0
    const original = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (...args) {
      window.__scrollIntoViewCalls += 1
      return original.apply(this, args)
    }
  })
  await quickDrawer.waitFor()
  await quickDrawer.getByRole('button', { name: '源文件', exact: true }).nth(3).click()
  await expectSidebarOpen()
  await drawer().waitFor()
  await previewFrame().waitFor()
  assert((await page.evaluate(() => window.__scrollIntoViewCalls)) === 0, 'automatic preview must not scroll the narrow-screen drawer')
  const initialNativeRequests = previewPaths.length
  const overlay = page.getByRole('dialog', { name: '材料列表', exact: true })
  await overlay.waitFor()
  assert(await overlay.evaluate(el => el.contains(document.activeElement)), 'mobile focus must start in the material overlay')
  await page.keyboard.press('Escape')
  await overlay.waitFor({ state: 'hidden' })
  assert(await menuButton().evaluate(el => el === document.activeElement), 'Escape restores the material list opener')
  await openSidebar()
  await materialArticle('mat_four_docx').getByRole('button', { name: `预览原文件：${materialsFour.materials[0].path}` }).click()
  await previewFrame().waitFor()
  await page.waitForTimeout(100)
  assert(!await sidebar().isVisible() && await previewFrame().isVisible(), 'manual native click should reveal the preview on narrow screens')
  assert(previewPaths.length === initialNativeRequests, 'revealing the active preview should not reconvert the file')
  await drawer().getByRole('button', { name: '关闭' }).click()
  await drawer().waitFor({ state: 'detached' })
  await page.setViewportSize({ width: 1440, height: 900 })

  // The report summary opens the local check result. Only the explicit source action reads evidence.
  await quickDrawer.getByRole('button', { name: '进入完整详情' }).click()
  const row = page.locator(`[data-check-item-name="${itemOne.item_name}"]`)
  const source = row.getByRole('button', { name: '源文件', exact: true })
  const checkResult = page.getByRole('dialog', { name: '检查结果', exact: true })
  const beforeControls = evidencePaths.length
  async function checkResultShortcut(target, owner = row, name = itemOne.item_name) {
    const before = evidencePaths.length
    await target.click()
    await checkResult.getByText(name, { exact: true }).waitFor()
    assert(!await page.locator('[role="tooltip"]').count(), 'result must hide the reason tooltip')
    assert(!await drawer().count() && evidencePaths.length === before, 'result must not request a source')
    await page.keyboard.press('Escape')
    await checkResult.waitFor({ state: 'detached' })
    const trigger = owner.getByRole('button', { name: '检查结果', exact: true })
    assert(await trigger.evaluate(el => el === document.activeElement), 'return to the same result button')
  }
  async function checkSourceButton() {
    const before = evidencePaths.length
    await source.click()
    await expectSidebarOpen()
    await locate('源 IP 地址').waitFor()
    assert(evidencePaths.length === before + 1 && evidencePaths.at(-1) === `/api/review-runs/${RUN_ONE}/items/${ITEM_ONE}/evidence`, 'source button must open this item exactly once')
    assert(!await checkResult.count(), 'source button must not also open the result dialog')
    if (page.viewportSize().width < 1024) await page.keyboard.press('Escape')
    await drawer().getByRole('button', { name: '关闭' }).click()
    await drawer().waitFor({ state: 'detached' })
    assert(await source.evaluate(el => el === document.activeElement), 'close should restore focus to source button')
  }
  await checkResultShortcut(row.getByText(/域内第 9 轮/))
  await checkResultShortcut(row.getByText(itemOne.reason, { exact: true }))
  await row.getByRole('button', { name: '展开详情' }).click()
  await row.getByText('扣分原因', { exact: true }).click()
  await row.getByRole('button', { name: '收起详情' }).click()
  assert(!await checkResult.count(), 'expansion must not open the result dialog')
  await row.getByRole('button', { name: '检查结果', exact: true }).click()
  await checkResult.getByRole('button', { name: '关闭', exact: true }).click()
  assert(evidencePaths.length === beforeControls && !(await drawer().count()), 'other actions must not open source')
  await checkSourceButton()
  await page.getByRole('button', { name: /第 3 轮/ }).first().click()
  const noSource = page.locator('[data-check-item-name="无来源记录"]')
  await checkResultShortcut(noSource.getByText('无来源记录', { exact: true }), noSource, '无来源记录')
  assert(!await noSource.getByRole('button', { name: '源文件' }).count(), 'legacy item has no source action')
  await page.keyboard.press('Space')
  await checkResult.getByText('仅供查看', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 390, height: 844 })
  await checkResultShortcut(row.getByText(itemOne.item_name, { exact: true }))

  await checkSourceButton()

  // 27. Markdown reader loading: a slow success keeps the spinner until the worker finishes; a
  //     retryable failure ends it and a manual retry starts from the beginning; switching to a
  //     material reader cancels the abandoned evidence read instead of letting it replace the view.
  await page.setViewportSize({ width: 1440, height: 900 })
  await source.click()
  await expectSidebarOpen()
  await drawer().waitFor()
  await locate('源 IP 地址').waitFor()
  const readerPane = drawer().locator('section[aria-label="材料正文"]')
  const readsBeforeLoading = markdownReads

  readingScenario = 'slow'
  readingDelays['ev-a'] = 350
  await readMarkdown('源 IP 地址').click()
  await readerPane.getByRole('status').getByText('正在读取正文…').waitFor()
  await readerPane.locator('table').waitFor()
  assert((await readerPane.getByRole('status').count()) === 0, 'slow Markdown success must finish the loading animation')
  assert(markdownReads === readsBeforeLoading + 1, 'slow Markdown success must issue exactly one read')
  await expectSidebarOpen()

  readingScenario = 'down'
  readingDelays['ev-a'] = 250
  await locate('监听端口').click()
  await previewFrame().waitFor()
  await readMarkdown('源 IP 地址').click()
  const failedStatus = readerPane.getByRole('status')
  await failedStatus.getByText('正在读取正文…').waitFor()
  await readerPane.getByRole('alert').waitFor()
  assert((await failedStatus.count()) === 0, 'a failed Markdown read must remove the loading animation')
  assert((await text(readerPane.getByRole('alert'))).includes('正文服务暂时不可用。'), 'the failure must keep the service reason')
  const retryRead = readerPane.getByRole('button', { name: '重试读取' })
  assert(await retryRead.count() === 1, 'a retryable Markdown failure must keep the manual retry')
  readingScenario = 'ok'
  readingDelays['ev-a'] = 250
  await retryRead.click()
  await failedStatus.getByText('正在读取正文…').waitFor()
  await readerPane.locator('table').waitFor()
  assert((await failedStatus.count()) === 0, 'a successful retry must finish the loading animation')
  assert((await readerPane.getByRole('alert').count()) === 0, 'a successful retry must clear the failure panel')
  assert(markdownReads === readsBeforeLoading + 3, 'the failure and retry must each issue exactly one read')

  // A slow evidence read must lose to the material reader the user opens next.
  readingScenario = 'slow'
  readingDelays['ev-a'] = 600
  await locate('监听端口').click()
  await previewFrame().waitFor()
  await readMarkdown('源 IP 地址').click()
  await readerPane.getByRole('status').getByText('正在读取正文…').waitFor()
  await drawerTab('全部材料').click()
  const materialPath = materialsOne.materials[1].path
  await materialArticle('mat_txt').getByRole('button', { name: `渲染 Markdown：${materialPath}` }).click()
  await readerPane.getByText(`材料正文：${materialPath}`).waitFor()
  await page.waitForTimeout(800)
  assert((await readerPane.getByText(`材料正文：${materialPath}`).count()) === 1, 'the current material reader must survive the abandoned evidence read')
  assert((await readerPane.locator('table').count()) === 0, 'the abandoned evidence read must not replace the material reader')
  assert((await readerPane.getByRole('status').count()) === 0, 'the current material reader must not show the abandoned loading state')

  // Closing while a slow read is in flight cancels it; no late failure may appear afterwards.
  await drawerTab('审核证据').click()
  readingScenario = 'slow'
  readingDelays['ev-a'] = 600
  await readMarkdown('源 IP 地址').click()
  await readerPane.getByRole('status').getByText('正在读取正文…').waitFor()
  await drawer().getByRole('button', { name: '关闭' }).click()
  await drawer().waitFor({ state: 'detached' })
  await page.waitForTimeout(800)
  assert((await page.locator('section[aria-label="材料正文"]').count()) === 0, 'closing must remove the Markdown reader')
  assert((await page.getByText(/暂时无法读取正文|Markdown 渲染失败/).count()) === 0, 'closing must cancel the Markdown read without a late error')
  readingScenario = 'ok'
  delete readingDelays['ev-a']

  // 28. The native plug-in exposes no scroll events. Exercise explicit page,
  //     zoom and hit navigation without asking the server for another PDF.
  await page.setViewportSize({ width: 1440, height: 900 })
  previews['ev-a'] = { delay: 50, mode: 'matches', matches: '2:100:200,3:10:20' }
  await source.click()
  await previewFrame().waitFor()
  await expectSidebarOpen()
  const listBounds = await sidebar().boundingBox()
  assert((await previewFrame().boundingBox()).x >= listBounds.x + listBounds.width - 1, 'desktop materials and file are side by side')
  await sidebar().getByRole('button', { name: '收起材料栏' }).click()
  await sidebar().waitFor({ state: 'hidden' })
  assert(await menuButton().evaluate(el => document.activeElement === el), 'collapsing returns focus to the material button')
  const widths = []
  async function fullWidth(view, pane) {
    for (const [width, height] of [[1280, 720], [1440, 900], [1920, 1080], [390, 844]]) {
      await page.setViewportSize({ width, height })
      const bounds = await pane.boundingBox()
      widths.push([view, width, Math.round(bounds.width), Math.round(bounds.height)])
      assert(bounds.width >= width * 0.9 && bounds.height >= 200, view + ' reading area loses space at ' + width)
      assert(await drawer().evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'horizontal reader overflow at ' + width)
      assert(await pane.evaluate(el => el.scrollWidth <= el.clientWidth + 1), view + ' overflow at ' + width)
      await snapshot(view + '-' + width)
    }
    await page.setViewportSize({ width: 1440, height: 900 })
  }
  if (output) await page.waitForTimeout(450)
  await fullWidth('native', previewFrame())
  const initialRequests = previewPaths.length
  const zoom = drawer().getByLabel('原文件缩放')
  const pageInput = drawer().getByLabel('原文件页码')
  const nextMatch = drawer().getByRole('button', { name: '下一处证据' })
  if (await nextMatch.isEnabled()) await nextMatch.click()
  assert((await frameSrc()).includes('#page=3&zoom=125,10,20'), 'next hit sets page and coordinates')
  await zoom.selectOption('150')
  assert((await frameSrc()).includes('#page=3&zoom=150,10,20'), 'zoom keeps the selected evidence')
  await openSidebar()
  const resizeBar = sidebar().getByRole('separator', { name: '调整材料栏宽度' })
  const widthBefore = (await sidebar().boundingBox()).width
  await resizeBar.press('ArrowRight')
  assert((await sidebar().boundingBox()).width > widthBefore, 'keyboard can widen the material list')
  const grip = await resizeBar.boundingBox()
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await page.mouse.down()
  await page.mouse.move(grip.x - 85, grip.y + grip.height / 2, { steps: 5 })
  await page.mouse.up()
  assert((await sidebar().boundingBox()).width < widthBefore, 'pointer resizing changes width')
  await snapshot('materials-desktop')
  await menuButton().click()
  await drawer().getByRole('button', { name: '原文件定位说明' }).click()
  await drawer().getByText(/手动滚动、翻页和缩放无法同步/).waitFor()
  assert(previewPaths.length === initialRequests, 'layout, zoom and hit changes reuse a PDF')
  const current = (await frameSrc()).split('#')[0]
  await page.keyboard.press('Escape')
  await drawer().waitFor({ state: 'detached' })
  assert((await urls()).revoked.includes(current), 'closing revokes the PDF even when its location is saved')
  await source.click()
  await previewFrame().waitFor()
  assert((await frameSrc()).includes('#page=3&zoom=150,10,20'), 'reopening restores the selected hit and zoom')
  await expectSidebarOpen()
  await pageInput.fill('1')
  await pageInput.press('Enter')
  await zoom.selectOption('fit')
  assert((await frameSrc()).includes('#page=1&view=FitH'), 'explicit page and fit width target the right page')
  assert(!await nextMatch.count(), 'an explicitly chosen page must not claim to be an evidence hit')

  // 29. Reader sizing, per-view restoration, local search, table scrolling and
  //     stale comparison rejection. No file contents or search queries persist.
  readingScenario = 'long'
  comparisonMode = 'long'
  await toolbarMode('渲染 Markdown').click()
  const pane = reader.getByRole('region', { name: 'Markdown 阅读区' })
  await pane.waitFor()
  await expectSidebarOpen()
  await snapshot('materials-markdown')
  await menuButton().click()
  await sidebar().waitFor({ state: 'hidden' })
  await fullWidth('markdown', pane)
  const table = reader.getByRole('region', { name: '正文表格' })
  assert(await table.evaluate(el => el.scrollWidth > el.clientWidth), 'wide table scrolls inside its own viewport')
  await table.evaluate(el => { el.scrollLeft = 240 })
  const font = reader.getByLabel('正文字号')
  await font.selectOption('20')
  assert(await pane.evaluate(el => getComputedStyle(el).fontSize) === '20px', 'the font control changes the reading area')
  await reader.getByRole('button', { name: '目录', exact: true }).click()
  await reader.getByRole('button', { name: '核对说明' }).click()
  const scrollTop = locator => locator.evaluate(el => el.scrollTop)
  const markedTop = await scrollTop(pane)
  assert(markedTop > 800, 'the outline takes the reader to a later section')
  await toolbarMode('对比两轮').click()
  await comparison.getByText('核对新增策略 130', { exact: true }).waitFor()
  await comparison.evaluate(el => { el.scrollTop = 540 })
  await toolbarMode('预览原文件').click()
  await previewFrame().waitFor()
  assert((await frameSrc()).includes('#page=1&view=FitH'), 'returning to native restores the chosen page')
  await toolbarMode('对比两轮').click()
  await comparison.getByText('核对新增策略 130', { exact: true }).waitFor()
  assert(Math.abs(await scrollTop(comparison) - 540) < 3, 'comparison position restored independently')
  await toolbarMode('渲染 Markdown').click()
  await pane.waitFor()
  assert(Math.abs(await scrollTop(pane) - markedTop) < 3, 'Markdown position restored')
  assert(await font.inputValue() === '20', 'font choice restored')
  assert(await table.evaluate(el => el.scrollLeft) === 240, 'wide table position restored')
  comparisonMode = 'mismatch'
  await toolbarMode('对比两轮').click()
  await comparison.getByText(/无法核对对比结果/).waitFor()
  assert(await comparison.getByRole('button', { name: /下载/ }).count() === 0, 'mismatched comparison cannot be downloaded')
  await toolbarMode('渲染 Markdown').click()
  await pane.waitFor()
  const search = reader.getByPlaceholder('在正文中查找')
  await search.fill('核对当前访问策略')
  await pane.locator('mark').waitFor()
  await search.press('Escape')
  assert(await search.inputValue() === '' && await drawer().isVisible(), 'Escape first clears a nonempty search')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  await openSidebar()
  assert(await readingHint.isVisible(), '触屏使用材料栏时能看到正文阅读方式，不需要悬停')
  await snapshot('materials-mobile')
  await resizeBar.press('Home')
  assert((await sidebar().boundingBox()).width <= 320, 'mobile material width can be adjusted')
  await page.keyboard.press('Escape')
  await snapshot('markdown-mobile-large')
  for (const name of modeNames) {
    assert(await toolbarMode(name).evaluate(el => el.clientWidth >= el.scrollWidth && el.getBoundingClientRect().right <= innerWidth), '放大文字后仍能读全 ' + name)
  }
  assert(await drawer().evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'large mobile text must not clip the reader')
  await page.keyboard.press('Escape')
  await drawer().waitFor({ state: 'detached' })
  await page.evaluate(() => { document.documentElement.style.fontSize = '' })
  // 30. A first mobile opening fits the page. Scans stay readable, changing
  //     the material list must not expose an unrelated item's data.
  await source.click()
  await previewFrame().waitFor()
  await expectSidebarOpen()
  await locate('监听端口').click()
  await previewFrame().waitFor()
  assert((await frameSrc()).includes('#page=1&view=FitH'), 'a new file opens fit to width on mobile')
  assert(await toolbarMode('预览原文件').count() === 0, 'a native-only source needs no format switcher')
  if (output) await page.waitForTimeout(450)
  await snapshot('mobile-fit')
  previews['ev-c'] = { mode: 'scanned' }
  await openSidebar()
  await locate('扫描件说明').click()
  await previewFrame().waitFor()
  await drawer().getByText(/没有可搜索文本层/).waitFor()
  assert(await nextMatch.count() === 0, 'scans never show fake matches')
  materialPlans[`${RUN_ONE}:${ITEM_ONE}`] = 'wrong-item'
  await openSidebar()
  await drawerTab('审核证据').press('ArrowRight')
  await drawer().getByText(/无法核对材料列表与检查项/).waitFor()
  assert(await materialArticle('mat_doc_ready').count() === 0, 'no rows from another item')
  materialPlans[`${RUN_ONE}:${ITEM_ONE}`] = 'ok'
  await drawer().getByRole('button', { name: '重试读取材料' }).click()
  await materialArticle('mat_sensitive').waitFor()
  assert(await materialArticle('mat_sensitive').getByRole('button').count() === 0, 'sensitive source has no actions')
  assert(restrictedReads.length === 0, 'no restricted files were fetched')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await drawer().waitFor({ state: 'detached' })
  if (readingFixture) {
    await page.setViewportSize({ width: 1440, height: 900 })
    evidenceOne.evidences[1].markdown_status = 'available'
    readingScenario = 'package'
    await source.click()
    await readMarkdown('源 IP 地址').click()
    const figure = readerPane.getByRole('button', { name: '放大查看 部署截图' })
    await figure.waitFor()
    const enterFocus = drawer().getByRole('button', { name: '全屏阅读' })
    const leaveFocus = drawer().getByRole('button', { name: '退出全屏' })
    const beforeFocus = markdownReads
    assert(await readerPane.getByLabel('正文字号').inputValue() === '20', 'font remembered across views')
    await enterFocus.click()
    await sidebar().waitFor({ state: 'hidden' })
    const readyZip = page.waitForEvent('download')
    await readerPane.getByRole('button', { name: /下载图文包/ }).click()
    const savedZip = await readyZip
    assert(savedZip.suggestedFilename().endsWith('图文包（部分）.zip'), 'partial download named correctly')
    const stream = await savedZip.createReadStream()
    const chunks = []
    for await (const chunk of stream) chunks.push(chunk)
    const bytes = Buffer.concat(chunks)
    assert(bytes.includes('document.md') && bytes.includes('assets/img-0001.png') && bytes.includes('manifest.json'), 'offline package contents')
    await figure.click()
    const zoom = page.getByRole('dialog', { name: '部署截图' })
    await zoom.getByRole('button', { name: '放大', exact: true }).click()
    await zoom.getByText(/125%/).waitFor()
    await page.keyboard.press('Escape')
    await zoom.waitFor({ state: 'detached' })
    await figure.waitFor()
    await leaveFocus.waitFor()
    await page.keyboard.press('Escape')
    await enterFocus.waitFor()
    await sidebar().waitFor()
    assert(beforeFocus === markdownReads, 'focus and download must not request again')
    assert(await readerPane.locator('img').count() === 1, 'external links remain text')
    await readMarkdown('监听端口').click()
    const grid = readerPane.getByRole('table', { name: '主机清单' })
    await grid.waitFor()
    assert(await grid.locator('[data-cell="C1"] button').evaluate(el => getComputedStyle(el).whiteSpace === 'pre'), 'no soft wrapping')
    await readerPane.getByRole('button', { name: '自动换行' }).click()
    await readerPane.getByRole('searchbox').fill('主机-64')
    await grid.getByText('主机-64', { exact: true }).click()
    await page.getByRole('dialog', { name: /主机清单 · A64/ }).waitFor()
    await page.keyboard.press('Escape')
    await readerPane.getByRole('tab', { name: '系统拓扑图' }).click()
    await readerPane.getByRole('img', { name: '系统拓扑图 · A1' }).waitFor()
    await readerPane.getByRole('tab', { name: '主机清单' }).click()
    await readerPane.getByText('继续读取 A65:C65').click()
    await grid.getByText('主机-65', { exact: true }).waitFor()
    await readerPane.getByText('返回整本').click()
    await grid.getByText('主机-64', { exact: true }).waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await drawer().getByRole('button', { name: '收起材料栏' }).click()
    await readerPane.getByRole('button', { name: '取消换行' }).waitFor()
    await snapshot('worksheet')
    await enterFocus.click()
    await snapshot('worksheet-focused')
    await page.goBack()
    await enterFocus.waitFor()
    await sidebar().waitFor({ state: 'hidden' })
    readingScenario = 'revoked'
    await readerPane.getByText('继续读取 A65:C65').click()
    await readerPane.getByRole('alert').waitFor()
    assert(!(await grid.count()) && !(await readerPane.getByRole('button', { name: /下载/ }).count()), 'revoke clears downloads and data')
    assert(await drawer().evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'sheet overflows drawer')
    await page.keyboard.press('Escape')
    await drawer().waitFor({ state: 'detached' })
  }
  const released = await urls()
  assert(released.created.every(url => released.revoked.includes(url)), 'all object URLs must be released')
  if (output) console.log('Reader [view, viewport, usable width, height]', widths)

  return {
    ok: true,
    checked: [
      'aggregate and single report result shortcuts, legacy rows and independent source actions',
      'historical source run label and item run request',
      'global run_no differs from primary keys and domain rounds',
      'legacy row / empty source show explicit 未记录',
      'fast row switch drops slow success',
      'fast row switch drops slow failure',
      'Blob JSON error decoding and stable code',
      'manual retry after 503 and 429 (auto-retry preserved)',
      'readable PDF without match',
      'configuration / invalid response hints',
      'close cancels slow preview and releases object URLs',
      'focus restore after close',
      'item/run switch uses the new run and clears old state',
      'loading round, close and late list response isolation',
      'legacy API without run_no shows 未记录 and record ids only',
      '390px mobile readability and retry',
      'Markdown reading, search, download, manual retry and source mismatch',
      'Markdown first-load fallback, request/layout loading and slow success',
      'Markdown retryable failure ends loading and retries exactly once',
      'slow Markdown read is cancelled when switching to a material reader',
      'closing mid-read cancels Markdown loading without a late error',
      'recheck/manual-confirmation base-run evidence',
      'materials tabs, full relative paths, unreferenced/inherited/restricted labels',
      'material native/md/comparison subpaths and server-issued ids',
      'materials 409 archive_missing/source_ambiguous with manual retry',
      'auto preview first native evidence, else first native material, never auto markdown',
      'slow materials list loses to user markdown choice',
      'auto preview failure retries the same material only',
      'tab switch and close release automatic preview object URLs',
      'narrow-screen automatic selection does not scroll',
      'full-width reading, resizable material sidebar, mobile focus and native positioning',
      'independent reading positions, table scroll and typography',
      'scanned PDF, wrong-item list rejection and restricted source requests',
    ],
    markdownReads,
    materialMarkdownReads,
    previewRequests: previewPaths.length,
    materialsRequests: materialsPaths.length,
  }
}
