<template>
  <AppModal
    :model-value="modelValue"
    :close-on-back="false"
    width="xl"
    :title="title"
    :subtitle="subtitle"
    @update:model-value="closeModal"
  >
    <div class="flex flex-col gap-3.5">
      <section v-if="confirmation" ref="confirmationRef" aria-labelledby="upload-confirmation-heading" :aria-busy="confirmationBusy">
        <Card class="gap-3 p-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 id="upload-confirmation-heading" class="flex items-center gap-2 text-sm font-semibold">
              <FileWarning class="size-4" aria-hidden="true" />
              {{ confirmationHeading }}
            </h3>
            <Badge :variant="confirmationBusy ? 'info' : 'warning'" aria-live="polite">
              {{ confirmation.confirming ? '正在创建审核任务…' : confirmation.discarding ? '正在释放压缩包…' : confirmation.canContinue ? '待确认' : '需重新上传' }}
            </Badge>
          </div>
          <p class="text-sm leading-6">{{ confirmationLead }}</p>
          <p v-if="confirmation.incremental" class="text-sm text-muted-foreground">本次已申请智能增量复审，实际复用情况见本轮报告。</p>

          <Item variant="muted" size="sm" class="flex-nowrap">
            <FileArchive class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <ItemContent class="min-w-0">
              <ItemTitle class="line-clamp-none break-all">{{ confirmation.fileName }}</ItemTitle>
              <ItemDescription>已收到的压缩包 · {{ formatBytes(confirmation.fileSize) }} · 已暂存</ItemDescription>
            </ItemContent>
          </Item>

          <!-- 目录与文件名均保留，方便区分不同目录下的同名文件。 -->
          <div v-if="legacyPathRows.length" class="overflow-hidden rounded-md border border-border">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted px-3 py-2 text-xs font-medium">
              <span>相对路径（目录 / 文件名）</span>
              <span class="tabular-nums">共 {{ legacyPathRows.length }} 个</span>
            </div>
            <ul class="max-h-52 divide-y divide-border overflow-y-auto" tabindex="0" aria-label="旧版 Office 文件相对路径">
              <li v-for="row in legacyPathRows" :key="row.key" class="flex items-start gap-2 px-3 py-2">
                <FileText class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <p class="min-w-0 flex-1 font-mono text-xs leading-5 break-all" :title="row.dir + row.name">
                  <span v-if="row.dir" class="text-muted-foreground">{{ row.dir }}</span><span class="font-semibold">{{ row.name }}</span>
                </p>
              </li>
            </ul>
          </div>

          <Alert v-if="confirmation.error" variant="destructive">
            <TriangleAlert aria-hidden="true" />
            <p ref="confirmationErrorRef" class="min-w-0 break-words">
              {{ confirmation.error }}
              <span v-if="confirmation.contactConflict" class="block">请点“修改后重新上传”取消本次待确认上传，重新选择失效的负责人后再提交。</span>
            </p>
          </Alert>
          <div class="space-y-1 text-xs leading-5 text-muted-foreground">
            <p v-if="confirmation.contactConflict">取消将释放服务端暂存的压缩包。{{ confirmation.restored ? '请重新选择压缩包和负责人。' : '本地文件和其余有效负责人将保留。' }}</p>
            <p v-else>修改后重新上传会释放当前压缩包，保留系统与审核类别设置，可直接重新选包。</p>
            <p v-if="mode === 'new' && confirmation.restored && confirmation.canContinue">继续预审沿用本次上传时填写的负责人。</p>
          </div>
        </Card>
      </section>

      <Card v-if="mode === 'new'" as="section" class="gap-3 p-4">
        <Field :data-invalid="Boolean(nameError)">
          <FieldLabel for="upload-system-name">系统名称</FieldLabel>
          <InputGroup>
            <InputGroupInput
              id="upload-system-name"
              v-model="systemName"
              type="text"
              maxlength="200"
              placeholder="请输入系统名称"
              :aria-invalid="Boolean(nameError)"
              :aria-describedby="nameError ? 'upload-name-hint upload-name-error' : 'upload-name-hint'"
              :disabled="formLocked"
            />
            <InputGroupAddon>
              <Building2 aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupAddon v-if="checkingName" align="inline-end" role="status" class="text-xs">正在检查同名系统</InputGroupAddon>
          </InputGroup>
          <FieldDescription id="upload-name-hint">按填写的名称登记，压缩包目录中的名称不会覆盖它。</FieldDescription>
          <FieldError v-if="nameError" id="upload-name-error">{{ nameError }}</FieldError>
        </Field>

        <Alert v-if="candidates.length" variant="warning" role="group" aria-labelledby="upload-conflict-title" class="gap-2">
          <AlertTitle id="upload-conflict-title">已存在同名系统</AlertTitle>
          <AlertDescription class="text-current">选择归入已有系统作为新一轮，或修改上方名称后新建。再次选择可取消。</AlertDescription>
          <ToggleGroup
            type="single"
            orientation="vertical"
            variant="outline"
            :spacing="2"
            :model-value="selectedCandidate?.id ?? null"
            :disabled="formLocked"
            aria-labelledby="upload-conflict-title"
            class="w-full min-w-0"
            @update:model-value="selectCandidate"
          >
            <ToggleGroupItem
              v-for="candidate in candidates"
              :key="candidate.id"
              :value="candidate.id"
              class="h-auto min-w-0 justify-between gap-2 bg-card p-3 text-left whitespace-normal text-foreground data-[state=on]:border-primary data-[state=on]:bg-primary/5"
            >
              <span class="min-w-0 break-all">
                <span class="block font-semibold">归入「{{ candidate.display_name || candidate.system_name }}」</span>
                <span class="mt-0.5 block text-xs text-muted-foreground">{{ candidateSubtitle(candidate) }}</span>
              </span>
              <Check v-if="selectedCandidate?.id === candidate.id" class="text-primary" aria-hidden="true" />
            </ToggleGroupItem>
          </ToggleGroup>
          <p v-if="selectedCandidate" class="text-xs leading-5">
            将作为该系统的新一轮审核，保留负责人与历史。下方审核类别决定本轮材料的规则。
          </p>
        </Alert>
      </Card>

      <Card as="section" class="gap-3 p-4">
        <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 id="upload-domain-title" class="text-sm font-semibold">{{ mode === 'recheck' ? '复审材料域' : '材料审核类别' }}</h3>
          <span class="text-xs text-muted-foreground">{{ targetSystem ? '已登记材料域：' + registeredDomains : '必选，决定审核规则与清单路径' }}</span>
        </div>
        <RadioGroup
          v-model="domain"
          :disabled="formLocked"
          aria-labelledby="upload-domain-title"
          aria-describedby="upload-domain-hint"
          class="gap-2 sm:grid-cols-2 xl:grid-cols-4"
        >
          <Label v-for="option in domainOptions" :key="option.value" class="upload-choice">
            <RadioGroupItem :value="option.value" :disabled="!domainSelectable(option.value)" class="mt-0.5" />
            <span class="flex min-w-0 flex-col items-start gap-1 leading-5">
              <span class="font-semibold">{{ option.label }}</span>
              <span class="text-xs text-muted-foreground">{{ option.affiliation }}</span>
              <Badge v-if="domainAction(option.value)" :variant="domainHasRuns(option.value) || !domainSelectable(option.value) ? 'neutral' : 'info'">
                {{ domainAction(option.value) }}
              </Badge>
            </span>
          </Label>
        </RadioGroup>
        <p id="upload-domain-hint" class="text-xs leading-5 text-muted-foreground">{{ domainHint }}</p>
        <Alert v-if="changedTarget && !confirmation" variant="warning" class="gap-2">
          <AlertTitle>{{ domainCategoryLabel(domain) }} 的审核基准已变化</AlertTitle>
          <AlertDescription v-if="!basisCurrent">未能核对最新轮次。请关闭弹窗，刷新系统后再试。</AlertDescription>
          <AlertDescription v-else-if="!basisEligible">最新轮次没有可复审的未通过项，请返回系统查看。</AlertDescription>
          <template v-else>
            <AlertDescription class="text-current">
              当前为{{ changedTarget.runNo ? '第 ' + changedTarget.runNo + ' 轮' : '审核记录 ID ' + changedTarget.base }}<span v-if="Number.isInteger(changedTarget.failed)">，未通过 {{ changedTarget.failed }} 项</span>。请核对材料后重新提交。
            </AlertDescription>
            <Label class="leading-5">
              <Checkbox v-model="basisAccepted" :disabled="formLocked" />
              {{ effectiveMode === 'recheck' ? '确认只复审新轮次的未通过项' : '确认以新轮次为基准审核完整材料包' }}
            </Label>
          </template>
        </Alert>
        <div v-if="domain" class="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <p class="min-w-0 flex-1 basis-64 text-xs leading-5">
            <span class="block font-medium">{{ mode === 'recheck' ? '复审范围以本域未通过项为准' : WORKBOOK_LABELS[domain] }}</span>
            <span class="text-muted-foreground">模板目录{{ DIRECTORY_EXAMPLES[domain] }}</span>
          </p>
          <Button type="button" variant="outline" size="sm" :disabled="formLocked" @click="emit('open-templates', domain)">
            <Download data-icon="inline-start" />下载本域模板
          </Button>
        </div>
      </Card>

      <Card v-if="showMaterialAction" as="section" class="gap-3 p-4">
        <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 id="upload-action-title" class="text-sm font-semibold">操作方式</h3>
          <span class="text-xs text-muted-foreground">{{ domainCategoryLabel(domain) }} 尚无可审核历史</span>
        </div>
        <RadioGroup
          :model-value="materialAction"
          :disabled="formLocked"
          aria-labelledby="upload-action-title"
          class="gap-2 sm:grid-cols-2"
          @update:model-value="setMaterialAction"
        >
          <Label class="upload-choice">
            <RadioGroupItem value="add_domain" class="mt-0.5" />
            <span class="leading-5">
              新增域材料
              <span class="mt-1 block text-xs leading-5 text-muted-foreground">
                保留 {{ registeredDomainValues.length ? registeredDomains : '现有材料域' }}，新增 {{ domainCategoryLabel(domain) }}
              </span>
            </span>
          </Label>
          <Label v-if="canSwitch" class="upload-choice upload-switch">
            <RadioGroupItem value="switch_domain" class="mt-0.5" />
            <span class="leading-5">
              切换域
              <span class="mt-1 block text-xs leading-5 text-muted-foreground">
                用 {{ domainCategoryLabel(domain) }} 替换一个现有域，并删除被替换域的历史
              </span>
            </span>
          </Label>
        </RadioGroup>

        <Alert v-if="isSwitch" variant="destructive" role="group" aria-labelledby="upload-source-title" class="gap-3">
          <AlertTitle id="upload-source-title">选择被替换的源域</AlertTitle>
          <RadioGroup
            :model-value="sourceDomain"
            :disabled="formLocked"
            aria-labelledby="upload-source-title"
            class="gap-2 sm:grid-cols-2"
            @update:model-value="chooseSource"
          >
            <Label v-for="source in switchSourceOptions" :key="source" class="upload-choice upload-switch">
              <RadioGroupItem :value="source" class="mt-0.5" />
              <span class="leading-5">
                {{ domainCategoryLabel(source) }}
                <span class="mt-1 block text-xs text-muted-foreground">审核记录 ID {{ targetSystem?.latest_runs_by_domain?.[source] || '—' }}</span>
              </span>
            </Label>
          </RadioGroup>
          <AlertDescription id="upload-switch-warning" class="text-xs leading-5">
            切换成功后，源域的审核历史、提取数据、资产台账和本地邮件记录将被删除。其他材料域、系统名称、负责人和资产修改历史保留。已发送的邮件不能撤回。
          </AlertDescription>
          <Label class="min-h-9 cursor-pointer items-start py-2 leading-5 has-[:disabled]:cursor-not-allowed">
            <Checkbox v-model="switchAcknowledged" aria-describedby="upload-switch-warning" :disabled="formLocked || checkingName || !sourceDomain" class="mt-0.5" />
            我已知晓切换成功后源域历史将被删除，且不能恢复。
          </Label>
        </Alert>
        <p v-if="!canSwitch" class="text-xs leading-5 text-muted-foreground">该系统没有其他已登记的材料域，只能新增，不能切换。</p>
      </Card>

      <Alert v-if="notice" variant="info" role="status">
        <Info aria-hidden="true" />
        <span class="min-w-0">{{ notice }}</span>
      </Alert>

      <Card v-if="!confirmation" as="section" class="gap-3 p-4">
        <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 id="upload-file-title" class="text-sm font-semibold">材料压缩包</h3>
          <span id="upload-file-limit" class="text-xs text-muted-foreground">仅支持 .zip，单包不超过 200 MiB</span>
        </div>
        <FieldGroup v-if="canIncrement">
          <Field :data-disabled="formLocked" class="gap-1">
            <FieldLabel for="upload-incremental" class="min-h-8 cursor-pointer rounded-md max-sm:min-h-11">
              <Checkbox id="upload-incremental" v-model="incremental" :disabled="formLocked" aria-describedby="upload-incremental-hint" />
              智能增量复审
            </FieldLabel>
            <FieldDescription id="upload-incremental-hint">
              仍需上传本域完整 ZIP。仅在材料和审核依据未变时复用上轮正常通过的结果，其余项重新审核。不勾选则全部重审。
            </FieldDescription>
          </Field>
        </FieldGroup>
        <div
          role="group"
          aria-labelledby="upload-file-title"
          aria-describedby="upload-file-limit"
          class="flex flex-col items-center justify-center gap-2 rounded-md border border-dashed px-4 py-4 text-center"
          :class="dragActive ? 'border-primary bg-primary/5' : 'border-input bg-muted/50'"
          @dragenter.prevent="dragActive = !formLocked"
          @dragover.prevent="dragActive = !formLocked"
          @dragleave.prevent="dragActive = false"
          @drop.prevent="onDrop"
        >
          <UploadCloud class="size-5 text-primary" aria-hidden="true" />
          <p class="max-w-full text-sm font-medium break-all" aria-live="polite">{{ file?.name || '拖入 ZIP，或点击选择文件' }}</p>
          <p class="text-xs text-muted-foreground">{{ file ? formatBytes(file.size) : '内含 Word/Excel/PDF 架构、接口与运维材料' }}</p>
          <Button type="button" variant="outline" size="sm" :disabled="formLocked" @click="input?.click()">
            {{ file ? '更换文件' : '选择文件' }}
          </Button>
          <input ref="input" type="file" accept=".zip" class="hidden" aria-labelledby="upload-file-title" :disabled="formLocked" @change="onPick">
        </div>
      </Card>

      <!-- 暂时归入同名系统时只隐藏草稿。若用户取消归入，仍保留已填写的首批负责人。 -->
      <div v-if="mode === 'new' && !confirmation?.restored" v-show="!selectedCandidate">
        <ContactsView ref="contactsRef" title="首批负责人" :items="contacts" :loading="formLocked" @edit="editContacts" />
      </div>

      <div v-if="localError || transmitting" ref="feedbackRef" class="space-y-2">
        <Alert v-if="localError" variant="destructive">
          <TriangleAlert aria-hidden="true" />
          <AlertDescription>{{ localError }}</AlertDescription>
        </Alert>
        <Alert v-if="transmitting" variant="info" role="status" class="gap-2">
          <div class="flex items-center justify-between gap-3 font-medium">
            <span class="min-w-0 break-all">{{ uploadFileName }}</span>
            <span v-if="uploadFileSize > 0" class="shrink-0 tabular-nums">{{ progress }}%</span>
          </div>
          <Progress v-if="uploadFileSize > 0" :model-value="progress" aria-label="材料传输进度" class="bg-primary/15" />
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs leading-5">
            <span>{{ uploadStatus || '正在上传材料…' }}</span>
            <span v-if="uploadFileSize > 0" class="tabular-nums">{{ formatBytes(uploadedBytes) }} / {{ formatBytes(uploadFileSize) }}</span>
          </div>
        </Alert>
      </div>
    </div>

    <template #footer>
      <!-- 窄屏：次要操作两列并排、主操作整行居下；待确认不可继续时重新上传就是主操作。 -->
      <div class="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center sm:justify-end sm:gap-2.5">
        <div class="grid gap-2 sm:flex sm:items-center sm:gap-2.5" :class="footerStacked ? 'grid-cols-1' : 'grid-cols-1 min-[360px]:grid-cols-2'">
          <template v-if="recoveryRequired && !loading && !confirmation">
            <Button type="button" variant="outline" :disabled="preparing || checkingPrevious" @click="emit('check-previous')">
              {{ checkingPrevious ? '正在核对…' : '核对上次状态' }}
            </Button>
            <Button v-if="previousCancellable" type="button" variant="outline" :disabled="preparing || checkingPrevious" @click="emit('cancel-previous')">
              取消上次上传
            </Button>
          </template>
          <Button v-if="loading" type="button" variant="outline" class="w-full sm:w-auto" @click="emit('cancel-upload')">取消上传</Button>
          <Button type="button" variant="outline" class="w-full sm:w-auto" @click="closeModal">{{ loading ? '后台上传' : confirmation ? '稍后处理' : '取消' }}</Button>
          <!-- 待确认：可继续时它是次操作；不可继续时它是唯一出路，换成主操作样式。 -->
          <Button
            v-if="confirmation"
            type="button"
            class="w-full sm:w-auto"
            :variant="confirmation.canContinue ? 'outline' : 'default'"
            :disabled="confirmationBusy"
            @click="emit('discard-upload')"
          >
            <LoaderCircle data-icon="inline-start" v-if="confirmation.discarding" />
            {{ confirmation.discarding ? '正在取消…' : '修改后重新上传' }}
          </Button>
        </div>

        <Button
          v-if="confirmation && confirmation.canContinue"
          type="button"
          class="w-full sm:w-auto"
          :disabled="confirmationBusy"
          @click="emit('confirm-upload')"
        >
          <LoaderCircle data-icon="inline-start" v-if="confirmation.confirming" />
          {{ confirmation.confirming ? '正在确认…' : '继续预审' }}
        </Button>
        <Button
          v-else-if="!confirmation"
          type="button"
          :variant="isSwitch ? 'destructive' : 'default'"
          class="h-auto min-h-9 w-full py-2 whitespace-normal sm:w-auto"
          :disabled="!canSubmit"
          @click="submit"
        >
          <LoaderCircle data-icon="inline-start" v-if="preparing || loading" />
          {{ preparing ? '正在准备上传…' : loading ? '上传中…' : submitLabel }}
        </Button>
      </div>
    </template>
  </AppModal>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Building2, Check, FileArchive, FileText, FileWarning, Download, Info, LoaderCircle, TriangleAlert, UploadCloud } from 'lucide-vue-next'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Item, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import AppModal from '../ui/AppModal.vue'
