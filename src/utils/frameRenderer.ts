import type { RendererMode } from '../types/gif'

interface DrawFrameOptions {
  bitmap: ImageBitmap
  width: number
  height: number
  left: number
  top: number
  renderer: RendererMode
  pixelated: boolean
}

interface WebGlState {
  gl: WebGL2RenderingContext
  program: WebGLProgram
  buffer: WebGLBuffer
  texture: WebGLTexture
}

interface WebGpuState {
  device: GPUDevice
  context: GPUCanvasContext
  pipeline: GPURenderPipeline
  nearestSampler: GPUSampler
  linearSampler: GPUSampler
  vertexBuffer: GPUBuffer
  texture: GPUTexture | null
}

const webGlStates = new WeakMap<HTMLCanvasElement, WebGlState>()
const webGpuStates = new WeakMap<HTMLCanvasElement, WebGpuState>()
let gpuDevicePromise: Promise<GPUDevice | null> | null = null

function vertexData(
  bitmap: ImageBitmap,
  width: number,
  height: number,
  left: number,
  top: number,
) {
  const x0 = (left / width) * 2 - 1
  const x1 = ((left + bitmap.width) / width) * 2 - 1
  const y0 = 1 - (top / height) * 2
  const y1 = 1 - ((top + bitmap.height) / height) * 2

  return new Float32Array([
    x0, y0, 0, 0,
    x0, y1, 0, 1,
    x1, y0, 1, 0,
    x1, y1, 1, 1,
  ])
}

function drawCanvas2d(canvas: HTMLCanvasElement, options: DrawFrameOptions) {
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D 不可用。')

  context.clearRect(0, 0, options.width, options.height)
  context.imageSmoothingEnabled = !options.pixelated
  context.drawImage(options.bitmap, options.left, options.top)
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string) {
  const shader = gl.createShader(type)
  if (!shader) throw new Error('无法创建 WebGL2 shader。')
  gl.shaderSource(shader, source)
  gl.compileShader(shader)

  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader) ?? 'WebGL2 shader 编译失败。'
    gl.deleteShader(shader)
    throw new Error(message)
  }

  return shader
}

function createWebGlState(canvas: HTMLCanvasElement): WebGlState {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: false,
    premultipliedAlpha: true,
    powerPreference: 'high-performance',
  })
  if (!gl) throw new Error('WebGL2 不可用。')

  const vertexShader = compileShader(gl, gl.VERTEX_SHADER, `#version 300 es
    layout(location = 0) in vec2 position;
    layout(location = 1) in vec2 texCoord;
    out vec2 uv;
    void main() {
      gl_Position = vec4(position, 0.0, 1.0);
      uv = texCoord;
    }
  `)
  const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, `#version 300 es
    precision mediump float;
    uniform sampler2D frameTexture;
    in vec2 uv;
    out vec4 color;
    void main() {
      color = texture(frameTexture, uv);
    }
  `)
  const program = gl.createProgram()
  if (!program) throw new Error('无法创建 WebGL2 program。')
  gl.attachShader(program, vertexShader)
  gl.attachShader(program, fragmentShader)
  gl.linkProgram(program)
  gl.deleteShader(vertexShader)
  gl.deleteShader(fragmentShader)

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) ?? 'WebGL2 program 链接失败。')
  }

  const buffer = gl.createBuffer()
  const texture = gl.createTexture()
  if (!buffer || !texture) throw new Error('无法创建 WebGL2 资源。')

  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0)
  gl.enableVertexAttribArray(1)
  gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8)
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

  return { gl, program, buffer, texture }
}

function drawWebGl2(canvas: HTMLCanvasElement, options: DrawFrameOptions) {
  let state = webGlStates.get(canvas)
  if (!state) {
    state = createWebGlState(canvas)
    webGlStates.set(canvas, state)
  }

  const { gl, program, buffer, texture } = state
  gl.viewport(0, 0, options.width, options.height)
  gl.clearColor(0, 0, 0, 0)
  gl.clear(gl.COLOR_BUFFER_BIT)
  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(
    gl.ARRAY_BUFFER,
    vertexData(
      options.bitmap,
      options.width,
      options.height,
      options.left,
      options.top,
    ),
    gl.DYNAMIC_DRAW,
  )
  gl.bindTexture(gl.TEXTURE_2D, texture)
  const filter = options.pixelated ? gl.NEAREST : gl.LINEAR
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    options.bitmap,
  )
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
}

function getGpuDevice() {
  if (!gpuDevicePromise) {
    gpuDevicePromise = (async () => {
      if (!navigator.gpu) return null
      const adapter = await navigator.gpu.requestAdapter({
        powerPreference: 'high-performance',
      })
      return adapter?.requestDevice() ?? null
    })()
  }
  return gpuDevicePromise
}

