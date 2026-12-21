<template>
  <section class="settings-card text-[13px] text-slate-700" aria-labelledby="handoff-title" :aria-busy="busy">
    <header class="settings-card__head">
      <div class="flex min-w-0 items-start gap-3">
        <div class="settings-card__icon"><Link2 :size="16" /></div>
        <div>
          <h2 id="handoff-title" class="text-base font-bold text-slate-900">资产平台联动</h2>
          <p class="mt-1 text-xs text-slate-500">只读提供通过审核的清单。资产平台预览并确认后才会入库。</p>
        </div>
      </div>
      <div class="flex flex-wrap gap-2">
        <button class="settings-soft-btn" type="button" :disabled="busy" @click="refresh">
          <RefreshCw :size="14" />{{ dirty ? '放弃修改' : '刷新状态' }}
        </button>
        <button class="settings-primary-btn" type="submit" form="handoff-form" :disabled="busy || !dirty">
          <Save :size="14" />保存设置
        </button>
      </div>
    </header>
    <p v-if="error" ref="alert" role="alert" tabindex="-1" class="mb-4 rounded-lg bg-rose-50 p-3 text-rose-800">{{ error }}</p>
    <p v-if="notice" role="status" class="mb-4 rounded-lg bg-emerald-50 p-3 text-emerald-800">{{ notice }}</p>
    <p v-if="!saved && busy" role="status">正在读取联动设置…</p>
    <form v-if="saved" id="handoff-form" @submit.prevent="submit">
      <fieldset :disabled="busy" class="min-w-0 space-y-5">
        <div class="rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <label class="flex items-center gap-2 font-semibold">
              <input v-model="form.enabled" type="checkbox" role="switch">启用资产平台联动
            </label>
            <span class="app-pill" :class="saved.enabled ? 'app-pill--ok' : 'app-pill--muted'">
              {{ saved.enabled ? '已启用' : '已停用' }}
            </span>
          </div>
          <p class="mt-2 text-xs leading-5 text-slate-600">
            <template v-if="last">
              最近访问 · {{ new Date(last.at).toLocaleString('zh-CN', { hour12: false }) }} · {{ last.ip }} ·
              {{ last.status < 300 ? '成功' : '失败' }}（{{ last.status }}）{{ last.version === saved.version ? '' : ' · 上一版配置' }}
            </template>
            <template v-else>暂无专用令牌验证通过的访问记录</template>
          </p>
        </div>
        <div>
          <label for="handoff-token" class="font-semibold">交接专用令牌（Token）</label>
          <div class="mt-2 flex flex-wrap gap-2">
            <input id="handoff-token" ref="tokenInput" v-model="form.token" type="password" autocomplete="new-password"
              class="handoff-text min-w-0 flex-1 basis-52" maxlength="4096" aria-describedby="token-help"
              :placeholder="saved.token_configured ? '已配置，留空保留原令牌' : '生成或粘贴至少 32 位独立令牌'">
            <button type="button" class="settings-soft-btn" @click="generate">
              <KeyRound :size="14" />{{ saved.token_configured || form.token ? '重新生成' : '生成令牌' }}
            </button>
            <button type="button" class="settings-soft-btn" :disabled="!form.token" @click="copyToken">
              <Copy :size="14" />复制
            </button>
          </div>
          <p id="token-help" class="mt-1.5 text-xs leading-5 text-slate-500">保存前请复制到资产平台。保存后无法查看，新令牌生效时旧令牌立即失效。</p>
        </div>
        <div>
          <label for="handoff-networks" class="font-semibold">允许访问的服务器 IP 或网段</label>
          <textarea id="handoff-networks" v-model="form.networks" rows="2" class="handoff-text mt-2 w-full resize-y"
            placeholder="填写资产平台后端出口 IP，例如 192.168.1.20。多个地址用逗号或换行分隔。" />
          <label class="mt-2 flex items-center gap-2">
            <input v-model="form.allow_http" type="checkbox" role="switch">允许内网 HTTP 访问
          </label>
          <p v-if="form.allow_http" role="status" class="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
            HTTP 会明文传输令牌和资产数据。仅允许可信内网使用，此选项不会更改服务器监听协议。
          </p>
        </div>
        <fieldset class="border-t border-slate-100 pt-3">
          <legend class="pr-3 font-semibold">授权系统</legend>
          <div class="flex flex-wrap gap-5">
            <label><input v-model="form.all_systems" type="radio" :value="true"> 全部系统（含后续新增）</label>
            <label><input v-model="form.all_systems" type="radio" :value="false"> 指定系统</label>
          </div>
          <div v-if="!form.all_systems" class="mt-3 rounded-lg border border-slate-200 p-3">
            <input v-model="search" type="search" class="handoff-text w-full" aria-label="查找授权系统" placeholder="搜索系统名称或编号">
            <div class="mt-2 grid max-h-48 gap-2 overflow-auto sm:grid-cols-2">
              <label v-for="item in choices" :key="item.id" class="flex items-center gap-2 break-all">
                <input v-model="form.system_ids" type="checkbox" :value="item.id">{{ item.name }} · #{{ item.id }}
              </label>
              <span v-if="!choices.length">没有匹配的系统</span>
            </div>
          </div>
        </fieldset>
        <fieldset v-for="group in options" :key="group.key">
          <legend class="mb-2 font-semibold">{{ group.label }}</legend>
          <div class="flex flex-wrap gap-x-5 gap-y-2">
            <label v-for="[value, label] in group.items" :key="value" class="flex items-center gap-2">
              <input v-model="form[group.key]" type="checkbox" :value="value">{{ label }}
            </label>
          </div>
        </fieldset>
        <div class="border-t border-slate-100 pt-4">
          <label class="flex items-center gap-2 font-semibold">
            <input v-model="form.allow_source" type="checkbox" role="switch">允许下载源工作簿
          </label>
          <p class="mt-1.5 text-xs text-slate-500">敏感文件仍受保护。关闭后仅提供已授权的结构化数据和脱敏副本。</p>
        </div>
      </fieldset>
    </form>
  </section>