import ContactsView from '../views/ContactsView.vue'
import { DIRECTORY_EXAMPLES, WORKBOOK_LABELS } from '../../lib/materialChecklist'
import { DOMAIN_OPTIONS, FULL_REVIEW_ACTION_LABEL, domainLabel, formatBytes as formatSize, readError, domainCategoryLabel, reviewDomainOf } from '../../lib/format'
import { fetchSystemNameConflicts } from '../../api'
import { useBeforeUnloadGuard } from '../../composables/useWorkspaceNavigation'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  mode: { type: String, default: 'new' }, // new | full | recheck
  loading: { type: Boolean, default: false },
  preparing: { type: Boolean, default: false },
  recoveryRequired: { type: Boolean, default: false },
  previousCancellable: { type: Boolean, default: false },
  checkingPrevious: { type: Boolean, default: false },
  errorMessage: { type: String, default: '' },
  changedBasis: { type: Object, default: null },
  invalidContactIds: { type: Array, default: () => [] },
  progress: { type: Number, default: 0 },
  uploadedBytes: { type: Number, default: 0 },
  uploadStatus: { type: String, default: '' },
  uploadFileName: { type: String, default: '' },
  uploadFileSize: { type: Number, default: 0 },
  // 服务端暂存的待确认会话：旧格式文件清单与确认/取消动作状态；确认或取消前不可重新选包。
  confirmation: { type: Object, default: null },
  // 待确认会话释放后的中性提示（如已取消，请重新选择压缩包）。
  notice: { type: String, default: '' },
  system: { type: Object, default: null },
  // 上次中断/失败的上传记住了目标域与操作意图，重新打开时带回来，避免用户重选。
  initialDomain: { type: String, default: '' },
  initialSystemName: { type: String, default: '' },
  initialDomainAction: { type: String, default: '' },
  initialSourceDomain: { type: String, default: '' },
})

