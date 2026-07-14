export interface IndexedGifFrame {
  left: number
  top: number
  width: number
  height: number
  interlaced: boolean
  palette: Uint8Array
  localPalette: boolean
  minCodeSize: number
  data: Uint8Array
  disposal: number
  transparentIndex: number
  delayCs: number
}

export interface IndexedGif {
  version: string
  width: number
  height: number
  backgroundColorIndex: number
  globalColorTable: Uint8Array | null
  frames: IndexedGifFrame[]
  loopCount: number | null
}

export interface GifTimeline {
  start: Float64Array
  duration: number
  frameAt: (time: number) => number
}

interface GraphicControl {
  disposal: number
  transparentIndex: number
  delayCs: number
}

interface CompositorOptions {
  keyframeBudget?: number
  forceInterval?: number
  sharedKeyframes?: Map<number, Uint8ClampedArray<ArrayBuffer>>
}

const GIF_TRAILER = 0x3b
const EXTENSION_INTRODUCER = 0x21
const IMAGE_SEPARATOR = 0x2c
const GRAPHIC_CONTROL_LABEL = 0xf9
const APPLICATION_LABEL = 0xff

function ensureAvailable(bytes: Uint8Array, offset: number, length: number) {
  if (offset < 0 || length < 0 || offset + length > bytes.length) {
    throw new Error('GIF 数据不完整。')
  }
}

function readUint16(bytes: Uint8Array, offset: number) {
  ensureAvailable(bytes, offset, 2)
  return bytes[offset] | (bytes[offset + 1] << 8)
}

function grayscalePalette() {
  const palette = new Uint8Array(256 * 3)
  for (let index = 0; index < 256; index += 1) {
    palette[index * 3] = index
    palette[index * 3 + 1] = index
    palette[index * 3 + 2] = index
  }
  return palette
}

function readColorTable(bytes: Uint8Array, offset: number, packed: number) {
  const length = 3 * (1 << ((packed & 0x07) + 1))
  ensureAvailable(bytes, offset, length)
  return {
    palette: bytes.slice(offset, offset + length),
    nextOffset: offset + length,
  }
}

function readSubBlocks(bytes: Uint8Array, initialOffset: number) {
  const chunks: Uint8Array[] = []
  let offset = initialOffset
  let totalLength = 0

  while (offset < bytes.length) {
    const length = bytes[offset]
    offset += 1
    if (length === 0) break
    ensureAvailable(bytes, offset, length)
    chunks.push(bytes.subarray(offset, offset + length))
    totalLength += length
    offset += length
  }

  if (offset > bytes.length) throw new Error('GIF 子数据块不完整。')

  const data = new Uint8Array(totalLength)
  let targetOffset = 0
  for (const chunk of chunks) {
    data.set(chunk, targetOffset)
    targetOffset += chunk.length
  }

  return { data, nextOffset: offset }
}

