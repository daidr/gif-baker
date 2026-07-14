<script setup lang="ts">
import { ref } from 'vue'
import { ClipboardPaste, FileImage, Upload } from 'lucide-vue-next'

const emit = defineEmits<{
  select: [file: File]
}>()

const input = ref<HTMLInputElement | null>(null)
const isDragging = ref(false)

function openPicker() {
  input.value?.click()
}

function selectFile(file?: File) {
  if (file) emit('select', file)
  if (input.value) input.value.value = ''
}

function onDrop(event: DragEvent) {
  isDragging.value = false
  selectFile(event.dataTransfer?.files[0])
}
</script>

<template>
  <section
    class="drop-zone"
    :class="{ 'is-dragging': isDragging }"
    @dragenter.prevent="isDragging = true"
    @dragover.prevent="isDragging = true"
    @dragleave.prevent="isDragging = false"
    @drop.prevent="onDrop"
  >
    <input
      ref="input"
      class="visually-hidden"
      type="file"
      accept="image/gif,.gif"
      @change="selectFile(($event.target as HTMLInputElement).files?.[0])"
    />
    <div class="drop-icon" aria-hidden="true">
      <FileImage :size="30" :stroke-width="1.7" />
    </div>
    <div>
      <h1>打开一个 GIF</h1>
      <p>选择、拖放或粘贴文件</p>
    </div>
    <button class="primary-button" type="button" @click="openPicker">
      <Upload :size="17" />
      选择 GIF
    </button>
    <div class="paste-hint">
      <ClipboardPaste :size="14" />
      剪贴板文件可直接粘贴
    </div>
  </section>
</template>