const emit = defineEmits(['update:modelValue', 'submit-file', 'open-templates', 'cancel-upload', 'check-previous', 'cancel-previous', 'confirm-upload', 'discard-upload'])

const input = ref(null)
const confirmationRef = ref(null)
const confirmationErrorRef = ref(null)
const feedbackRef = ref(null)
const file = ref(null)
const localError = ref(props.errorMessage)
const transmitting = computed(() => props.loading && Boolean(props.uploadFileName))
const dragActive = ref(false)
const contactsRef = ref(null)
const contacts = ref([])
let contactProblem = ''
function editContacts(rows) {
  contacts.value = rows
  if (contactProblem && localError.value === contactProblem) localError.value = ''
  contactProblem = ''
}
const domain = ref('')
// 目标域不存在时的两种意图：保留现有域新增，或用目标域替换一个现有域。
const materialAction = ref('')
const sourceDomain = ref('')
const switchAcknowledged = ref(false)
const domainOptions = DOMAIN_OPTIONS
const systemName = ref('')
const candidates = ref([])
const selectedCandidate = ref(null)
const invalidSelection = computed(() => props.mode === 'new' && !selectedCandidate.value
  && contacts.value.some(row => !row.selectable))
useBeforeUnloadGuard(() => props.modelValue && !props.confirmation
  && Boolean(file.value || contacts.value.length || systemName.value !== props.initialSystemName))