export function parseIndexedGif(buffer: ArrayBuffer): IndexedGif {
  const bytes = new Uint8Array(buffer)
  ensureAvailable(bytes, 0, 13)

  const version = String.fromCharCode(...bytes.subarray(0, 6))
  if (!/^GIF8[79]a$/.test(version)) {
    throw new Error('文件不是有效的 GIF87a 或 GIF89a 图像。')
  }

  const width = readUint16(bytes, 6)
  const height = readUint16(bytes, 8)
  if (!width || !height) throw new Error('GIF 画布尺寸无效。')

  const logicalPacked = bytes[10]
  const backgroundColorIndex = bytes[11]
  let offset = 13
  let globalColorTable: Uint8Array | null = null

  if (logicalPacked & 0x80) {
    const table = readColorTable(bytes, offset, logicalPacked)
    globalColorTable = table.palette
    offset = table.nextOffset
  }

  const fallbackPalette = grayscalePalette()
  const frames: IndexedGifFrame[] = []
  let graphicControl: GraphicControl | null = null
  let loopCount: number | null = null

  while (offset < bytes.length) {
    const block = bytes[offset]
    offset += 1

    if (block === GIF_TRAILER) break

    if (block === EXTENSION_INTRODUCER) {
      ensureAvailable(bytes, offset, 1)
      const label = bytes[offset]
      offset += 1

      if (label === GRAPHIC_CONTROL_LABEL) {
        ensureAvailable(bytes, offset, 1)
        const blockSize = bytes[offset]
        offset += 1
        ensureAvailable(bytes, offset, blockSize + 1)
        if (blockSize < 4) throw new Error('GIF 图形控制扩展无效。')

        const flags = bytes[offset]
        graphicControl = {
          disposal: (flags >> 2) & 0x07,
          transparentIndex: flags & 0x01 ? bytes[offset + 3] : -1,
          delayCs: bytes[offset + 1] | (bytes[offset + 2] << 8),
        }
        offset += blockSize
        if (bytes[offset] !== 0) throw new Error('GIF 图形控制扩展未终止。')
        offset += 1
        continue
      }

      if (label === APPLICATION_LABEL) {
        ensureAvailable(bytes, offset, 1)
        const applicationLength = bytes[offset]
        offset += 1
        ensureAvailable(bytes, offset, applicationLength)
        const applicationId = String.fromCharCode(
          ...bytes.subarray(offset, offset + applicationLength),
        )
        offset += applicationLength
        const blocks = readSubBlocks(bytes, offset)
        offset = blocks.nextOffset

        if (
          (applicationId === 'NETSCAPE2.0' || applicationId === 'ANIMEXTS1.0') &&
          blocks.data.length >= 3 &&
          blocks.data[0] === 1
        ) {
          loopCount = blocks.data[1] | (blocks.data[2] << 8)
        }
        continue
      }

      offset = readSubBlocks(bytes, offset).nextOffset
      continue
    }

    if (block !== IMAGE_SEPARATOR) {
      throw new Error('GIF 中包含无法识别的数据块。')
    }

    ensureAvailable(bytes, offset, 9)
    const left = readUint16(bytes, offset)
    const top = readUint16(bytes, offset + 2)
    const frameWidth = readUint16(bytes, offset + 4)
    const frameHeight = readUint16(bytes, offset + 6)
    const imagePacked = bytes[offset + 8]
    offset += 9

    if (!frameWidth || !frameHeight) throw new Error('GIF 帧尺寸无效。')

    let localColorTable: Uint8Array | null = null
    if (imagePacked & 0x80) {
      const table = readColorTable(bytes, offset, imagePacked)
      localColorTable = table.palette
      offset = table.nextOffset
    }

    ensureAvailable(bytes, offset, 1)
    const minCodeSize = bytes[offset]
    offset += 1
    const imageData = readSubBlocks(bytes, offset)
    offset = imageData.nextOffset

    const control = graphicControl ?? {
      disposal: 0,
      transparentIndex: -1,
      delayCs: 10,
    }
    const palette = localColorTable ?? globalColorTable ?? fallbackPalette

    frames.push({
      left,
      top,
      width: frameWidth,
      height: frameHeight,
      interlaced: Boolean(imagePacked & 0x40),
      palette,
      localPalette: Boolean(localColorTable),
      minCodeSize,
      data: imageData.data,
      disposal: control.disposal,
      transparentIndex: control.transparentIndex,
      delayCs: control.delayCs,
    })
    graphicControl = null
  }

  if (!frames.length) throw new Error('GIF 中没有图像帧。')

  return {
    version,
    width,
    height,
    backgroundColorIndex,
    globalColorTable,
    frames,
    loopCount,
  }
}

export function lzwDecode(
  minCodeSize: number,
  data: Uint8Array,
  outputLength: number,
) {
  const output = new Uint8Array(outputLength)
  const clearCode = 1 << minCodeSize
  const endCode = clearCode + 1
  const prefix = new Int32Array(4096)
  const suffix = new Uint8Array(4096)
  const stack = new Uint8Array(4097)
  let codeSize = minCodeSize + 1
  let codeMask = (1 << codeSize) - 1
  let available = endCode + 1
  let previousCode = -1
  let first = 0
  let stackSize = 0
  let bits = 0
  let accumulator = 0
  let outputOffset = 0

  for (const byte of data) {
    accumulator |= byte << bits
    bits += 8

    while (bits >= codeSize) {
      let code = accumulator & codeMask
      accumulator >>>= codeSize
      bits -= codeSize

      if (code === clearCode) {
        codeSize = minCodeSize + 1
        codeMask = (1 << codeSize) - 1
        available = endCode + 1
        previousCode = -1
        continue
      }
      if (code === endCode) return output

      if (previousCode === -1) {
        if (code >= clearCode) return output
        output[outputOffset] = code
        outputOffset += 1
        first = code
        previousCode = code
        continue
      }

      const inputCode = code
      if (code === available) {
        stack[stackSize] = first
        stackSize += 1
        code = previousCode
      } else if (code > available) {
        return output
      }

      while (code >= clearCode) {
        stack[stackSize] = suffix[code]
        stackSize += 1
        code = prefix[code]
      }

      first = code
      stack[stackSize] = code
      stackSize += 1

      if (available < 4096) {
        prefix[available] = previousCode
        suffix[available] = first
        available += 1
        if (available === 1 << codeSize && available < 4096) {
          codeSize += 1
          codeMask = (1 << codeSize) - 1
        }
      }

      previousCode = inputCode
      while (stackSize > 0) {
        stackSize -= 1
        output[outputOffset] = stack[stackSize]
        outputOffset += 1
        if (outputOffset >= outputLength) return output
      }
    }
  }

  return output
}

