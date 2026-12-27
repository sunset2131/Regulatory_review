import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { downloadReviewRunPdf, downloadReviewRunXlsx } from '../api'
import { readBlobError, saveBlob } from '../lib/format'

const formats = { pdf: downloadReviewRunPdf, xlsx: downloadReviewRunXlsx }

// 用户主动发起的导出可以在切换轮次后完成，文件名、错误、忙碌状态均以发起时的系统和轮次为准。
export function useReportDownloads(context, paused) {
  const key = computed(() => context.value ? context.value.systemId + '/' + context.value.runId : '')
  const pending = reactive(new Set())
  const errors = ref({})
  const downloadError = computed(() => Object.values(errors.value).filter(Boolean).join(' '))
  const downloading = computed(() => Object.fromEntries(Object.keys(formats)
    .map(format => [format, pending.has(key.value + '/' + format)])))
  let disposed = false
  watch(key, () => { errors.value = {} }, { flush: 'sync' })
  onBeforeUnmount(() => { disposed = true })

  async function downloadReport(format) {
    const source = key.value
    const token = source + '/' + format
    if (!source || !Object.hasOwn(formats, format) || pending.has(token) || paused()) return
    pending.add(token)
    delete errors.value[format]
    try {
      const { blob, filename } = await formats[format](context.value.runId)
      if (!disposed && !paused()) saveBlob(blob, filename)
    } catch (error) {
      const message = await readBlobError(error, format.toUpperCase() + ' 报告下载失败。')
      if (!disposed && !paused() && key.value === source) errors.value[format] = message
    } finally {
      pending.delete(token)
    }
  }

  return { downloadReport, downloadError, downloading }
}
