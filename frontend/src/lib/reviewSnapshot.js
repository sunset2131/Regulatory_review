export const changedReview = '审核轮次已更新，请重新加载以查看同一批检查项。'

// 分页只返回命中的部分检查项，可能缺少整个材料域。新接口回传包括零命中域在内的轮次集合。
// 与已部署的旧接口混用时，至少逐项核对实际所属轮。继承证据的来源轮不参与比较。
export function sameReviewSnapshot(summary, page) {
  if (!Array.isArray(summary?.domains) || !Array.isArray(page?.items)) return false
  if (summary.system_id && page.system_id && summary.system_id !== page.system_id) return false
  const current = new Set(summary.domains.map(run => run.id))
  if (page.run_ids !== undefined) {
    if (!Array.isArray(page.run_ids) || current.size !== new Set(page.run_ids).size) return false
    if (!page.run_ids.every(id => current.has(id))) return false
  }
  return page.items.every(item => Number.isSafeInteger(item.run_id) && current.has(item.run_id))
}
