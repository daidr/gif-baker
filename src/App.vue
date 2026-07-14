<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import {
  CircleAlert,
  Images,
  LoaderCircle,
  MonitorPlay,
  RefreshCw,
} from 'lucide-vue-next'
import DropZone from './components/DropZone.vue'
import FrameInspector from './components/FrameInspector.vue'
import GifPlayer from './components/GifPlayer.vue'
import { useGifPlayer } from './composables/useGifPlayer'
import type { GifAsset } from './types/gif'
import {
  decodeGif,
  disposeGif,
  getComposedBitmap,
  getRawBitmap,
} from './utils/gifDecoder'

type ActiveView = 'player' | 'frames'

const asset = shallowRef<GifAsset | null>(null)
const activeView = ref<ActiveView>('player')
const isLoading = ref(false)
const loadProgress = ref(0)
const errorMessage = ref('')
const showSingleFrame = ref(false)

const player = useGifPlayer(asset)
const loadPercent = computed(() => Math.round(loadProgress.value * 100))

async function loadFile(file: File) {
  if (isLoading.value) return

  errorMessage.value = ''
  isLoading.value = true
  loadProgress.value = 0

  try {
    const nextAsset = await decodeGif(file, (progress) => {
      loadProgress.value = progress
    })
    disposeGif(asset.value)
    asset.value = nextAsset
    activeView.value = 'player'
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : 'GIF 解析失败。'
  } finally {
    isLoading.value = false
  }
}

function handlePaste(event: ClipboardEvent) {
  const file = Array.from(event.clipboardData?.files ?? []).find(
    (item) => item.type === 'image/gif' || item.name.toLowerCase().endsWith('.gif'),
  )
  if (file) {
    event.preventDefault()
    void loadFile(file)
  }
}

function selectFrame(index: number) {
  player.goToFrame(index)
  activeView.value = 'player'
}

function triggerDownload(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function downloadCurrentFrame() {
  if (!asset.value || !player.currentFrame.value) return

  const canvas = document.createElement('canvas')
  canvas.width = asset.value.width
  canvas.height = asset.value.height
  const context = canvas.getContext('2d')
  if (!context) return

  if (!showSingleFrame.value) {
    const bitmap = await getComposedBitmap(asset.value, player.currentFrameIndex.value)
    context.drawImage(bitmap, 0, 0)
    bitmap.close()
  } else {
    const frame = player.currentFrame.value
    const bitmap = await getRawBitmap(asset.value, player.currentFrameIndex.value)
    context.drawImage(bitmap, frame.rect.left, frame.rect.top)
    bitmap.close()
  }
  canvas.toBlob((blob) => {
    if (!blob || !asset.value) return
    const baseName = asset.value.fileName.replace(/\.gif$/i, '')
    triggerDownload(blob, `${baseName}-frame-${player.currentFrameIndex.value + 1}.png`)
  }, 'image/png')
}

function exportMetadata() {
  if (!asset.value) return

  const metadata = {
    fileName: asset.value.fileName,
    fileSize: asset.value.fileSize,
    format: asset.value.version,
    width: asset.value.width,
    height: asset.value.height,
    duration: asset.value.duration,
    loopCount: asset.value.loopCount,
    frameCount: asset.value.frames.length,
    frames: asset.value.frames,
  }
  const blob = new Blob([JSON.stringify(metadata, null, 2)], {
    type: 'application/json',
  })
  triggerDownload(blob, `${asset.value.fileName.replace(/\.gif$/i, '')}-metadata.json`)
}

onMounted(() => window.addEventListener('paste', handlePaste))
onBeforeUnmount(() => {
  window.removeEventListener('paste', handlePaste)
  disposeGif(asset.value)
})
</script>

<template>
  <div class="app-shell">
    <header class="topbar">
      <div class="brand">GIFBaker</div>
    </header>

    <main class="app-main" :class="{ 'empty-main': !asset }">
      <template v-if="!asset">
        <DropZone @select="loadFile" />
      </template>

      <template v-else>
        <section class="file-bar">
          <div class="file-identity">
            <div>
              <strong :title="asset.fileName">{{ asset.fileName }}</strong>
              <span>{{ asset.width }} × {{ asset.height }} · {{ asset.frames.length }} 帧</span>
            </div>
          </div>
          <label class="replace-button">
            <RefreshCw :size="15" />
            更换文件
            <input
              class="visually-hidden"
              type="file"
              accept="image/gif,.gif"
              @change="loadFile(($event.target as HTMLInputElement).files?.[0]!)"
            />
          </label>
        </section>

        <nav class="view-tabs" aria-label="视图切换">
          <button
            type="button"
            :class="{ active: activeView === 'player' }"
            @click="activeView = 'player'"
          >
            <MonitorPlay :size="17" />
            播放器
          </button>
          <button
            type="button"
            :class="{ active: activeView === 'frames' }"
            @click="activeView = 'frames'"
          >
            <Images :size="17" />
            全部帧
            <span class="tab-count">{{ asset.frames.length }}</span>
          </button>
          <label v-if="activeView === 'frames'" class="checkbox-control">
            <input v-model="showSingleFrame" type="checkbox" />
            <span>显示单帧图像</span>
          </label>
        </nav>

        <GifPlayer
          v-if="activeView === 'player'"
          :asset="asset"
          :current-frame-index="player.currentFrameIndex.value"
          :current-time="player.currentTime.value"
          :is-playing="player.isPlaying.value"
          :is-looping="player.isLooping.value"
          :speed="player.speed.value"
          :show-single-frame="showSingleFrame"
          @toggle-playback="player.togglePlayback"
          @scrub-start="player.beginScrub"
          @scrub-end="player.endScrub"
          @seek="player.seek"
          @step="player.stepFrame"
          @first="player.goToFrame(0)"
          @last="player.goToFrame(asset.frames.length - 1)"
          @update-looping="player.isLooping.value = $event"
          @update-speed="player.speed.value = $event"
          @update-show-single-frame="showSingleFrame = $event"
          @download="downloadCurrentFrame"
        />

        <FrameInspector
          v-else
          :asset="asset"
          :selected-frame="player.currentFrameIndex.value"
          :show-single-frame="showSingleFrame"
          @select="selectFrame"
          @export-metadata="exportMetadata"
        />
      </template>
    </main>

    <div v-if="isLoading" class="loading-overlay" role="status" aria-live="polite">
      <div class="loading-dialog">
        <LoaderCircle class="spin" :size="24" />
        <div>
          <strong>正在解析 GIF</strong>
          <span>{{ loadPercent }}%</span>
        </div>
        <div class="loading-track">
          <span :style="{ width: `${loadPercent}%` }"></span>
        </div>
      </div>
    </div>

    <div v-if="errorMessage" class="error-toast" role="alert">
      <CircleAlert :size="18" />
      <span>{{ errorMessage }}</span>
      <button type="button" aria-label="关闭" @click="errorMessage = ''">×</button>
    </div>
  </div>
</template>