async function createWebGpuState(canvas: HTMLCanvasElement): Promise<WebGpuState> {
  const device = await getGpuDevice()
  if (!device) throw new Error('WebGPU 不可用。')

  const context = canvas.getContext('webgpu')
  if (!context) throw new Error('无法创建 WebGPU 画布。')

  const format = navigator.gpu.getPreferredCanvasFormat()
  context.configure({
    device,
    format,
    alphaMode: 'premultiplied',
  })

  const shader = device.createShaderModule({
    code: `
      struct VertexOutput {
        @builtin(position) position: vec4f,
        @location(0) uv: vec2f,
      }

      @vertex
      fn vertexMain(
        @location(0) position: vec2f,
        @location(1) uv: vec2f,
      ) -> VertexOutput {
        var output: VertexOutput;
        output.position = vec4f(position, 0.0, 1.0);
        output.uv = uv;
        return output;
      }

      @group(0) @binding(0) var frameSampler: sampler;
      @group(0) @binding(1) var frameTexture: texture_2d<f32>;

      @fragment
      fn fragmentMain(input: VertexOutput) -> @location(0) vec4f {
        return textureSample(frameTexture, frameSampler, input.uv);
      }
    `,
  })

  const pipeline = device.createRenderPipeline({
    layout: 'auto',
    vertex: {
      module: shader,
      entryPoint: 'vertexMain',
      buffers: [
        {
          arrayStride: 16,
          attributes: [
            { shaderLocation: 0, offset: 0, format: 'float32x2' },
            { shaderLocation: 1, offset: 8, format: 'float32x2' },
          ],
        },
      ],
    },
    fragment: {
      module: shader,
      entryPoint: 'fragmentMain',
      targets: [
        {
          format,
          blend: {
            color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
            alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
          },
        },
      ],
    },
    primitive: { topology: 'triangle-strip' },
  })
  const nearestSampler = device.createSampler({
    magFilter: 'nearest',
    minFilter: 'nearest',
  })
  const linearSampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
  })
  const vertexBuffer = device.createBuffer({
    size: 64,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  })

  return {
    device,
    context,
    pipeline,
    nearestSampler,
    linearSampler,
    vertexBuffer,
    texture: null,
  }
}

async function drawWebGpu(canvas: HTMLCanvasElement, options: DrawFrameOptions) {
  let state = webGpuStates.get(canvas)
  if (!state) {
    state = await createWebGpuState(canvas)
    webGpuStates.set(canvas, state)
  }

  const {
    device,
    context,
    pipeline,
    nearestSampler,
    linearSampler,
    vertexBuffer,
  } = state
  const sampler = options.pixelated ? nearestSampler : linearSampler
  const previousTexture = state.texture
  const texture = device.createTexture({
    size: [options.bitmap.width, options.bitmap.height],
    format: 'rgba8unorm',
    usage:
      GPUTextureUsage.TEXTURE_BINDING |
      GPUTextureUsage.COPY_DST |
      GPUTextureUsage.RENDER_ATTACHMENT,
  })
  state.texture = texture

  device.queue.copyExternalImageToTexture(
    { source: options.bitmap },
    { texture },
    [options.bitmap.width, options.bitmap.height],
  )
  device.queue.writeBuffer(
    vertexBuffer,
    0,
    vertexData(
      options.bitmap,
      options.width,
      options.height,
      options.left,
      options.top,
    ),
  )

  const bindGroup = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: sampler },
      { binding: 1, resource: texture.createView() },
    ],
  })
  const encoder = device.createCommandEncoder()
  const pass = encoder.beginRenderPass({
    colorAttachments: [
      {
        view: context.getCurrentTexture().createView(),
        clearValue: { r: 0, g: 0, b: 0, a: 0 },
        loadOp: 'clear',
        storeOp: 'store',
      },
    ],
  })
  pass.setPipeline(pipeline)
  pass.setBindGroup(0, bindGroup)
  pass.setVertexBuffer(0, vertexBuffer)
  pass.draw(4)
  pass.end()
  device.queue.submit([encoder.finish()])

  if (previousTexture) {
    void device.queue.onSubmittedWorkDone().then(() => previousTexture.destroy())
  }
}

export async function drawFrame(
  canvas: HTMLCanvasElement,
  options: DrawFrameOptions,
) {
  if (options.renderer === 'webgpu') {
    await drawWebGpu(canvas, options)
    return 'webgpu' as const
  }

  if (options.renderer === 'webgl2') {
    drawWebGl2(canvas, options)
    return 'webgl2' as const
  }

  if (options.renderer === 'auto') {
    try {
      drawWebGl2(canvas, options)
      return 'webgl2' as const
    } catch {
      try {
        await drawWebGpu(canvas, options)
        return 'webgpu' as const
      } catch {
        drawCanvas2d(canvas, options)
        return 'canvas2d' as const
      }
    }
  }

  drawCanvas2d(canvas, options)
  return 'canvas2d' as const
}

export function disposeFrameRenderer(canvas: HTMLCanvasElement) {
  const webGlState = webGlStates.get(canvas)
  if (webGlState) {
    webGlState.gl.deleteProgram(webGlState.program)
    webGlState.gl.deleteBuffer(webGlState.buffer)
    webGlState.gl.deleteTexture(webGlState.texture)
    webGlStates.delete(canvas)
  }

  const webGpuState = webGpuStates.get(canvas)
  if (webGpuState) {
    webGpuState.texture?.destroy()
    webGpuState.vertexBuffer.destroy()
    webGpuStates.delete(canvas)
  }
}