export function deinterlace(pixels: Uint8Array, width: number, height: number) {
  const output = new Uint8Array(pixels.length)
  const starts = [0, 4, 2, 1]
  const steps = [8, 8, 4, 2]
  let sourceRow = 0

  for (let pass = 0; pass < 4; pass += 1) {
    for (let row = starts[pass]; row < height; row += steps[pass]) {
      const sourceOffset = sourceRow * width
      output.set(pixels.subarray(sourceOffset, sourceOffset + width), row * width)
      sourceRow += 1
    }
  }

  return output
}

export class PatchCache {
  readonly map = new Map<number, Uint8Array>()
  readonly budget: number
  bytes = 0

  constructor(
    private readonly gif: IndexedGif,
    budgetBytes: number,
  ) {
    this.budget = Math.max(1, budgetBytes)
  }

  get(index: number) {
    const cached = this.map.get(index)
    if (cached) {
      this.map.delete(index)
      this.map.set(index, cached)
      return cached
    }

    const frame = this.gif.frames[index]
    if (!frame) throw new Error(`GIF 帧 ${index + 1} 不存在。`)

    let pixels = lzwDecode(
      frame.minCodeSize,
      frame.data,
      frame.width * frame.height,
    )
    if (frame.interlaced) {
      pixels = deinterlace(pixels, frame.width, frame.height)
    }

    this.map.set(index, pixels)
    this.bytes += pixels.byteLength

    while (this.bytes > this.budget && this.map.size > 1) {
      const oldest = this.map.entries().next().value as
        | [number, Uint8Array]
        | undefined
      if (!oldest) break
      this.map.delete(oldest[0])
      this.bytes -= oldest[1].byteLength
    }

    return pixels
  }

  clear() {
    this.map.clear()
    this.bytes = 0
  }
}

export class GifCompositor {
  readonly canvas: Uint8ClampedArray<ArrayBuffer>
  readonly keyframes: Map<number, Uint8ClampedArray<ArrayBuffer>>
  readonly keyframeInterval: number
  private position = -1
  private backup: Uint8ClampedArray<ArrayBuffer> | null = null

  constructor(
    private readonly gif: IndexedGif,
    private readonly patches: PatchCache,
    options: CompositorOptions = {},
  ) {
    this.canvas = new Uint8ClampedArray(gif.width * gif.height * 4)
    const frameBytes = this.canvas.byteLength
    const keyframeCapacity = Math.max(
      1,
      Math.floor((options.keyframeBudget ?? 64 << 20) / frameBytes),
    )
    this.keyframeInterval =
      options.forceInterval ??
      Math.max(1, Math.ceil(gif.frames.length / keyframeCapacity))
    this.keyframes = options.sharedKeyframes ?? new Map()
  }

  keyframeBytes() {
    return this.keyframes.size * this.canvas.byteLength
  }

  private copyFrameRect(frame: IndexedGifFrame) {
    const copyWidth = Math.max(0, Math.min(frame.width, this.gif.width - frame.left))
    const copyHeight = Math.max(0, Math.min(frame.height, this.gif.height - frame.top))
    const output = new Uint8ClampedArray(copyWidth * copyHeight * 4)

    for (let row = 0; row < copyHeight; row += 1) {
      const sourceStart = ((frame.top + row) * this.gif.width + frame.left) * 4
      const sourceEnd = sourceStart + copyWidth * 4
      output.set(this.canvas.subarray(sourceStart, sourceEnd), row * copyWidth * 4)
    }

    return output
  }

