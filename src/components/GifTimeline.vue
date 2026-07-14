<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { GifAsset } from '../types/gif'
import {
  getDecoderStats,
  subscribeDecoderStats,
  type DecoderStats,
} from '../utils/gifDecoder'

const props = defineProps<{
  asset: GifAsset
  currentFrameIndex: number
  currentTime: number
}>()

const emit = defineEmits<{
  seek: [time: number]
  scrubStart: []
  scrubEnd: []
  step: [direction: -1 | 1]
  first: []
  last: []
}>()

const canvas = ref<HTMLCanvasElement | null>(null)
const statsRevision = ref(0)
const stats = shallowRef<DecoderStats | null>(null)
let resizeObserver: ResizeObserver | null = null
let unsubscribeStats: (() => void) | null = null
let dragging = false

function roundedRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
) {
  context.beginPath()
  context.moveTo(x + radius, y)
  context.arcTo(x + width, y, x + width, y + height, radius)
  context.arcTo(x + width, y + height, x, y + height, radius)
  context.arcTo(x, y + height, x, y, radius)
  context.arcTo(x, y, x + width, y, radius)
  context.closePath()
}

function draw() {
  const target = canvas.value
  const currentStats = stats.value
  if (!target || !currentStats || !props.asset.duration) return

  const context = target.getContext('2d')
  if (!context) return

  const width = target.width
  const height = target.height
  const duration = props.asset.duration
  const trackTop = height * 0.3
  const trackHeight = height * 0.4
  const radius = Math.min(trackHeight / 2, 5 * window.devicePixelRatio)

  context.clearRect(0, 0, width, height)
  context.fillStyle = '#e7e7e7'
  roundedRect(context, 0, trackTop, width, trackHeight, radius)
  context.fill()

  context.fillStyle = 'rgba(31, 107, 85, 0.28)'
  for (const frameIndex of currentStats.cachedFrames) {
    const frame = props.asset.frames[frameIndex]
    if (!frame) continue
    const start = (frame.timestamp / duration) * width
    const end = ((frame.timestamp + frame.delay) / duration) * width
    context.fillRect(start, trackTop, Math.max(end - start, 1), trackHeight)
  }

  context.fillStyle = '#43c7ad'
  for (const frameIndex of currentStats.keyframes) {
    const frame = props.asset.frames[frameIndex]
    if (!frame) continue
    const position = (frame.timestamp / duration) * width
    const tickWidth = Math.max(1.5 * window.devicePixelRatio, 1)
    context.fillRect(
      position - tickWidth / 2,
      height * 0.12,
      tickWidth,
      height * 0.76,
    )
  }

  const playhead = (props.currentTime / duration) * width
  const playheadWidth = Math.max(2 * window.devicePixelRatio, 2)
  context.fillStyle = '#f0a536'
  context.fillRect(playhead - playheadWidth / 2, 0, playheadWidth, height)
  context.beginPath()
  context.moveTo(playhead - 5 * window.devicePixelRatio, 0)
  context.lineTo(playhead + 5 * window.devicePixelRatio, 0)
  context.lineTo(playhead, 6 * window.devicePixelRatio)
  context.closePath()
  context.fill()
}

function resizeCanvas() {
  const target = canvas.value
  if (!target) return

  const ratio = window.devicePixelRatio || 1
  const width = Math.max(1, Math.round(target.clientWidth * ratio))
  const height = Math.max(1, Math.round(target.clientHeight * ratio))
  if (target.width !== width) target.width = width
  if (target.height !== height) target.height = height
  draw()
}

function refreshStats() {
  try {
    stats.value = getDecoderStats(props.asset)
    statsRevision.value += 1
  } catch {
    stats.value = null
  }
}

function subscribeToAsset() {
  unsubscribeStats?.()
  unsubscribeStats = subscribeDecoderStats(props.asset, refreshStats)
  refreshStats()
}

function seekToPointer(event: PointerEvent) {
  const target = canvas.value
  if (!target) return

  const bounds = target.getBoundingClientRect()
  const fraction = Math.min(
    0.999999,
    Math.max(0, (event.clientX - bounds.left) / bounds.width),
  )
  emit('seek', fraction * props.asset.duration)
}

function startScrub(event: PointerEvent) {
  if (event.button !== 0) return
  dragging = true
  emit('scrubStart')
  canvas.value?.setPointerCapture(event.pointerId)
  seekToPointer(event)
}

function moveScrub(event: PointerEvent) {
  if (dragging) seekToPointer(event)
}

function finishScrub() {
  if (!dragging) return
  dragging = false
  emit('scrubEnd')
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowLeft') emit('step', -1)
  else if (event.key === 'ArrowRight') emit('step', 1)
  else if (event.key === 'Home') emit('first')
  else if (event.key === 'End') emit('last')
  else return

  event.preventDefault()
}

watch(() => props.asset, subscribeToAsset)
watch(
  () => [props.currentTime, props.currentFrameIndex, statsRevision.value],
  draw,
  { flush: 'post' },
)

onMounted(() => {
  subscribeToAsset()
  if (!canvas.value) return
  resizeObserver = new ResizeObserver(resizeCanvas)
  resizeObserver.observe(canvas.value)
  resizeCanvas()
})

onBeforeUnmount(() => {
  finishScrub()
  unsubscribeStats?.()
  resizeObserver?.disconnect()
})
</script>

<template>
  <canvas
    ref="canvas"
    class="timeline-strip"
    role="slider"
    tabindex="0"
    aria-label="播放进度"
    aria-orientation="horizontal"
    aria-valuemin="1"
    :aria-valuemax="asset.frames.length"
    :aria-valuenow="currentFrameIndex + 1"
    :aria-valuetext="`第 ${currentFrameIndex + 1} 帧，共 ${asset.frames.length} 帧`"
    :data-build-progress="stats?.buildProgress ?? 0"
    @pointerdown="startScrub"
    @pointermove="moveScrub"
    @pointerup="finishScrub"
    @pointercancel="finishScrub"
    @lostpointercapture="finishScrub"
    @keydown="handleKeydown"
  />
</template>
