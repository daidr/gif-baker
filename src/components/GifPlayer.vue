<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue'
import {
  ChevronFirst,
  ChevronLast,
  Cpu,
  Download,
  Gauge,
  Pause,
  Play,
  Repeat2,
  SkipBack,
  SkipForward,
} from 'lucide-vue-next'
import type { GifAsset, RendererMode } from '../types/gif'
import {
  getDecoderStats,
  subscribeDecoderStats,
  type DecoderStats,
} from '../utils/gifDecoder'
import GifFrameCanvas from './GifFrameCanvas.vue'
import GifTimeline from './GifTimeline.vue'

const props = defineProps<{
  asset: GifAsset
  currentFrameIndex: number
  currentTime: number
  isPlaying: boolean
  isLooping: boolean
  speed: number
  showSingleFrame: boolean
}>()

const emit = defineEmits<{
  togglePlayback: []
  scrubStart: []
  scrubEnd: []
  seek: [time: number]
  step: [direction: -1 | 1]
  first: []
  last: []
  updateLooping: [value: boolean]
  updateSpeed: [value: number]
  updateShowSingleFrame: [value: boolean]
  download: []
}>()

const stageElement = ref<HTMLElement | null>(null)
const stageSize = ref({ width: 0, height: 0 })
const rendererMode = ref<RendererMode>('auto')
const showFrameBounds = ref(true)
const pixelated = ref(true)
const decoderStats = shallowRef<DecoderStats | null>(null)
const webGpuSupported = Boolean(navigator.gpu)
const webGl2Supported = Boolean(document.createElement('canvas').getContext('webgl2'))
let stageObserver: ResizeObserver | null = null
let unsubscribeDecoderStats: (() => void) | null = null

const currentFrame = computed(() => props.asset.frames[props.currentFrameIndex])

const previewSize = computed(() => {
  const { width: availableWidth, height: availableHeight } = stageSize.value
  if (!availableWidth || !availableHeight) {
    return {
      width: `${props.asset.width}px`,
      height: `${props.asset.height}px`,
    }
  }

  const scale = Math.min(
    availableWidth / props.asset.width,
    availableHeight / props.asset.height,
  )

  return {
    width: `${props.asset.width * scale}px`,
    height: `${props.asset.height * scale}px`,
  }
})

const frameRegionStyle = computed(() => ({
  left: `${(currentFrame.value.rect.left / props.asset.width) * 100}%`,
  top: `${(currentFrame.value.rect.top / props.asset.height) * 100}%`,
  width: `${(currentFrame.value.rect.width / props.asset.width) * 100}%`,
  height: `${(currentFrame.value.rect.height / props.asset.height) * 100}%`,
}))

const frameSummary = computed(() => {
  const frame = currentFrame.value
  const disposal = ['未指定', '保留', '恢复背景', '恢复前帧'][frame.disposalType]
    ?? `类型 ${frame.disposalType}`
  const palette = frame.usesLocalColorTable ? '局部调色板' : '全局调色板'
  const transparency = frame.transparentIndex === null
    ? '无透明色'
    : `透明索引 ${frame.transparentIndex}`

  return [
    `延迟 ${frame.delay}ms（原始 ${frame.sourceDelay / 10}cs）`,
    `disposal ${frame.disposalType} ${disposal}`,
    `区域 (${frame.rect.left},${frame.rect.top}) ${frame.rect.width}×${frame.rect.height}`,
    frame.interlaced ? '隔行' : null,
    `${palette} ${frame.colorCount} 色`,
    transparency,
  ].filter(Boolean).join(' · ')
})

const decoderSummary = computed(() => {
  const stats = decoderStats.value
  if (!stats) return '解码状态不可用'

  const buildStatus = stats.buildProgress >= 1
    ? '关键帧已就绪'
    : `后台构建 ${Math.round(stats.buildProgress * 100)}%`

  return [
    `K=${stats.keyframeInterval}（每 ${stats.keyframeInterval} 帧一个关键帧）`,
    `关键帧 ${stats.keyframes.length} 个 / ${(stats.keyframeBytes / 1048576).toFixed(1)}MB`,
    `补丁缓存 ${(stats.patchBytes / 1048576).toFixed(1)}/${(stats.patchBudget / 1048576).toFixed(0)}MB`,
    `本次 seek 合成 ${stats.lastSeekCost} 帧`,
    buildStatus,
  ].join(' · ')
})