const checkingName = ref(false)
const nameError = ref('')
let nameTimer = null
let nameController = null
let nameVersion = 0
const targetSystem = computed(() => props.mode === 'new' ? selectedCandidate.value : props.system)
const validating = ref(false)
const formLocked = computed(() => validating.value || props.loading || props.preparing || props.recoveryRequired || Boolean(props.confirmation))

// 待确认会话的确认/取消进行中：按钮防重入，头部徽章同步给出短暂反馈。
const confirmationBusy = computed(() => Boolean(props.confirmation?.confirming || props.confirmation?.discarding))
// 不可继续时只剩一个动作：窄屏就不再并排两列，免得把主操作压成半宽。
const footerStacked = computed(() => Boolean(props.confirmation) && !props.confirmation.canContinue)

// ZIP 内相对路径拆成目录与文件名：目录保持完整、文件名加重，长路径换行不截断。
function splitRelativePath(value) {
  const path = String(value || '')
  const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  if (index < 0) return { dir: '', name: path }
  return { dir: path.slice(0, index + 1), name: path.slice(index + 1) }
}

const legacyPathRows = computed(() => (props.confirmation?.legacyOfficeFiles || [])
  .map((path, index) => ({ key: `${index}:${path}`, ...splitRelativePath(path) })))

const confirmationHeading = computed(() => {
  if (!props.confirmation) return ''
  if (props.confirmation.contactConflict) return '需要重新选择负责人'
  if (props.confirmation.basisConflict) return '需要重新核对审核范围'
  if (props.confirmation.fileMissing) return '暂存的压缩包已不可用'
  if (!props.confirmation.canContinue) return '需要修改压缩包'
  const count = legacyPathRows.value.length
  return count ? `发现 ${count} 个旧版 Office 文件` : '确认预审范围'
})

