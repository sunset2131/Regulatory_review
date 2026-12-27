// 总体 missing_parameters 合并了两个环境的待填项，单个脚本只能使用自己的参数和正文。
export function monitorCommand(item, shell) {
  const command = item?.commands?.[shell]
  if (typeof command?.command !== 'string' || !command.command.trim()) return null

  const parameters = Array.isArray(command.missing_parameters) ? command.missing_parameters.filter(Boolean) : []
  const placeholders = new Set(command.command.match(/__FILL_[A-Z0-9_]+?__/g))
  for (const placeholder of placeholders) {
    if (parameters.some(param => param.placeholder === placeholder)) continue
    const matching = Array.isArray(item.missing_parameters) && item.missing_parameters.find(param => param?.placeholder === placeholder)
    const name = placeholder.slice(7, -2).toLowerCase()
    parameters.push(matching || { name, placeholder, reason: 'missing' })
  }

  return { ...command, parameters, ready: command.readiness === 'ready' && parameters.length === 0 }
}
