<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { RendererMode } from '../types/gif'
import { disposeFrameRenderer, drawFrame } from '../utils/frameRenderer'

const props = withDefaults(
  defineProps<{
    bitmap: ImageBitmap
    width: number
    height: number
    left?: number
    top?: number
    label?: string
    renderer?: RendererMode
    pixelated?: boolean
  }>(),
  {
    left: 0,
    top: 0,
    label: 'GIF 帧',
    renderer: 'canvas2d',
    pixelated: true,
  },
)

const canvas = ref<HTMLCanvasElement | null>(null)
const resolvedRenderer = ref('pending')
let drawVersion = 0

async function draw() {
  const target = canvas.value
  if (!target) return
  const version = ++drawVersion

  try {
    const renderer = await drawFrame(target, {
      bitmap: props.bitmap,
      width: props.width,
      height: props.height,
      left: props.left,
      top: props.top,
      renderer: props.renderer,
      pixelated: props.pixelated,
    })
    if (version === drawVersion) resolvedRenderer.value = renderer
  } catch (error) {
    if (version === drawVersion) {
      resolvedRenderer.value = 'error'
      console.warn(error)
    }
  }
}

onMounted(() => void draw())
onBeforeUnmount(() => {
  if (canvas.value) disposeFrameRenderer(canvas.value)
})
watch(
  () => [
    props.bitmap,
    props.width,
    props.height,
    props.left,
    props.top,
    props.renderer,
    props.pixelated,
  ],
  () => void draw(),
)
</script>

<template>
  <canvas
    ref="canvas"
    class="frame-canvas"
    :class="{ pixelated }"
    :width="width"
    :height="height"
    :aria-label="label"
    :data-renderer="resolvedRenderer"
    role="img"
  />
</template>
