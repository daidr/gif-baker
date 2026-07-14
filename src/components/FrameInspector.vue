<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue'
import { Download, ExternalLink } from 'lucide-vue-next'
import type { GifAsset } from '../types/gif'
import GifFrameCanvas from './GifFrameCanvas.vue'

const props = defineProps<{
  asset: GifAsset
  selectedFrame: number
  showSingleFrame: boolean
}>()

const emit = defineEmits<{
  select: [index: number]
  exportMetadata: []
}>()

const ROW_HEIGHT = 78
const OVERSCAN = 6
const viewport = ref<HTMLElement | null>(null)
const scrollTop = ref(0)
const viewportHeight = ref(520)
let viewportObserver: ResizeObserver | null = null

const startIndex = computed(() =>
  Math.max(0, Math.floor(scrollTop.value / ROW_HEIGHT) - OVERSCAN),
)
const endIndex = computed(() =>
  Math.min(
    props.asset.frames.length,
    Math.ceil((scrollTop.value + viewportHeight.value) / ROW_HEIGHT) + OVERSCAN,
  ),
)
const visibleFrames = computed(() =>
  props.asset.frames.slice(startIndex.value, endIndex.value),
)
const totalHeight = computed(() => props.asset.frames.length * ROW_HEIGHT)

function disposalLabel(type: number) {
  return ['未指定', '保留画面', '恢复背景', '恢复上一帧'][type] ?? `类型 ${type}`
}

function formatTime(milliseconds: number) {
  return milliseconds < 1000
    ? `${milliseconds} ms`
    : `${(milliseconds / 1000).toFixed(2)} s`
}

function onScroll(event: Event) {
  scrollTop.value = (event.currentTarget as HTMLElement).scrollTop
}

onMounted(() => {
  if (!viewport.value) return
  viewportObserver = new ResizeObserver(([entry]) => {
    viewportHeight.value = entry.contentRect.height
  })
  viewportObserver.observe(viewport.value)
})

onBeforeUnmount(() => viewportObserver?.disconnect())
watch(
  () => props.asset,
  () => {
    scrollTop.value = 0
    viewport.value?.scrollTo({ top: 0 })
  },
)
</script>

<template>
  <section class="inspector" aria-label="帧检查器">
    <div class="inspector-toolbar">
      <div class="summary-metrics">
        <div>
          <span>帧数</span>
          <strong>{{ asset.frames.length }}</strong>
        </div>
        <div>
          <span>总时长</span>
          <strong>{{ (asset.duration / 1000).toFixed(2) }} s</strong>
        </div>
        <div>
          <span>平均帧率</span>
          <strong>{{ (asset.frames.length / (asset.duration / 1000)).toFixed(1) }} fps</strong>
        </div>
        <div>
          <span>画布</span>
          <strong>{{ asset.width }} × {{ asset.height }}</strong>
        </div>
      </div>
      <button class="secondary-button" type="button" @click="emit('exportMetadata')">
        <Download :size="16" />
        导出 JSON
      </button>
    </div>

    <div class="frame-table-wrap" role="table" aria-label="GIF 全部帧元数据">
      <div class="frame-grid frame-table-header" role="row">
        <div role="columnheader">帧</div>
        <div role="columnheader">预览</div>
        <div role="columnheader">开始时间</div>
        <div role="columnheader">帧时长</div>
        <div role="columnheader">位置 X, Y</div>
        <div role="columnheader">帧区域</div>
        <div role="columnheader">处置方式</div>
        <div role="columnheader">透明色</div>
        <div role="columnheader">调色板</div>
        <div role="columnheader"><span class="visually-hidden">操作</span></div>
      </div>

      <div
        ref="viewport"
        class="frame-list-viewport"
        tabindex="0"
        @scroll="onScroll"
      >
        <div class="frame-list-spacer" :style="{ height: `${totalHeight}px` }">
          <div
            v-for="frame in visibleFrames"
            :key="frame.index"
            class="frame-grid frame-row"
            :class="{ selected: frame.index === selectedFrame }"
            :style="{ transform: `translateY(${frame.index * ROW_HEIGHT}px)` }"
            role="row"
            tabindex="0"
            @click="emit('select', frame.index)"
            @keydown.enter="emit('select', frame.index)"
          >
            <div role="cell"><strong>#{{ frame.index + 1 }}</strong></div>
            <div role="cell">
              <div class="frame-thumbnail checkerboard">
                <GifFrameCanvas
                  :asset="asset"
                  :frame-index="frame.index"
                  :show-single-frame="showSingleFrame"
                  :label="`第 ${frame.index + 1} 帧预览`"
                />
              </div>
            </div>
            <div role="cell">{{ formatTime(frame.timestamp) }}</div>
            <div role="cell">{{ frame.sourceDelay }} ms</div>
            <div role="cell">{{ frame.rect.left }}, {{ frame.rect.top }}</div>
            <div role="cell">{{ frame.rect.width }} × {{ frame.rect.height }}</div>
            <div role="cell">
              <span class="disposal-tag">{{ disposalLabel(frame.disposalType) }}</span>
            </div>
            <div role="cell">{{ frame.transparentIndex ?? '—' }}</div>
            <div role="cell">
              {{ frame.usesLocalColorTable ? '局部' : '全局' }} · {{ frame.colorCount }} 色
            </div>
            <div role="cell">
              <button class="row-action" type="button" title="在播放器中查看">
                <ExternalLink :size="16" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
