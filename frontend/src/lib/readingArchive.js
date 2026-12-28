import { unzipSync, strFromU8 } from 'fflate'
import { parseReading } from './evidenceMarkdown.js'

export function openArchive(bytes, requestId) {
  const files = unzipSync(bytes)
  const manifest = JSON.parse(strFromU8(files['manifest.json']))
  if (manifest.protocol_version !== '1.0' || manifest.request_id !== requestId) throw new Error('阅读包来源不匹配。')
  const raw = strFromU8(files['document.md'])
  const images = new Map()
  const assets = new Map(manifest.assets.map(a => [a.asset_id, a]))
  for (const ref of manifest.occurrences) {
    const a = assets.get(ref.asset_id)
    if (!a?.included) continue
    if (!/^assets\/img-\d+\.(png|jpeg|webp)$/.test(a.path) || !/^image\/(png|jpeg|webp)$/.test(a.mime) ||
        files[a.path]?.length !== a.bytes) throw new Error('图片引用无效。')
    if (!images.has(a.path)) images.set(a.path, {
      blob: new Blob([files[a.path]], { type: a.mime }), width: a.width_px, height: a.height_px, refs: [],
    })
    images.get(a.path).refs.push(ref)
  }
  const common = { raw, images, warnings: manifest.warnings, partial: manifest.status === 'partial',
    format: manifest.format, effective: manifest.effective_options }
  if (manifest.format === 'xlsx' && manifest.sheets.length) {
    const range = /^[A-Z]{1,3}[1-9]\d{0,6}:[A-Z]{1,3}[1-9]\d{0,6}$/
    for (const sheet of manifest.sheets) {
      if (!sheet.sheet_name || !Array.isArray(sheet.rows) || !Array.isArray(sheet.columns) ||
          sheet.rows.length > 5000 || sheet.columns.length > 256 ||
          !sheet.rows.every(row => Array.isArray(row.cells) && row.cells.every(c => c?.address)) ||
          !sheet.next_ranges.every(ref => range.test(ref)) || !sheet.merges.every(m => range.test(m.intersection))) {
        throw new Error('工作表结构无效。')
      }
    }
    return { ...common, sheets: manifest.sheets, blocks: [], lines: [] }
  }
  // The service escapes literal Markdown punctuation. Resolve only generated links
  // before unescaping and only as often as the validated manifest references them.
  const slots = []
  const counts = new Map()
  const marked = raw.replaceAll('\0', '').replace(/!\[(?:\\.|[^\]\\\n])*\]\((assets\/img-\d+\.(?:png|jpeg|webp))\)/g, (token, path) => {
    const index = counts.get(path) || 0
    const ref = images.get(path)?.refs[index]
    if (!ref) return token
    counts.set(path, index + 1)
    const slot = slots.push({ path, label: ref.alt_text || '图片 ' + ref.order }) - 1
    return '\0' + slot + '\0'
  })
  const { blocks, lines } = parseReading(marked)
  const positions = {}
  for (let i = 0; i < lines.length; i++) {
    let delta = 0
    lines[i] = lines[i].replace(/\0(\d+)\0/g, (tag, pos, offset) => {
      ;(positions[i] ||= []).push({ ...slots[pos], offset: offset - delta })
      delta += tag.length - 1
      return '\ufffc'
    })
  }
  return { ...common, blocks, lines, positions }
}
