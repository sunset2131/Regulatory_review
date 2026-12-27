import { ref } from 'vue'

// Reka Primitive 返回组件实例，文本控件返回 DOM。调用方可在表单报错或弹窗返回时操作实际控件。
export function useControlRef() {
  const control = ref(null)
  const element = () => control.value?.$el ?? control.value
  return {
    control,
    methods: {
      element,
      focus: options => element()?.focus(options),
      select: () => element()?.select?.(),
      reportValidity: () => element()?.reportValidity?.(),
      getBoundingClientRect: () => element()?.getBoundingClientRect(),
    },
  }
}
