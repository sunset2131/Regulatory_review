// 只冻结顺序，不缓存系统对象。列表刷新后仍应显示最新的系统名称、轮次和结论。
export function systemIds(systems) {
  return [...new Set(systems.map(item => item.id).filter(id => Number.isSafeInteger(id) && id > 0))]
}

export function resolveSequence(ids, systems) {
  const current = new Map(systems.map(item => [item.id, item]))
  return ids.map(id => current.get(id)).filter(Boolean)
}

export function nearestSystemId(ids, targetId, systems) {
  const available = new Set(systems.map(item => item.id))
  if (available.has(targetId)) return targetId
  const offset = ids.indexOf(targetId)
  if (offset < 0) return null
  for (let step = 1; step < ids.length; step++) {
    if (available.has(ids[offset + step])) return ids[offset + step]
    if (available.has(ids[offset - step])) return ids[offset - step]
  }
  return null
}

export function systemPosition(ids, targetId, systems) {
  const items = resolveSequence(ids, systems)
  const current = items.findIndex(item => item.id === targetId)
  return {
    current: current + 1, total: items.length,
    previous: current > 0 ? items[current - 1].id : null,
    next: current >= 0 ? items[current + 1]?.id ?? null : null,
  }
}