function refreshDecoderStats() {
  try {
    decoderStats.value = getDecoderStats(props.asset)
  } catch {
    decoderStats.value = null
  }
}

function subscribeToDecoder() {
  unsubscribeDecoderStats?.()
  unsubscribeDecoderStats = subscribeDecoderStats(props.asset, refreshDecoderStats)
  refreshDecoderStats()
}

onMounted(() => {
  if (!stageElement.value) return

  stageObserver = new ResizeObserver(([entry]) => {
    stageSize.value = {
      width: entry.contentRect.width,
      height: entry.contentRect.height,
    }
  })
  stageObserver.observe(stageElement.value)
})

onBeforeUnmount(() => {
  stageObserver?.disconnect()
  unsubscribeDecoderStats?.()
})

watch(() => props.asset, subscribeToDecoder, { immediate: true })

function formatTime(milliseconds: number) {
  const seconds = milliseconds / 1000
  const minutes = Math.floor(seconds / 60)
  return `${minutes}:${(seconds % 60).toFixed(2).padStart(5, '0')}`
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

function disposalLabel(type: number) {
  return ['未指定', '保留画面', '恢复背景', '恢复上一帧'][type] ?? `类型 ${type}`
}
</script>

<template>
  <div class="player-layout">
    <section class="player-panel" aria-label="GIF 播放器">
      <div ref="stageElement" class="stage">
        <div
          class="stage-frame checkerboard"
          :style="previewSize"
        >
          <GifFrameCanvas
            :asset="asset"
            :frame-index="currentFrameIndex"
            :show-single-frame="showSingleFrame"
            :renderer="rendererMode"
            :pixelated="pixelated"
            :label="`GIF 第 ${currentFrameIndex + 1} 帧`"
          />
          <div
            v-if="showFrameBounds"
            class="frame-region-overlay"
            :style="frameRegionStyle"
            aria-hidden="true"
          />
        </div>
        <div class="stage-badge">{{ asset.width }} × {{ asset.height }}</div>
      </div>

      <div class="timeline-panel">
        <div class="timeline-readout">
          <span>帧 {{ currentFrameIndex + 1 }} / {{ asset.frames.length }}</span>
          <span>{{ formatTime(currentTime) }} / {{ formatTime(asset.duration) }}</span>
        </div>
        <GifTimeline
          :asset="asset"
          :current-frame-index="currentFrameIndex"
          :current-time="currentTime"
          @seek="emit('seek', $event)"
          @scrub-start="emit('scrubStart')"
          @scrub-end="emit('scrubEnd')"
          @step="emit('step', $event)"
          @first="emit('first')"
          @last="emit('last')"
        />

        <div class="transport">
          <div class="transport-group">
            <button class="icon-button" type="button" title="第一帧" @click="emit('first')">
              <ChevronFirst :size="18" />
            </button>
            <button class="icon-button" type="button" title="上一帧" @click="emit('step', -1)">
              <SkipBack :size="17" />
            </button>
            <button
              class="play-button"
              type="button"
              :title="isPlaying ? '暂停' : '播放'"
              @click="emit('togglePlayback')"
            >
              <Pause v-if="isPlaying" :size="19" fill="currentColor" />
              <Play v-else :size="19" fill="currentColor" />
            </button>
            <button class="icon-button" type="button" title="下一帧" @click="emit('step', 1)">
              <SkipForward :size="17" />
            </button>
            <button class="icon-button" type="button" title="最后一帧" @click="emit('last')">
              <ChevronLast :size="18" />
            </button>
          </div>

          <div class="transport-group settings-group">
            <label class="select-control renderer-control" title="渲染器">
              <Cpu :size="16" />
              <select
                :value="rendererMode"
                aria-label="渲染器"
                @change="rendererMode = (($event.target as HTMLSelectElement).value as RendererMode)"
              >
                <option value="auto">自动</option>
                <option value="webgpu" :disabled="!webGpuSupported">WebGPU</option>
                <option value="webgl2" :disabled="!webGl2Supported">WebGL2</option>
                <option value="canvas2d">Canvas 2D</option>
              </select>
            </label>
            <label class="select-control" title="播放速度">
              <Gauge :size="16" />
              <select
                :value="speed"
                aria-label="播放速度"
                @change="emit('updateSpeed', Number(($event.target as HTMLSelectElement).value))"
              >
                <option :value="0.25">0.25×</option>
                <option :value="0.5">0.5×</option>
                <option :value="1">1×</option>
                <option :value="1.5">1.5×</option>
                <option :value="2">2×</option>
              </select>
            </label>
            <button
              class="icon-button"
              :class="{ active: isLooping }"
              type="button"
              title="循环播放"
              :aria-pressed="isLooping"
              @click="emit('updateLooping', !isLooping)"
            >
              <Repeat2 :size="17" />
            </button>
            <button class="icon-button" type="button" title="下载当前帧" @click="emit('download')">
              <Download :size="17" />
            </button>
          </div>
        </div>

        <div class="player-options">
          <label class="player-option raw-frame-option">
            <input
              type="checkbox"
              :checked="showSingleFrame"
              @change="emit(
                'updateShowSingleFrame',
                ($event.target as HTMLInputElement).checked,
              )"
            />
            <span>查看原始帧（仅本帧自身像素，不合成）</span>
          </label>
          <label class="player-option">
            <input v-model="showFrameBounds" type="checkbox" />
            <span>显示帧区域</span>
          </label>
          <label class="player-option">
            <input v-model="pixelated" type="checkbox" />
            <span>像素化缩放</span>
          </label>
        </div>

        <div class="decoder-readout" aria-live="polite">
          <div class="frame-summary">{{ frameSummary }}</div>
          <div class="decoder-summary">{{ decoderSummary }}</div>
          <div class="decoder-legend" aria-label="时间轴图例">
            <span><i class="legend-swatch keyframe"></i>关键帧快照</span>
            <span><i class="legend-swatch patch"></i>补丁已缓存（LRU）</span>
            <span><i class="legend-swatch playhead"></i>播放头</span>
          </div>
        </div>
      </div>
    </section>

    <aside class="metadata-panel" aria-label="当前帧信息">
      <div class="panel-heading">
        <span>当前帧</span>
        <strong>#{{ currentFrameIndex + 1 }}</strong>
      </div>
      <dl class="metadata-list">
        <div>
          <dt>开始时间</dt>
          <dd>{{ asset.frames[currentFrameIndex].timestamp }} ms</dd>
        </div>
        <div>
          <dt>帧时长</dt>
          <dd>{{ asset.frames[currentFrameIndex].sourceDelay }} ms</dd>
        </div>
        <div>
          <dt>帧位置</dt>
          <dd>{{ asset.frames[currentFrameIndex].rect.left }}, {{ asset.frames[currentFrameIndex].rect.top }}</dd>
        </div>
        <div>
          <dt>帧区域</dt>
          <dd>{{ asset.frames[currentFrameIndex].rect.width }} × {{ asset.frames[currentFrameIndex].rect.height }}</dd>
        </div>
        <div>
          <dt>扫描方式</dt>
          <dd>{{ asset.frames[currentFrameIndex].interlaced ? '隔行' : '顺序' }}</dd>
        </div>
        <div>
          <dt>处置方式</dt>
          <dd>{{ disposalLabel(asset.frames[currentFrameIndex].disposalType) }}</dd>
        </div>
        <div>
          <dt>透明色索引</dt>
          <dd>{{ asset.frames[currentFrameIndex].transparentIndex ?? '无' }}</dd>
        </div>
        <div>
          <dt>调色板</dt>
          <dd>
            {{ asset.frames[currentFrameIndex].usesLocalColorTable ? '局部' : '全局' }}
            · {{ asset.frames[currentFrameIndex].colorCount }} 色
          </dd>
        </div>
      </dl>

      <div class="panel-heading file-heading">
        <span>文件</span>
      </div>
      <dl class="metadata-list compact">
        <div>
          <dt>格式</dt>
          <dd>{{ asset.version }}</dd>
        </div>
        <div>
          <dt>文件大小</dt>
          <dd>{{ formatBytes(asset.fileSize) }}</dd>
        </div>
        <div>
          <dt>循环次数</dt>
          <dd>{{ asset.loopCount === 0 ? '无限' : (asset.loopCount ?? '未声明') }}</dd>
        </div>
      </dl>
    </aside>
  </div>
</template>
