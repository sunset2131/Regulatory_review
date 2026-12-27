export function countError(value, label) {
  if (value == null || (typeof value === 'string' && !value.trim())) return '请填写' + label
  // 必须先检验输入文本，避免浮点转换把小数或极小负数舍入为整数。
  if (typeof value === 'string' && !/^\d+(?:\.0+)?$/.test(value.trim())) return label + '须为非负整数'
  const count = Number(value)
  if ((typeof value !== 'number' && typeof value !== 'string') || !Number.isFinite(count) || count < 0 || !Number.isInteger(count)) {
    return label + '须为非负整数'
  }
  if (!Number.isSafeInteger(count)) return label + '过大，请填写不超过 ' + Number.MAX_SAFE_INTEGER + ' 的整数'
  return ''
}
