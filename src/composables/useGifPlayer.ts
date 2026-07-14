import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'
import type { GifAsset } from '../types/gif'

export function useGifPlayer(asset: Ref<GifAsset | null>) {
  const currentTime = ref(0)
  const isPlaying = ref(false)
  const isLooping = ref(true)
  const speed = ref(1)
  let animationFrame = 0
  let previousTick = 0
  let resumeAfterScrub = false

  const currentFrameIndex = computed(() => {
    const frames = asset.value?.frames
    if (!frames?.length) return 0

    const time = currentTime.value
    let low = 0
    let high = frames.length - 1

    while (low <= high) {
      const middle = Math.floor((low + high) / 2)
      const frame = frames[middle]
      const nextTimestamp = frames[middle + 1]?.timestamp ?? asset.value!.duration

      if (time < frame.timestamp) {
        high = middle - 1
      } else if (time >= nextTimestamp && middle < frames.length - 1) {
        low = middle + 1
      } else {
        return middle
      }
    }

    return frames.length - 1
  })

  const currentFrame = computed(
    () => asset.value?.frames[currentFrameIndex.value] ?? null,
  )

  function tick(timestamp: number) {
    if (!isPlaying.value || !asset.value) return

    if (!previousTick) previousTick = timestamp
    const elapsed = Math.min(timestamp - previousTick, 100) * speed.value
    previousTick = timestamp
    const nextTime = currentTime.value + elapsed

    if (nextTime >= asset.value.duration) {
      if (isLooping.value) {
        currentTime.value = nextTime % asset.value.duration
      } else {
        currentTime.value = Math.max(0, asset.value.duration - 0.01)
        isPlaying.value = false
        previousTick = 0
        return
      }
    } else {
      currentTime.value = nextTime
    }

    animationFrame = requestAnimationFrame(tick)
  }

  function play() {
    if (!asset.value?.frames.length || isPlaying.value) return
    if (currentTime.value >= asset.value.duration - 0.01) currentTime.value = 0
    isPlaying.value = true
    previousTick = 0
    animationFrame = requestAnimationFrame(tick)
  }

  function pause() {
    isPlaying.value = false
    previousTick = 0
    cancelAnimationFrame(animationFrame)
  }

  function togglePlayback() {
    if (isPlaying.value) pause()
    else play()
  }

  function beginScrub() {
    resumeAfterScrub = isPlaying.value
    pause()
  }

  function endScrub() {
    const shouldResume = resumeAfterScrub
    resumeAfterScrub = false
    if (shouldResume) play()
  }

  function seek(time: number) {
    const duration = asset.value?.duration ?? 0
    currentTime.value = Math.min(Math.max(0, time), Math.max(0, duration - 0.01))
    previousTick = 0
  }

  function goToFrame(index: number) {
    const frame = asset.value?.frames[index]
    if (frame) seek(frame.timestamp)
  }

  function stepFrame(direction: -1 | 1) {
    pause()
    const frameCount = asset.value?.frames.length ?? 0
    if (!frameCount) return
    goToFrame(Math.min(Math.max(currentFrameIndex.value + direction, 0), frameCount - 1))
  }

  watch(asset, () => {
    resumeAfterScrub = false
    pause()
    currentTime.value = 0
  })

  onBeforeUnmount(pause)

  return {
    currentTime,
    currentFrame,
    currentFrameIndex,
    isPlaying,
    isLooping,
    speed,
    play,
    pause,
    togglePlayback,
    beginScrub,
    endScrub,
    seek,
    goToFrame,
    stepFrame,
  }
}