const confirmationLead = computed(() => {
  if (!props.confirmation) return ''
  if (props.confirmation.contactConflict) return '负责人名单已变化，暂存的上传仍使用原名单版本，无法继续预审。'
  if (props.confirmation.basisConflict) return '暂存的压缩包与当前轮次不匹配，请点“修改后重新上传”，核对目标系统和材料域后再提交。'
  if (props.confirmation.fileMissing) return '请点“修改后重新上传”释放本次会话，再重新选择压缩包。'
  return props.confirmation.canContinue
    ? '继续预审会跳过下列文件，用其余材料创建审核任务。原压缩包保留归档。'
    : '跳过下列旧版文件后，压缩包内没有可预审的材料。'
})

const title = computed(() => ({
  new: '投递新系统材料',
  full: FULL_REVIEW_ACTION_LABEL,
  recheck: '提交整改材料复审',
}[props.mode] || '投递材料'))

const subtitle = computed(() => {
  const name = props.system?.display_name || props.system?.system_name || '当前系统'
  if (props.confirmation) return props.mode === 'new' ? '' : name
  if (props.mode === 'new') return '填写系统名称并选择审核类别；同名时可归入已有系统成为新一轮，或修改名称后新建。'
  if (props.mode === 'recheck') return `${name}：只复审所选材料域上一轮未通过项，已通过项沿用该域上一轮结果。`
  return `${name}：上传所选材料域的完整 ZIP，审核结果另存为该域的新轮次。`
})

// 选中同名系统后，本次实际就是「已有系统的完整审核」。
const effectiveMode = computed(() => (selectedCandidate.value ? 'full' : props.mode))

// 对照目标系统当前已登记的材料域，区分更新、新增和显式替换。
const registeredDomains = computed(() => {
  const domains = targetSystem.value?.review_domains
  return Array.isArray(domains) && domains.length ? domains.map(domainCategoryLabel).join('、') : '暂无'
})

// 该材料域是否已有轮次：由后端给的域→最新轮次映射判断，也是提交时取基准的依据。
function domainHasRuns(value) {
  return Boolean(targetSystem.value?.latest_runs_by_domain?.[value])
}

// 系统当前登记的具体材料域；切换的源域只能从这里选，不能是「全部域」。
const registeredDomainValues = computed(() => {
  const domains = targetSystem.value?.review_domains
  return Array.isArray(domains) ? domains.filter((value) => value && value !== 'all') : []
})

const domainExists = computed(() => Boolean(domain.value && domainHasRuns(domain.value)))

const switchSourceOptions = computed(() => registeredDomainValues.value.filter((value) => value !== domain.value && domainHasRuns(value)))

// 目标域必须尚不存在，且系统里至少还有一个可替换的源域。
const canSwitch = computed(() => effectiveMode.value === 'full'
  && Boolean(targetSystem.value)
  && Boolean(domain.value)
  && !domainExists.value
  && switchSourceOptions.value.length > 0)

const showMaterialAction = computed(() => effectiveMode.value === 'full'
  && Boolean(targetSystem.value)
  && Boolean(domain.value)
  && !domainExists.value)

const isSwitch = computed(() => materialAction.value === 'switch_domain')
const switchReady = computed(() => !isSwitch.value
  || (Boolean(sourceDomain.value) && switchAcknowledged.value))
const basisAccepted = ref(false)
const targetBase = computed(() => targetSystem.value?.latest_runs_by_domain?.[domain.value] ?? null)
const incremental = ref(false)
const canIncrement = computed(() => effectiveMode.value === 'full' && Boolean(targetSystem.value?.id && domainExists.value))
// 同名候选复查会返回新对象。只在系统、域或基准真正变化时撤销本次选择。
watch([effectiveMode, () => targetSystem.value?.id, domain, targetBase], () => { incremental.value = false }, { flush: 'sync' })
const changedTarget = computed(() => props.changedBasis?.id && props.changedBasis.id === targetSystem.value?.id
  && props.changedBasis.domain === domain.value ? props.changedBasis : null)
const basisCurrent = computed(() => changedTarget.value?.base && changedTarget.value.base === targetBase.value)
const basisEligible = computed(() => effectiveMode.value !== 'recheck'
  || (changedTarget.value?.status === 'failed' && changedTarget.value.failed !== 0))
