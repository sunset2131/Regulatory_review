import { strToU8, zipSync } from 'fflate'
export function readingFixture(sheet = false, more = false) {
  const id = '1'.repeat(32)
  const path = 'assets/img-0001.png'
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
  const m = { request_id: id, protocol_version: '1.0', format: 'docx', status: 'partial',
    assets: [{ asset_id: 'a', included: true, mime: 'image/png', width_px: 120, height_px: 80, bytes: pixel.length, path }],
    occurrences: [{ asset_id: 'a', occurrence_id: 'o', alt_text: '部署截图' }], warnings: [{ code: 'IMAGE_VECTOR_UNSUPPORTED' }] }
  if (sheet) {
    m.format = 'xlsx'
    m.status = more ? 'complete' : 'partial'
    m.occurrences[0].source_location = { sheet_name: '系统拓扑图', cell_address: 'A1' }
    const rows = Array.from({ length: more ? 1 : 64 }, (_, i) => {
      const n = more ? 65 : i + 1
      return { row_number: n, cells: [{ column_index: 1, address: 'A' + n, display: '主机-' + n },
        { column_index: 3, address: 'C' + n, display: 'https://example.invalid/' + 'abc'.repeat(31) }] }
    })
    m.sheets = [{ sheet_id: 's1', sheet_name: '主机清单', requested_range: more ? 'A65:C65' : 'A1:C65', actual_range: more ? 'A65:C65' : 'A1:C64', rows,
      columns: [{ column_index: 1, column_letter: 'A' }, { column_index: 3, column_letter: 'C' }],
      merges: [], next_ranges: more ? [] : ['A65:C65'] }]
    if (!more) m.sheets.push({ sheet_id: 's2', sheet_name: '系统拓扑图', rows: [], columns: [], merges: [], next_ranges: [] })
  }
  return { contentType: 'application/zip', headers: { 'X-Reading-Source': sheet ? '101/501/ev-b/101' : '101/501/ev-a/77', 'X-Reading-Request-ID': id },
    body: Buffer.from(zipSync({ 'manifest.json': strToU8(JSON.stringify(m)), [path]: pixel,
      'document.md': strToU8('## 部署\n\n前![截图](' + path + ')后\n\n![外链](https://example.invalid/x)') })) }
}
