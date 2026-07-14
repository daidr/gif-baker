<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import type { GifAsset, RendererMode } from '../types/gif'
import { getComposedBitmap, getRawBitmap } from '../utils/gifDecoder'
import FrameCanvas from './FrameCanvas.vue'

const props = withDefaults(
  defineProps<{
    asset: GifAsset
    frameIndex: number
    showSingleFrame: boolean
    renderer?: RendererMode
    pixelated?: boolean
    label?: string
  }>(),
  {
    renderer: 'canvas2d',
    pixelated: true,
    label: 'GIF 帧',
  },
)

const bitmap = shallowRef<ImageBitmap | null>(null)
const bitmapLeft = ref(0)
const bitmapTop = ref(0)
let requestVersion = 0
let ownedBitmap: ImageBitmap | null = null
const frame = computed(() => props.asset.frames[props.frameIndex])

watch(
  () => [props.asset, props.frameIndex, props.showSingleFrame] as const,
  async () => {
    const version = ++requestVersion
    const targetFrame = frame.value
    const targetLeft = props.showSingleFrame ? targetFrame.rect.left : 0
    const targetTop = props.showSingleFrame ? targetFrame.rect.top : 0

    try {
      const nextBitmap = props.showSingleFrame
        ? await getRawBitmap(props.asset, props.frameIndex)
        : await getComposedBitmap(props.asset, props.frameIndex)
      if (requestVersion === version) {
        ownedBitmap?.close()
        ownedBitmap = nextBitmap
        bitmapLeft.value = targetLeft
        bitmapTop.value = targetTop
        bitmap.value = nextBitmap
      } else {
        nextBitmap.close()
      }
    } catch (error) {
      if (requestVersion === version) console.warn(error)
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  requestVersion += 1
  ownedBitmap?.close()
})
</script>

<template>
  <FrameCanvas
    v-if="bitmap"
    :key="renderer"
    :bitmap="bitmap"
    :width="asset.width"
    :height="asset.height"
    :left="bitmapLeft"
    :top="bitmapTop"
    :label="label"
    :renderer="renderer"
    :pixelated="pixelated"
  />
</template>
