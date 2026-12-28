import { nextTick, onBeforeUnmount, onMounted, watch } from 'vue'

const selector = '[role="dialog"][aria-modal="true"]'
const controls = 'a[href], button, input, select, textarea, iframe, [tabindex], [contenteditable="true"]'
const closeHandlers = new WeakMap()
let closingOpener = null
const blockedSurfaces = new Set()

// 仅阻止被遮挡的内容。最上层可能在另一个弹窗内（如手机材料列表），不能禁用其祖先。
function syncBlockedSurfaces(top) {
  const behind = new Set()
  if (top && top.tagName !== 'DIALOG') {
    for (const surface of document.querySelectorAll('#app, #workspace, ' + selector)) {
      if (!surface.contains(top) && !top.contains(surface)) behind.add(surface)
    }
  }
  for (const surface of blockedSurfaces) {
    if (behind.has(surface)) continue
    surface.inert = false
    blockedSurfaces.delete(surface)
  }
  for (const surface of behind) {
    if (surface.inert) continue
    surface.inert = true
    blockedSurfaces.add(surface)
  }
}

// 上传、自检、模板的挂载顺序与实际层级不同。层级相同时，后面的元素在上面。
function topDialog() {
  const native = document.querySelector('dialog[open]')
  if (native) return native
  let top = null
  let highest = -1
  for (const panel of document.querySelectorAll(selector)) {
    const layer = panel.closest('.fixed') || panel
    if (!layer.getClientRects().length || layer.matches('[class*="-leave-active"]')) continue
    const z = Number(getComputedStyle(layer).zIndex) || 0
    if (z >= highest) {
      highest = z
      top = panel
    }
  }
  return top
}

// 浏览器后退和 Escape 共用已登记的关闭动作，逐层恢复焦点。
// 保留上传主窗口的本地草稿；原件阅读器由它自己的层级处理。
export function closeTopDialogOnBack() {
  const top = topDialog()
  if (!top?.hasAttribute('data-close-on-back')) return false
  const handler = closeHandlers.get(top)
  if (!handler) return false
  handler.requestClose()
  return true
}

function canFocus(element) {
  return element instanceof HTMLElement && !element.matches(':disabled')
    && !element.closest('[inert]') && element.getClientRects().length > 0
}

function focusPanel(panel) {
  const initial = panel.querySelector('[data-initial-focus], [autofocus]')
  const target = canFocus(initial) ? initial : panel.hasAttribute('tabindex') ? panel : panel.querySelector('button:enabled')
  target?.focus({ preventScroll: true })
}

// AppModal、命令面板、移动导航共享。关闭请求由父组件决定是否接受。
export function useModalFocus(panel, isOpen, requestClose, returnTo) {
  watch(isOpen, (open, _, onCleanup) => {
    if (!open) return
    let opener = document.activeElement
    // 自检切到上传时，前一窗口的触发按钮可能已经随窗口从 DOM 移除。
    const fallback = closeHandlers.get(opener?.closest(selector))?.opener || closingOpener
    let mounted = true
    nextTick(() => {
      if (!mounted || !panel.value) return
      const element = panel.value
      if (!canFocus(opener) || opener === document.body) opener = fallback
      closeHandlers.set(element, { requestClose, opener })
      const top = topDialog()
      syncBlockedSurfaces(top)
      if (element === top) focusPanel(element)
    })
    onCleanup(() => {
      mounted = false
      closingOpener = opener
      closeHandlers.delete(panel.value)
      nextTick(() => {
        if (closingOpener === opener) closingOpener = null
        // 条件卸载时旧的 open 属性可能仍为 true，不能让页面一直处于 inert。
        if (isOpen() && panel.value?.isConnected) return
        const top = topDialog()
        syncBlockedSurfaces(top)
        if (top?.contains(document.activeElement)) return
        const target = returnTo?.() || opener
        if (canFocus(target) && (!top || top.contains(target))) target.focus({ preventScroll: true })
        else if (top && top.tagName !== 'DIALOG') focusPanel(top)
        else if (!top && document.activeElement === document.body) document.querySelector('main[tabindex]')?.focus({ preventScroll: true })
      })
    })
  }, { immediate: true })
}

// 保持焦点在当前可见层内。表单会动态增删或禁用控件，边界按键时再取。
export function useDialogKeys() {
  function onKeydown(event) {
    if (event.defaultPrevented || event.isComposing || (event.key !== 'Tab' && event.key !== 'Escape')) return
    const top = topDialog()
    if (!top || top.tagName === 'DIALOG') return
    if (event.key === 'Escape') {
      const handler = closeHandlers.get(top)
      if (!handler) return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) handler.requestClose()
      return
    }
    const focusable = [...top.querySelectorAll(controls)].filter(node => node.tabIndex >= 0 && canFocus(node))
    const first = focusable[0]
    const last = focusable.at(-1)
    const current = document.activeElement
    if (focusable.includes(current) && current !== (event.shiftKey ? first : last)) return
    event.preventDefault()
    if (first) (event.shiftKey ? last : first).focus()
    else focusPanel(top)
  }
  onMounted(() => document.addEventListener('keydown', onKeydown))
  onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))
}
