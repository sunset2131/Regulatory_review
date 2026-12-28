export function rowLimit(sheet) {
  return Math.max(6, Math.min(60, Math.floor(2400 / Math.max(1, sheet.columns.length))))
}

export function cellText(cell) {
  return String(cell?.display ?? cell?.raw ?? '')
}

export function searchSheet(sheet, query) {
  const hits = []
  const key = query.trim().toLowerCase()
  if (!key) return hits
  for (const [index, row] of sheet.rows.entries()) {
    for (const cell of row.cells) {
      if (cellText(cell).toLowerCase().includes(key)) hits.push({ index, address: cell.address })
      if (hits.length >= 500) return hits
    }
  }
  return hits
}

function coordinates(address) {
  const [, letters, row] = /^([A-Z]+)(\d+)$/.exec(address)
  return [Array.from(letters).reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0), Number(row)]
}

export function pageGrid(sheet, page) {
  const count = rowLimit(sheet)
  const rows = sheet.rows.slice(page * count, (page + 1) * count)
  const columns = sheet.columns
  const grid = rows.map(row => {
    const values = new Map(row.cells.map(c => [c.column_index, c]))
    return { n: row.row_number, cells: columns.map(c => {
      const cell = values.get(c.column_index)
      return { address: c.column_letter + row.row_number, text: cellText(cell), cell }
    }) }
  })
  for (const merge of sheet.merges) {
    const [start, end = start] = merge.intersection.split(':')
    const [left, top] = coordinates(start)
    const [right, bottom] = coordinates(end)
    if (top > grid.at(-1)?.n || bottom < grid[0]?.n) continue
    const ys = grid.filter(r => r.n >= top && r.n <= bottom)
    const first = columns.findIndex(c => c.column_index >= left)
    if (!ys.length || first < 0 || columns[first].column_index > right) continue
    let last = first
    while (last + 1 < columns.length && columns[last + 1].column_index <= right) last++
    const anchor = ys[0].cells[first]
    anchor.colspan = last - first + 1
    anchor.rowspan = ys.length
    anchor.merge = merge.ref
    if (anchor.address !== merge.anchor) anchor.hint = '合并自 ' + merge.anchor
    for (const row of ys) for (let col = first; col <= last; col++) {
      if (row.cells[col] !== anchor) row.cells[col].skip = true
    }
  }
  return grid
}

export function readingWindows(history, sheet) {
  const next = sheet.next_ranges.map(range => ({ sheet: sheet.sheet_name, range }))
  return [...new Map([...next, ...history].map(item => [item.range, item])).values()]
}
