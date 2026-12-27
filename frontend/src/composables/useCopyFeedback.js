import { onBeforeUnmount, ref } from 'vue'

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }

  const previous = document.activeElement
  const field = document.createElement('textarea')
  field.value = text
  field.readOnly = true
  field.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none'
  document.body.appendChild(field)
  try {
    field.select()
    if (!document.execCommand('copy')) throw new Error('复制失败')
  } finally {
    field.remove()
    previous?.focus({ preventScroll: true })
  }
}

// 同一时刻仅展示最近一次操作的结果。页面、轮次、筛选或脚本变化时丢弃旧反馈。
export function useCopyFeedback() {
  const feedback = ref(null)
  let request = 0
  let timer

  function resetCopy() {
    request++
    clearTimeout(timer)
    feedback.value = null
  }

  async function copy(key, text) {
    if (!text || feedback.value?.state === 'pending') return
    resetCopy()
    const current = request
    feedback.value = { key, state: 'pending' }
    try {
      await copyText(text)
      if (current !== request) return
      feedback.value = { key, state: 'done' }
      timer = setTimeout(resetCopy, 2500)
    } catch {
      if (current === request) feedback.value = { key, state: 'failed', text }
    }
  }

  onBeforeUnmount(resetCopy)
  return { feedback, copy, resetCopy }
}