</template>

<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Copy, KeyRound, Link2, RefreshCw, Save } from 'lucide-vue-next'
import { assetHandoffSettings as api } from '../../api/index.js'

const emit = defineEmits(['dirty', 'pending', 'enabled'])
const options = [
  { key: 'domains', label: '材料域', items: ['B', 'M', 'S', 'S-OS'].map((v) => [v, v]) },
  { key: 'kinds', label: '清单类型', items: [['assets', '系统资产表'], ['devices', '交维设备清单'], ['interfaces', '接口清单'], ['k8s', '容器清单']] },
]
const saved = ref(null)
const form = ref({})
const initial = ref('')
const busy = ref(false)
const error = ref('')
const notice = ref('')
const search = ref('')
const alert = ref(null)
const tokenInput = ref(null)
const dirty = computed(() => !!saved.value && (Boolean(form.value.token) || snapshot() !== initial.value))
const last = computed(() => saved.value?.last_access)
const choices = computed(() => {
  const term = search.value.trim().toLowerCase()
  return saved.value.systems.filter(({ name, id }) => name.toLowerCase().includes(term) || String(id).includes(term))
})
watch(dirty, value => emit('dirty', value), { flush: 'sync' })
watch(busy, value => emit('pending', value), { flush: 'sync' })
watch(form, () => { notice.value = '' }, { deep: true, flush: 'sync' })

function snapshot() {
  return JSON.stringify({ ...form.value, token: undefined })
}

function load(data) {
  const { enabled, allow_http, allow_source, cidrs, all_systems, system_ids, domains, kinds, version } = data
  form.value = { enabled, allow_http, allow_source, networks: cidrs.join('\n'), all_systems,
    system_ids: [...system_ids], domains: [...domains], kinds: [...kinds], version, token: '' }
  initial.value = snapshot()
  saved.value = data
  search.value = ''
  emit('enabled', enabled)
}

async function run(action) {
  if (busy.value) return
  busy.value = true
  notice.value = error.value = ''
  try {
    await action()
  } catch (e) {
    error.value = e.response?.data?.detail?.message || '操作失败，请确认网络和管理员登录状态后重试。'
    await nextTick()
    alert.value?.focus()
  } finally {
    busy.value = false
  }
}

function refresh() {
  if (dirty.value && !window.confirm('放弃未保存的权限和令牌，重新读取设置？')) return
  return run(async () => load(await api.read()))
}
function generate() {
  if (form.value.token && !window.confirm('替换尚未保存的令牌？')) return
  return run(async () => {
    form.value.token = await api.generate()
    notice.value = '新令牌尚未生效，请先复制，再保存。'
  })
}
async function copyToken() {
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(form.value.token)
    else {
      // Intranet HTTP pages may lack Clipboard API support.
      const input = tokenInput.value
      input.type = 'text'
      try {
        input.select()
        if (!document.execCommand('copy')) throw new Error()
      } finally {
        input.type = 'password'
      }
    }
    notice.value = '已复制，请妥善保管。'
  } catch {
    error.value = '浏览器阻止复制，请允许剪贴板访问或手动向两端粘贴同一枚独立令牌。'
  }
}
function submit() {
  if (!dirty.value) return
  if (form.value.token && saved.value.token_configured && !window.confirm('保存后旧令牌立即失效。确认已复制新令牌？')) return
  return run(async () => {
    const { networks, ...payload } = form.value
    payload.cidrs = networks.split(/[\s,，]+/).filter(Boolean)
    if (payload.all_systems) payload.system_ids = []
    load(await api.save(payload))
    notice.value = '联动设置已保存，新的访问请求立即生效。'
  })
}
onMounted(refresh)
</script>

<style scoped>
.handoff-text {
  min-height: 36px;
  padding: 7px 11px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
  color: #0f172a;
}
input, label { accent-color: #2563eb; }
input:focus-visible, textarea:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
input[type="checkbox"], input[type="radio"] { width: 16px; height: 16px; vertical-align: middle; }
</style>
