import type { GifAsset, GifFrame } from '../types/gif'
import {
  buildTimeline,
  effectiveDelay,
  GifCompositor,
  parseIndexedGif,
  PatchCache,
  type IndexedGif,
} from './gifCore'

export interface DecoderStats {
  buildProgress: number
  cachedFrames: number[]
  keyframes: number[]
  keyframeInterval: number
  keyframeBytes: number
  patchBytes: number
  patchBudget: number
  lastSeekCost: number
}

interface GifRuntime {
  gif: IndexedGif
  patches: PatchCache
  compositor: GifCompositor
  buildProgress: number
  buildToken: number
  buildTimer: number | null
  lastSeekCost: number
  listeners: Set<() => void>
}

const KEYFRAME_BUDGET = 64 << 20
const PATCH_BUDGET = 32 << 20
const BUILD_CHUNK_SIZE = 32
const runtimes = new WeakMap<GifAsset, GifRuntime>()

function getRuntime(asset: GifAsset) {
  const runtime = runtimes.get(asset)
  if (!runtime) throw new Error('GIF 解码资源已释放。')
  return runtime
}

function notifyStats(runtime: GifRuntime) {
  for (const listener of runtime.listeners) listener()
}

function startKeyframeBuilder(runtime: GifRuntime) {
  const token = ++runtime.buildToken
  const lastFrame = runtime.gif.frames.length - 1
  const builder = new GifCompositor(runtime.gif, runtime.patches, {
    forceInterval: runtime.compositor.keyframeInterval,
    sharedKeyframes: runtime.compositor.keyframes,
  })
  let target = 0

  runtime.buildProgress = lastFrame === 0 ? 1 : 0

  const buildChunk = () => {
    if (runtime.buildToken !== token) return

    target = Math.min(target + BUILD_CHUNK_SIZE, lastFrame)
    const done = builder.stepTo(target)
    runtime.buildProgress = lastFrame === 0 ? 1 : target / lastFrame
    notifyStats(runtime)

    if (!done) {
      runtime.buildTimer = window.setTimeout(buildChunk, 0)
    } else {
      runtime.buildTimer = null
    }
  }

  runtime.buildTimer = window.setTimeout(buildChunk, 0)
}

function indexedPixelsToBitmap(
  gif: IndexedGif,
  index: number,
  pixels: Uint8Array,
) {
  const frame = gif.frames[index]
  const rgba = new Uint8ClampedArray(frame.width * frame.height * 4)

  for (let pixelIndex = 0; pixelIndex < pixels.length; pixelIndex += 1) {
    const colorIndex = pixels[pixelIndex]
    if (colorIndex === frame.transparentIndex) continue

    const paletteOffset = colorIndex * 3
    const targetOffset = pixelIndex * 4
    rgba[targetOffset] = frame.palette[paletteOffset] ?? 0
    rgba[targetOffset + 1] = frame.palette[paletteOffset + 1] ?? 0
    rgba[targetOffset + 2] = frame.palette[paletteOffset + 2] ?? 0
    rgba[targetOffset + 3] = 255
  }

  return createImageBitmap(new ImageData(rgba, frame.width, frame.height))
}

export async function getComposedBitmap(asset: GifAsset, index: number) {
  const runtime = getRuntime(asset)
  runtime.lastSeekCost = runtime.compositor.seek(index)
  const pixels = runtime.compositor.canvas.slice()
  notifyStats(runtime)
  return createImageBitmap(new ImageData(pixels, asset.width, asset.height))
}

export function getRawBitmap(asset: GifAsset, index: number) {
  const runtime = getRuntime(asset)
  const pixels = runtime.patches.get(index)
  runtime.lastSeekCost = 0
  notifyStats(runtime)
  return indexedPixelsToBitmap(runtime.gif, index, pixels)
}

export function getDecoderStats(asset: GifAsset): DecoderStats {
  const runtime = getRuntime(asset)
  return {
    buildProgress: runtime.buildProgress,
    cachedFrames: Array.from(runtime.patches.map.keys()),
    keyframes: Array.from(runtime.compositor.keyframes.keys()),
    keyframeInterval: runtime.compositor.keyframeInterval,
    keyframeBytes: runtime.compositor.keyframeBytes(),
    patchBytes: runtime.patches.bytes,
    patchBudget: runtime.patches.budget,
    lastSeekCost: runtime.lastSeekCost,
  }
}

export function subscribeDecoderStats(asset: GifAsset, listener: () => void) {
  const runtime = getRuntime(asset)
  runtime.listeners.add(listener)
  return () => runtime.listeners.delete(listener)
}

export async function decodeGif(
  file: File,
  onProgress?: (value: number) => void,
): Promise<GifAsset> {
  const buffer = await file.arrayBuffer()
  onProgress?.(0.15)
  const gif = parseIndexedGif(buffer)
  const timeline = buildTimeline(gif)
  const frames: GifFrame[] = gif.frames.map((frame, index) => ({
    index,
    delay: effectiveDelay(frame.delayCs),
    sourceDelay: frame.delayCs * 10,
    timestamp: timeline.start[index],
    rect: {
      left: frame.left,
      top: frame.top,
      width: frame.width,
      height: frame.height,
    },
    disposalType: frame.disposal,
    transparentIndex: frame.transparentIndex >= 0 ? frame.transparentIndex : null,
    colorCount: Math.floor(frame.palette.length / 3),
    interlaced: frame.interlaced,
    usesLocalColorTable: frame.localPalette,
  }))
  onProgress?.(0.85)

  const asset: GifAsset = {
    fileName: file.name || 'clipboard.gif',
    fileSize: file.size,
    width: gif.width,
    height: gif.height,
    duration: timeline.duration,
    loopCount: gif.loopCount,
    version: gif.version,
    frames,
  }
  const patches = new PatchCache(gif, PATCH_BUDGET)
  const runtime: GifRuntime = {
    gif,
    patches,
    compositor: new GifCompositor(gif, patches, {
      keyframeBudget: KEYFRAME_BUDGET,
    }),
    buildProgress: 0,
    buildToken: 0,
    buildTimer: null,
    lastSeekCost: 0,
    listeners: new Set(),
  }

  runtimes.set(asset, runtime)
  onProgress?.(1)
  startKeyframeBuilder(runtime)
  return asset
}

export function disposeGif(asset: GifAsset | null) {
  if (!asset) return

  const runtime = runtimes.get(asset)
  if (!runtime) return

  runtime.buildToken += 1
  if (runtime.buildTimer !== null) window.clearTimeout(runtime.buildTimer)
  runtime.patches.clear()
  runtime.compositor.keyframes.clear()
  runtime.listeners.clear()
  runtimes.delete(asset)
}
