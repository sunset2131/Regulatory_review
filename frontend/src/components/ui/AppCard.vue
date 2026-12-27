<template>
  <Card as="section" class="gap-0 py-0">
    <CardHeader
      v-if="title || $slots.header || $slots.actions"
      class="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3.5"
    >
      <slot name="header">
        <div class="min-w-0">
          <CardTitle>{{ title }}</CardTitle>
          <CardDescription v-if="subtitle" class="mt-1">{{ subtitle }}</CardDescription>
        </div>
      </slot>
      <CardAction v-if="$slots.actions" class="flex flex-wrap items-center gap-2 self-center">
        <slot name="actions" />
      </CardAction>
    </CardHeader>
    <CardContent class="min-w-0" :class="bodyClass">
      <slot />
    </CardContent>
    <CardFooter v-if="$slots.footer" class="border-t border-border px-4 py-3">
      <slot name="footer" />
    </CardFooter>
  </Card>
</template>

<script setup>
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'

defineProps({
  title: { type: String, default: '' },
  subtitle: { type: String, default: '' },
  bodyClass: { type: String, default: 'p-5' },
})
</script>