  private applyDisposal(index: number) {
    const frame = this.gif.frames[index]
    const copyWidth = Math.max(0, Math.min(frame.width, this.gif.width - frame.left))
    const copyHeight = Math.max(0, Math.min(frame.height, this.gif.height - frame.top))

    if (frame.disposal === 2) {
      for (let row = 0; row < copyHeight; row += 1) {
        const start = ((frame.top + row) * this.gif.width + frame.left) * 4
        this.canvas.fill(0, start, start + copyWidth * 4)
      }
    } else if (frame.disposal === 3 && this.backup) {
      for (let row = 0; row < copyHeight; row += 1) {
        const sourceStart = row * copyWidth * 4
        const targetStart = ((frame.top + row) * this.gif.width + frame.left) * 4
        this.canvas.set(
          this.backup.subarray(sourceStart, sourceStart + copyWidth * 4),
          targetStart,
        )
      }
    }

    this.backup = null
  }

  private drawPatch(index: number) {
    const frame = this.gif.frames[index]
    const pixels = this.patches.get(index)
    const drawWidth = Math.max(0, Math.min(frame.width, this.gif.width - frame.left))
    const drawHeight = Math.max(0, Math.min(frame.height, this.gif.height - frame.top))

    for (let row = 0; row < drawHeight; row += 1) {
      let source = row * frame.width
      let target = ((frame.top + row) * this.gif.width + frame.left) * 4

      for (let column = 0; column < drawWidth; column += 1) {
        const colorIndex = pixels[source]
        if (colorIndex !== frame.transparentIndex) {
          const paletteOffset = colorIndex * 3
          this.canvas[target] = frame.palette[paletteOffset] ?? 0
          this.canvas[target + 1] = frame.palette[paletteOffset + 1] ?? 0
          this.canvas[target + 2] = frame.palette[paletteOffset + 2] ?? 0
          this.canvas[target + 3] = 255
        }
        source += 1
        target += 4
      }
    }
  }

  private step() {
    const index = this.position + 1
    if (this.position >= 0) this.applyDisposal(this.position)

    if (
      index > 0 &&
      index % this.keyframeInterval === 0 &&
      !this.keyframes.has(index)
    ) {
      this.keyframes.set(index, this.canvas.slice())
    }

    const frame = this.gif.frames[index]
    if (frame.disposal === 3) this.backup = this.copyFrameRect(frame)
    this.drawPatch(index)
    this.position = index
  }

  private seed(index: number) {
    const snapshot = this.keyframes.get(index)
    if (snapshot) this.canvas.set(snapshot)
    else this.canvas.fill(0)

    this.backup = null
    const frame = this.gif.frames[index]
    if (frame.disposal === 3) this.backup = this.copyFrameRect(frame)
    this.drawPatch(index)
    this.position = index
  }

  seek(index: number) {
    if (index < 0 || index >= this.gif.frames.length) {
      throw new Error(`GIF 帧 ${index + 1} 不存在。`)
    }
    if (index === this.position) return 0

    let nearestKeyframe = 0
    for (const keyframe of this.keyframes.keys()) {
      if (keyframe <= index && keyframe > nearestKeyframe) nearestKeyframe = keyframe
    }

    let steps: number
    if (
      this.position >= 0 &&
      this.position < index &&
      this.position >= nearestKeyframe - 1
    ) {
      steps = index - this.position
    } else {
      this.seed(nearestKeyframe)
      steps = index - nearestKeyframe
    }

    while (this.position < index) this.step()
    return steps
  }

  stepTo(limit: number) {
    if (this.position < 0) this.seed(0)
    const target = Math.min(limit, this.gif.frames.length - 1)
    while (this.position < target) this.step()
    return this.position >= this.gif.frames.length - 1
  }
}

export function effectiveDelay(delayCs: number) {
  return delayCs < 2 ? 100 : delayCs * 10
}

export function buildTimeline(gif: IndexedGif): GifTimeline {
  const start = new Float64Array(gif.frames.length + 1)
  for (let index = 0; index < gif.frames.length; index += 1) {
    start[index + 1] = start[index] + effectiveDelay(gif.frames[index].delayCs)
  }

  return {
    start,
    duration: start[gif.frames.length],
    frameAt(time: number) {
      let low = 0
      let high = gif.frames.length - 1

      while (low < high) {
        const middle = (low + high + 1) >> 1
        if (start[middle] <= time) low = middle
        else high = middle - 1
      }

      return low
    },
  }
}