watch([changedTarget, targetBase], () => { basisAccepted.value = false }, { flush: 'sync' })
const basisReady = computed(() => !changedTarget.value || (basisCurrent.value && basisEligible.value && basisAccepted.value))
const canSubmit = computed(() => file.value && !formLocked.value && !checkingName.value
  && switchReady.value && basisReady.value && !invalidSelection.value)

// 同名候选行的副标题：域与类型用集合字段展示，多域时补上材料域个数。
function candidateSubtitle(candidate) {
  const count = Array.isArray(candidate.review_domains) ? candidate.review_domains.length : 0
  const domains = count > 1 ? ` · ${count} 个材料域` : ''
  return `${domainLabel(candidate)}${domains} · 最新第 ${candidate.latest_run_no || 0} 轮`
}

// 复审必须有基准，所以没有轮次的域不能选。
function domainSelectable(value) {
  return effectiveMode.value !== 'recheck' || domainHasRuns(value)
}

function domainAction(value) {
  if (!targetSystem.value) return ''
  if (effectiveMode.value === 'recheck') return domainHasRuns(value) ? '可复审' : '无轮次，不可复审'
  if (domainHasRuns(value)) return '更新已有域'
  return registeredDomainValues.value.some((item) => item !== value) ? '可新增或切换' : '新增材料域'
}

const submitLabel = computed(() => {
  const mode = effectiveMode.value
  if (mode === 'recheck') {
    return domain.value ? `开始复审 ${domainCategoryLabel(domain.value)}` : '开始复审'
  }
  if (isSwitch.value) {
    return sourceDomain.value
      ? `切换 ${domainCategoryLabel(sourceDomain.value)} → ${domainCategoryLabel(domain.value)} 并上传`
      : '切换域并上传'
  }
  if (mode === 'full' && domain.value) {
    if (canIncrement.value && incremental.value) return `更新 ${domainCategoryLabel(domain.value)}（智能增量复审）`
    return domainHasRuns(domain.value)
      ? `更新 ${domainCategoryLabel(domain.value)}（重新完整审核）`
      : `新增 ${domainCategoryLabel(domain.value)} 材料`
  }
  return { new: '开始完整审核', full: FULL_REVIEW_ACTION_LABEL, recheck: '开始复审' }[mode] || '提交'
})

const domainHint = computed(() => {
  const option = domainOptions.find((item) => item.value === domain.value)
  if (!option) return '请选择材料对应的审核域；选错会被判定为材料类型不匹配，不会生成新的审核轮次。'
  if (effectiveMode.value === 'recheck') {
    return domainHasRuns(domain.value)
      ? `只复审 ${domainCategoryLabel(domain.value)} 上一轮未通过项，已通过项沿用该域上一轮结果；其他材料域的历史不受影响。`
      : `该系统还没有 ${domainCategoryLabel(domain.value)} 的审核轮次，无法复审；请先上传该类别完整材料执行一次完整审核。`
  }
  if (targetSystem.value && domain.value) {
    if (domainHasRuns(domain.value)) {
      return `本次为 ${domainCategoryLabel(domain.value)} 的更新：需上传该材料域的完整材料，报告保存后追加为该域新的轮次，其他材料域的历史不受影响。目标域已有审核历史，只能更新，不能切换；如需替换现有域，请选择一个还不存在的目标域。${option.hint}`
    }
    if (canSwitch.value) {
      return `${domainCategoryLabel(domain.value)} 目前没有审核历史：可以保留现有材料域并新增，也可以选择一个现有域切换为 ${domainCategoryLabel(domain.value)}。切换会删除被替换源域的历史，其他域不受影响。${option.hint}`
    }
    return `本次为新增材料域：${domainCategoryLabel(domain.value)} 目前没有审核历史，需上传该类别完整材料；报告保存后该系统同时拥有多个材料域。${option.hint}`
  }
  return option.hint
})

watch(
  () => props.modelValue,
  (open) => {
    if (!open) {
      nameVersion += 1
      clearTimeout(nameTimer)
      nameController?.abort()
      checkingName.value = false
      return
    }
    if (!props.loading && !props.confirmation) resetForm()
  },
)

function prefersReducedMotion() {
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches)
}

watch(() => props.confirmation, async (value, previous) => {
  const entered = value?.id && value.id !== previous?.id
  if (entered && value.restored) resetForm()
  if (!value && previous) {
    if (!previous.contactConflict || previous.restored) file.value = null
    switchAcknowledged.value = false
    if (input.value) input.value.value = ''
    syncMaterialAction()
    if (props.mode === 'new' && systemName.value.trim()) checkName()
  }
  if (entered) {
    await nextTick()
    confirmationRef.value?.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  }
})

// 确认/取消失败时把原因带回视野：按钮只会短暂变成处理中，错误提示留在决定卡里。
watch(() => props.confirmation?.error, async (error, previous) => {
  if (!error || error === previous) return
  await nextTick()
  confirmationErrorRef.value?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
})

function resetForm() {
  basisAccepted.value = false
  incremental.value = false
  file.value = null
  contactProblem = ''
  localError.value = props.errorMessage
  dragActive.value = false
  contacts.value = []
  const unchangedName = systemName.value === props.initialSystemName
  systemName.value = props.initialSystemName
  candidates.value = []
  selectedCandidate.value = null
  nameError.value = ''
  materialAction.value = ''
  sourceDomain.value = ''
  switchAcknowledged.value = false
  const preferred = reviewDomainOf(props.initialDomain || (props.mode !== 'new' ? props.system?.review_domain || props.system?.domain : ''))
  domain.value = preferred
  if (!props.confirmation && props.mode === 'recheck' && !domainHasRuns(preferred)) {
    domain.value = domainOptions.find((option) => domainHasRuns(option.value))?.value || ''
  }
  applyInitialAction()
  syncMaterialAction()
  if (unchangedName && !props.confirmation && props.mode === 'new' && systemName.value.trim()) checkName()
}

