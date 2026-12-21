// 合并快照没有自己的轮次 ID，必须选用各域对应的查看轮次，由后端追溯沿用文件。
export function workbookSources(snapshot) {
  const merged = snapshot?.review_domain === 'all'
  const result = []
  for (const kind of ['interfaces', 'assets', 'k8s', 'devices']) {
    const workbook = snapshot?.workbooks?.[kind]
    if (!workbook) continue
    for (const source of merged ? workbook.sources || [] : [workbook]) {
      const runId = merged ? source.review_run_id : snapshot.review_run_id
      const domain = merged ? source.review_domain : snapshot.review_domain
      if (!runId || (merged && !domain) || !['ready', 'inherited'].includes(source.status)) continue
      const filename = source.source_file?.split(/[\\/]/).at(-1).trim()
      if (!filename) continue
      result.push({
        key: `${kind}-${runId}`, kind, runId, domain, filename,
        inherited: source.status === 'inherited',
        sourceRunId: source.source_run_id,
      })
    }
  }
  return result
}
