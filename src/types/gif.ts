export interface FrameRect {
  left: number
  top: number
  width: number
  height: number
}

export interface GifFrame {
  index: number
  delay: number
  sourceDelay: number
  timestamp: number
  rect: FrameRect
  disposalType: number
  transparentIndex: number | null
  colorCount: number
  interlaced: boolean
  usesLocalColorTable: boolean
}

export type RendererMode = 'auto' | 'webgpu' | 'webgl2' | 'canvas2d'

export interface GifAsset {
  fileName: string
  fileSize: number
  width: number
  height: number
  duration: number
  loopCount: number | null
  version: string
  frames: GifFrame[]
}