watch(systemName, () => {
  selectedCandidate.value = null
  candidates.value = []
  nameError.value = ''
  nameVersion += 1
  clearTimeout(nameTimer)
  nameController?.abort()
  checkingName.value = false
  if (!props.confirmation && props.mode === 'new' && systemName.value.trim()) {
    checkingName.value = true
    nameTimer = setTimeout(checkName, 350)
  }
})

// 选中的目标域或归入的系统变化后，重新判断本次是更新、新增还是切换。
watch([domain, targetSystem, effectiveMode], () => {
  if (props.loading) return
  syncMaterialAction()
})

// 确认只对当前目标系统、目标域、源域及源轮次有效。同名复查返回相同记录时保留确认。
watch([
  domain,
  sourceDomain,
  () => targetSystem.value?.id,
  () => targetSystem.value?.latest_runs_by_domain?.[sourceDomain.value],
], () => { switchAcknowledged.value = false }, { flush: 'sync' })

watch(() => props.invalidContactIds, ids => {
  if (props.mode !== 'new' || !ids.length) return
  const invalid = new Set(ids)
  contacts.value = contacts.value.map(row => invalid.has(row.address_book_contact_id)
    ? { ...row, selectable: false } : row)
})

// 服务端或本地的投递错误对应本次选择，修改后清除。未选到有效文件时保留 ZIP 错误。
watch(() => props.errorMessage, (message) => {
  localError.value = message
  if (message && invalidSelection.value) contactProblem = message
  if (!message || !(isSwitch.value || changedTarget.value)) return
  if (isSwitch.value) switchAcknowledged.value = false
  // 从工作台归入同名系统时，候选独立于详情页的系统快照，提交失败后需复查源轮次。
  if (props.mode === 'new' && selectedCandidate.value) checkName()
})
watch(switchAcknowledged, (checked) => {
  if (checked && file.value) localError.value = ''
})
watch([systemName, domain, () => selectedCandidate.value?.id, materialAction, sourceDomain], () => {
  if (file.value && !formLocked.value) localError.value = ''
})
watch([localError, transmitting], () => {
  feedbackRef.value?.scrollIntoView({ block: 'nearest' })
}, { flush: 'post' })

async function checkName() {
  clearTimeout(nameTimer)
  nameController?.abort()
  const version = ++nameVersion
  const name = systemName.value.trim()
  if (!name || !props.modelValue) return false
  const controller = new AbortController()
  nameController = controller
  checkingName.value = true
  nameError.value = ''
  try {
    const result = await fetchSystemNameConflicts(name, controller.signal)
    if (version !== nameVersion) return false
    candidates.value = result.items || []
    selectedCandidate.value = candidates.value.find((item) => item.id === selectedCandidate.value?.id) || null
    return true
  } catch (error) {
    if (version === nameVersion && !controller.signal.aborted) nameError.value = readError(error, '同名系统查询失败，请重试。')
    return false
  } finally {
    if (version === nameVersion) checkingName.value = false
  }
}

onBeforeUnmount(() => {
  clearTimeout(nameTimer)
  nameController?.abort()
})

// 服务端单包上限（backend/config.py 的 REVIEW_MAX_UPLOAD_BYTES 默认值）。
const MAX_UPLOAD_BYTES = 200 * 1024 * 1024

// 再点一次已选中的同名系统即取消选择，回到「新建」分支，避免选中后无法反悔。
function selectCandidate(id) {
  selectedCandidate.value = candidates.value.find((item) => item.id === id) || null
}

function setMaterialAction(value) {
  if (value === 'switch_domain' && !canSwitch.value) return
  materialAction.value = value
  if (value !== 'switch_domain') {
    sourceDomain.value = ''
    switchAcknowledged.value = false
  }
}

function chooseSource(value) {
  if (!switchSourceOptions.value.includes(value)) return
  sourceDomain.value = value
}

// 目标域或目标系统变化后，把操作意图收敛到当前允许的选项：
// 已有域只能更新；不存在的域默认新增，只有显式选择且仍有可替换源域时才保留切换。
function syncMaterialAction() {
  if (effectiveMode.value !== 'full' || !targetSystem.value || !domain.value) {
    materialAction.value = ''
    sourceDomain.value = ''
    switchAcknowledged.value = false
    return
  }
  if (domainHasRuns(domain.value)) {
    materialAction.value = 'update_domain'
    sourceDomain.value = ''
    switchAcknowledged.value = false
    return
  }
  if (materialAction.value !== 'switch_domain') materialAction.value = 'add_domain'
  if (materialAction.value === 'switch_domain' && !canSwitch.value) {
    materialAction.value = 'add_domain'
    switchAcknowledged.value = false
  }
  if (materialAction.value !== 'switch_domain') {
    sourceDomain.value = ''
    switchAcknowledged.value = false
  } else if (sourceDomain.value && !switchSourceOptions.value.includes(sourceDomain.value)) {
    sourceDomain.value = ''
    switchAcknowledged.value = false
  }
}

// 恢复上次上传或失败任务时带回原来的意图；目标域已变化就退回安全默认值。
function applyInitialAction() {
  if (effectiveMode.value !== 'full' || !targetSystem.value || !domain.value) return
  if (props.initialDomainAction === 'switch_domain' && !domainHasRuns(domain.value)) {
    materialAction.value = 'switch_domain'
    if (props.initialSourceDomain && switchSourceOptions.value.includes(props.initialSourceDomain)) {
      sourceDomain.value = props.initialSourceDomain
    }
  } else if (props.initialDomainAction === 'add_domain' && !domainHasRuns(domain.value)) {
    materialAction.value = 'add_domain'
  } else if (props.initialDomainAction === 'update_domain' && domainHasRuns(domain.value)) {
    materialAction.value = 'update_domain'
  }
}

