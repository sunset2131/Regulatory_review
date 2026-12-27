import { nextTick, ref } from 'vue'

// 状态只存在本次登录的导航栈中。系统可以有多条任务，定位必须使用任务 ID。
export function useTaskListNavigation(workspace) {
  const filter = ref('all')
  let anchor = null

  function mark(taskId, action) {
    anchor = { taskId, action }
  }

  function snapshot() {
    return { filter: filter.value, anchor }
  }

  function restore(state, origin) {
    filter.value = state?.filter || 'all'
    anchor = state?.anchor || null
    if (!origin || !anchor) return
    const { taskId, action } = anchor
    nextTick(() => {
      const main = workspace.value
      if (!main) return
      const row = [...main.querySelectorAll('[data-task-id]')].find(el => el.dataset.taskId === String(taskId))
      const selected = row?.querySelector('[data-task-action="' + action + '"]')
      // 已滚出最近任务范围时只定位到当前筛选，避免用户误操作另一条任务。
      const target = selected || main.querySelector('[data-task-filters] [aria-pressed="true"]')
      if (!target) return
      target.focus({ preventScroll: true })
      target.scrollIntoView({ block: 'nearest' })
    })
  }

  return { filter, mark, snapshot, restore }
}
