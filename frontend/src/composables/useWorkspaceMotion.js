import { ref, watch } from 'vue'

// 不保留离场节点，避免两套焦点、滚动容器或旧报告同时出现在工作区。
export function useWorkspaceMotion(workspaceKey, activeNav) {
  const workspacePage = ref(null)
  const tabActivation = ref(0)
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')

  watch([workspaceKey, activeNav, tabActivation], ([key], [previous], onCleanup) => {
    const page = workspacePage.value
    // 首次进入登记簿只淡入整页。共用页头的两个视图切换时，只淡入当前表格。
    const target = key !== previous ? page : page?.querySelector('[data-system-panel], [data-register-panel][data-state="active"]')
    if (!target?.animate || reduced.matches) return

    // 异步组件挂载前只有注释节点。骨架或正文首次出现后播放一次，刷新时不重播。
    const body = target.querySelector(':scope > [data-panel-body]') || target
    let animation, observer
    function reveal() {
      if (!body.firstElementChild) return
      observer?.disconnect()
      if (!body.isConnected || reduced.matches) return
      animation = target.animate([{ opacity: 0.32 }, { opacity: 1 }], { duration: 120, easing: 'ease-out' })
    }
    function stop() {
      observer?.disconnect()
      animation?.cancel()
      reduced.removeEventListener('change', stop)
    }
    if (body.firstElementChild) reveal()
    else {
      observer = new MutationObserver(reveal)
      observer.observe(body, { childList: true })
    }
    reduced.addEventListener('change', stop)
    onCleanup(stop)
  }, { flush: 'post' })

  return { workspacePage, revealTab: () => { tabActivation.value++ } }
}
