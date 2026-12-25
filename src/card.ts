// The garments drawn by the graphics card, so that they turn smoothly. `drawWorn` in shirt.ts draws the same without one.
import { scaleOf, type Shirt, type WornPrint } from './shirt.ts'

const CORNERS = `#version 300 es
in vec3 at; in vec3 normal; in vec2 uv;
uniform vec3 middle; uniform vec2 turn; uniform vec3 scale; uniform float back; uniform vec3 across, down;
out float light; out vec2 place;
invariant gl_Position;
void main() {
  vec3 p = at - middle;
  gl_Position = vec4((p.x * turn.x + p.z * turn.y) * scale.x, p.y * scale.y, -(p.z * turn.x - p.x * turn.y - back) * scale.z, 1.0);
  light = 0.5 + 0.44 * abs(normal.z * turn.x - normal.x * turn.y) + 0.12 * normal.y - 0.1 * (normal.x * turn.x + normal.z * turn.y);
  place = vec2(dot(across, vec3(uv, 1.0)), dot(down, vec3(uv, 1.0)));
}`
const CLOTH = `#version 300 es
precision highp float;
in float light; in vec2 place;
uniform sampler2D print; uniform vec3 base; uniform bool printed;
out vec4 color;
void main() {
  vec4 dye = vec4(base, 1.0);
  if (printed) {
    // Between smaller copies of the picture, so that nothing flickers while it turns.
    dye = texture(print, place, -0.5);
    if (place.x < 0.0 || place.y < 0.0 || place.x > 1.0 || place.y > 1.0) discard;
  }
  color = vec4(dye.rgb * clamp(light, 0.25, 1.08), dye.a);
}`
const NAMES = ['middle', 'turn', 'scale', 'back', 'across', 'down', 'base', 'printed'] as const

interface Model { points: WebGLVertexArrayObject; chest: WebGLVertexArrayObject; cloth: number; lining: number }
interface Card {
  gl: WebGL2RenderingContext; canvas: HTMLCanvasElement; at: Record<typeof NAMES[number], WebGLUniformLocation | null>
  fine: EXT_texture_filter_anisotropic | null; models: WeakMap<Shirt, Model>; prints: WeakMap<WornPrint, WebGLTexture>
}
/** Null: it cannot be used here. */
let card: Card | null | undefined
let tries = 0
/** Gives back the memory of what the page no longer has. */
const leftovers = new FinalizationRegistry<() => void>(free => free())

function open(): Card | null {
  if (tries++ > 3) return null
  const canvas = document.createElement('canvas')
  // Without a real graphics card the other way is the faster one.
  const gl = canvas.getContext('webgl2', { antialias: true, failIfMajorPerformanceCaveat: true })
  if (!gl) return null
  const program = gl.createProgram()
  for (const [kind, text] of [[gl.VERTEX_SHADER, CORNERS], [gl.FRAGMENT_SHADER, CLOTH]] as const) {
    const shader = gl.createShader(kind)!
    gl.shaderSource(shader, text)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  ;['at', 'normal', 'uv'].forEach((name, i) => gl.bindAttribLocation(program, i, name))
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
  gl.useProgram(program)
  gl.enable(gl.DEPTH_TEST)
  gl.enable(gl.SCISSOR_TEST)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
  // After the driver was restarted, for example. The next picture starts anew.
  canvas.addEventListener('webglcontextlost', () => { if (card?.canvas === canvas) card = undefined })
  return {
    gl, canvas, at: Object.fromEntries(NAMES.map(name => [name, gl.getUniformLocation(program, name)])) as Card['at'],
    fine: gl.getExtension('EXT_texture_filter_anisotropic'), models: new WeakMap(), prints: new WeakMap(),
  }
}

function modelOf({ gl, models }: Card, shirt: Shirt): Model {
  const known = models.get(shirt)
  if (known) return known
  const buffers: WebGLBuffer[] = []
  const fill = (kind: number, data: Float32Array | Uint16Array) => {
    const buffer = gl.createBuffer()
    buffers.push(buffer)
    gl.bindBuffer(kind, buffer)
    gl.bufferData(kind, data, gl.STATIC_DRAW)
    return buffer
  }
  // First the cloth and then its inside, which has no print.
  const [cloth, lining]: number[][] = [[], []]
  shirt.faces.forEach((point, i) => (shirt.part[Math.floor(i / 3)] === 255 ? lining : cloth).push(point))
  gl.bindVertexArray(null)
  const faces = fill(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([...cloth, ...lining]))
  const [at, normal, uv] = [shirt.at, shirt.normal, shirt.uv].map(data => fill(gl.ARRAY_BUFFER, data))
  const chest = shirt.chest ? fill(gl.ARRAY_BUFFER, shirt.chest) : uv
  const points = (places: WebGLBuffer) => {
    const all = gl.createVertexArray()
    gl.bindVertexArray(all)
    ;[at, normal, places].forEach((buffer, i) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, i < 2 ? 3 : 2, gl.FLOAT, false, 0, 0)
    })
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, faces)
    return all
  }
  const model = { points: points(uv), chest: points(chest), cloth: cloth.length, lining: lining.length }
  models.set(shirt, model)
  leftovers.register(shirt, () => {
    ;[model.points, model.chest].forEach(all => gl.deleteVertexArray(all))
    buffers.forEach(buffer => gl.deleteBuffer(buffer))
  })
  return model
}

