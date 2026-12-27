// 模拟候选文字尚未上屏的原生事件，再单独触发 compositionend。
export async function compose(input, value) {
  await input.focus()
  await input.evaluate((el, text) => {
    el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    el.value = text
    el.dispatchEvent(new InputEvent('input', { isComposing: true, bubbles: true, data: text }))
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }))
  }, value)
}

export const finish = input => input.evaluate(el => {
  el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: el.value }))
})