function accept(value) {
  if (formLocked.value) return
  localError.value = ''
  if (!value) return
  if (!value.name.toLowerCase().endsWith('.zip')) {
    localError.value = '仅支持 .zip 格式的压缩包。'
    file.value = null
    return
  }
  if (value.size <= 0) {
    localError.value = '文件为空，请重新选择。'
    file.value = null
    return
  }
  // 与后端 config.py 的 REVIEW_MAX_UPLOAD_BYTES 默认值一致（200 MiB）：
  // 超限直接拦下，省掉一次 200 MiB 白传和 413；服务端仍会强制校验。
  if (value.size > MAX_UPLOAD_BYTES) {
    localError.value = `压缩包 ${formatSize(value.size)} 超过 200 MiB 上限，请拆分或压缩后重新选择。`
    file.value = null
    return
  }
  file.value = value
}

function onPick(event) {
  accept(event.target.files?.[0])
  // 由 file 保存本次文件，允许选择同一个已修正的 ZIP 再触发 change。
  event.target.value = ''
}

function onDrop(event) {
  dragActive.value = false
  accept(event.dataTransfer?.files?.[0])
}

async function submit() {
  if (!canSubmit.value) return
  localError.value = ''
  if (props.mode === 'new') {
    if (!systemName.value.trim()) {
      localError.value = '请填写系统名称。'
      return
    }
    const selectedId = selectedCandidate.value?.id
    const previousBase = targetBase.value
    const previousAction = materialAction.value
    validating.value = true
    try {
      if (!await checkName() || !props.modelValue) return
    } finally {
      validating.value = false
    }
    if (selectedId && !selectedCandidate.value) {
      localError.value = '已有系统的名称或状态已更新，请重新确认目标系统。'
      return
    }
    if (selectedId && previousAction !== materialAction.value) {
      localError.value = '目标系统的材料域已变化，请重新确认操作方式。'
      return
    }
    if (selectedId && (previousBase !== targetBase.value || !basisReady.value)) {
      localError.value = '目标系统的最新轮次已变化，请核对后重新提交。'
      return
    }
    if (candidates.value.length && !selectedCandidate.value) {
      localError.value = '请选择归入已有系统，或修改名称后新建。'
      return
    }
  }
  if (!domain.value) {
    localError.value = '请选择材料对应的审核类别。'
    return
  }
  if (effectiveMode.value === 'recheck' && !domainHasRuns(domain.value)) {
    localError.value = `该系统还没有 ${domainCategoryLabel(domain.value)} 的审核轮次，无法复审，请先执行一次完整审核。`
    return
  }
  // 只有已有系统的完整审核需要显式操作意图：更新、新增，或切换并替换源域。
  let domainAction = ''
  let submittedSourceDomain = ''
  if (effectiveMode.value === 'full' && targetSystem.value) {
    if (domainHasRuns(domain.value)) {
      domainAction = 'update_domain'
    } else if (canSwitch.value && materialAction.value === 'switch_domain') {
      if (!sourceDomain.value) {
        localError.value = '请选择被替换的源域。'
        return
      }
      if (sourceDomain.value === domain.value || !switchSourceOptions.value.includes(sourceDomain.value)) {
        localError.value = '源域已变化，请重新选择被替换的源域。'
        return
      }
      if (!switchAcknowledged.value) {
        localError.value = '请先确认已了解切换会删除源域历史。'
        return
      }
      domainAction = 'switch_domain'
      submittedSourceDomain = sourceDomain.value
    } else {
      domainAction = 'add_domain'
    }
  }
  let contactPayload = []
  if (props.mode === 'new' && !selectedCandidate.value) {
    const form = contactsRef.value
    if (!form) return
    validating.value = true
    try {
      const result = await form.validate()
      if (!props.modelValue || contactsRef.value !== form) return
      if (!result.ok) {
        contactProblem = result.message
        localError.value = contactProblem
        return
      }
      contactPayload = result.contacts
    } finally {
      validating.value = false
    }
  }
  emit('submit-file', {
    file: file.value,
    mode: effectiveMode.value,
    system: targetSystem.value,
    systemName: props.mode === 'new' && !selectedCandidate.value ? systemName.value.trim() : '',
    contacts: contactPayload,
    // 复审也带上域：提交时会用该域的最新轮次做基准，两者必然一致。
    domain: domain.value,
    domainAction,
    incremental: domainAction === 'update_domain' && incremental.value,
    sourceDomain: submittedSourceDomain,
  })
}

function closeModal() {
  emit('update:modelValue', false)
}

function formatBytes(value) {
  return Number(value) > 0 ? formatSize(value) : '0 B'
}
</script>

<style scoped>
.upload-choice {
  min-width: 0;
  cursor: pointer;
  align-items: flex-start;
  padding: 0.625rem 0.75rem;
  border: 1px solid var(--color-hair-strong);
  border-radius: var(--radius-ctl);
  background: var(--color-card);
  color: var(--color-ink);
}
.upload-choice:hover { border-color: var(--color-control); }
.upload-choice:has([aria-checked="true"]) {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}
.upload-switch:has([aria-checked="true"]) {
  border-color: var(--color-bad);
  background: var(--color-bad-soft);
  color: var(--color-bad);
}
.upload-choice:has(:disabled) {
  cursor: not-allowed;
  color: var(--color-muted);
}
</style>