function printOf({ gl, prints, fine }: Card, print: WornPrint): WebGLTexture {
  const known = prints.get(print)
  if (known) return known
  const texture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, new ImageData(print.data as Uint8ClampedArray<ArrayBuffer>, print.width, print.height))
  gl.generateMipmap(gl.TEXTURE_2D)
  for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value)
  if (fine) gl.texParameterf(gl.TEXTURE_2D, fine.TEXTURE_MAX_ANISOTROPY_EXT, 8)
  prints.set(print, texture)
  leftovers.register(print, () => gl.deleteTexture(texture), print)
  return texture
}

/** These are not drawn any more. They are large, so it does not wait for the page to notice. */
export function dropPrints(all: WornPrint[]): void {
  for (const print of all) {
    const texture = card?.prints.get(print)
    if (!texture) continue
    card!.gl.deleteTexture(texture)
    card!.prints.delete(print)
    leftovers.unregister(print)
  }
}

/** Draws a garment as `drawWorn` does, into the whole canvas of `ctx`. False: there is no graphics card for it. */
export function drawOnCard(ctx: CanvasRenderingContext2D, shirt: Shirt, prints: WornPrint[], base: number[], turn: number): boolean {
  if (card === undefined) card = open()
  if (!card) return false
  const { gl, canvas, at } = card
  const { width, height } = ctx.canvas
  if (canvas.width < width || canvas.height < height) {
    canvas.width = Math.max(canvas.width, width)
    canvas.height = Math.max(canvas.height, height)
  }
  const model = modelOf(card, shirt)
  const textures = prints.map(print => printOf(card!, print))
  // The upper left corner of the canvas is what gets copied.
  gl.viewport(0, canvas.height - height, width, height)
  gl.scissor(0, canvas.height - height, width, height)
  gl.disable(gl.BLEND)
  gl.depthMask(true)
  gl.depthFunc(gl.LESS)
  gl.clearColor(0, 0, 0, 0)
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
  const scale = scaleOf(shirt, width, height)
  gl.uniform3f(at.middle, shirt.middle[0], shirt.middle[1], shirt.middle[2])
  gl.uniform2f(at.turn, Math.cos(turn), Math.sin(turn))
  gl.uniform3f(at.scale, scale * 2 / width, scale * 2 / height, 0.5 / shirt.reach)
  gl.uniform3f(at.base, base[0] / 255, base[1] / 255, base[2] / 255)
  gl.uniform1i(at.printed, 0)
  gl.bindVertexArray(model.points)
  gl.uniform1f(at.back, 0)
  gl.drawElements(gl.TRIANGLES, model.cloth, gl.UNSIGNED_SHORT, 0)
  // The lining often lies right on the cloth. Then the cloth is what is seen.
  gl.uniform1f(at.back, 0.004)
  gl.drawElements(gl.TRIANGLES, model.lining, gl.UNSIGNED_SHORT, model.cloth * 2)
  gl.uniform1f(at.back, 0)
  gl.uniform1i(at.printed, 1)
  gl.enable(gl.BLEND)
  gl.depthMask(false)
  gl.depthFunc(gl.LEQUAL)
  prints.forEach(({ at: m }, i) => {
    gl.bindVertexArray(m[6] && shirt.chest ? model.chest : model.points)
    gl.bindTexture(gl.TEXTURE_2D, textures[i])
    gl.uniform3f(at.across, m[0], m[1], m[2])
    gl.uniform3f(at.down, m[3], m[4], m[5])
    gl.drawElements(gl.TRIANGLES, model.cloth, gl.UNSIGNED_SHORT, 0)
  })
  if (gl.isContextLost()) return false
  ctx.clearRect(0, 0, width, height)
  ctx.drawImage(canvas, 0, 0, width, height, 0, 0, width, height)
  return true
}
