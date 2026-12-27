<template>
  <Field class="min-w-0 gap-1.5" :data-invalid="error ? 'true' : undefined">
    <FieldLabel :for="control.id">
      {{ label }}<span v-if="required" aria-hidden="true" class="ml-1 text-[color:var(--color-bad)]">*</span>
    </FieldLabel>
    <slot :control="control" />
    <FieldDescription v-if="hint" :id="control.id + '-hint'">{{ hint }}</FieldDescription>
    <FieldError v-if="error" :id="control.id + '-error'">
      {{ error }}
    </FieldError>
  </Field>
</template>

<script setup>
import { computed, useId } from 'vue'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'

const props = defineProps({
  label: { type: String, required: true },
  controlId: { type: String, default: '' },
  required: { type: Boolean, default: false },
  hint: { type: String, default: '' },
  error: { type: String, default: '' },
})
const generatedId = useId()
const control = computed(() => {
  const id = props.controlId || generatedId
  const descriptions = [props.hint && id + '-hint', props.error && id + '-error']
  return {
    id,
    required: props.required,
    'aria-invalid': props.error ? 'true' : undefined,
    'aria-describedby': descriptions.filter(Boolean).join(' ') || undefined,
  }
})
</script>
