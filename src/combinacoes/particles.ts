// The cloud itself: every ingredient is a few dozen grains, scattered over the region where it
// may be. Observing one gathers its grains where it is. The graphics card does all the moving.

export const ROWS = 6 // what the shader reads about each ingredient, one row of four numbers each
export const GRAINS = 220

const VERTEX = `#version 300 es
precision highp float;
in float who;
in vec4 seed;                 // xyz: bell curve, w: 0 to 1
uniform highp sampler2D bodies;
uniform mat3 turn;
uniform vec2 unit, stage;
uniform vec4 pulse;           // where, and how long ago
uniform float time, lens, dot, ink;
out vec4 tint;
vec4 row(int n) { return texelFetch(bodies, ivec2(int(who), n), 0); }
void main() {
  vec4 at = row(0), soon = row(1), hub = row(2), tail = row(3), hue = row(4), late = row(5);
  if (soon.w < 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 1.0; tint = vec4(0.0); return; }
  float lag = seed.w;
  // Grains don't all leave at once: a cloud on the move stretches into streams.
  vec3 home = mix(soon.xyz, late.xyz, lag);
  vec3 arm = home - hub.xyz;
  float reach = length(arm);
  vec3 along = reach > 0.001 ? arm / reach : vec3(0.0, 1.0, 0.0);
  vec3 side = normalize(cross(along, abs(along.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 up = cross(along, side);
  float stir = length(soon.xyz - late.xyz);
  float spin = time * (0.12 + 0.35 * fract(lag * 7.3)) * (mod(who, 2.0) * 2.0 - 1.0) + lag * 6.283 + stir * 5.0;
  vec2 across = mat2(cos(spin), -sin(spin), sin(spin), cos(spin)) * seed.yz;
  float swell = max(0.05, 1.0 + seed.x * 0.24 + 0.05 * sin(time * 0.9 + lag * 40.0));
  // Narrow at the nucleus, wide at the far end: a petal.
  vec3 loose = hub.xyz + along * reach * swell + (side * across.x + up * across.y) * hub.w * (0.25 + 0.75 * reach * swell);
  vec3 held = mix(at.xyz, tail.xyz, lag * lag) + seed.xyz * 0.018;
  float caught = smoothstep(0.0, 1.0, clamp(at.w * 1.35 - lag * 0.35, 0.0, 1.0));
  vec3 p = mix(loose, held, caught);
  vec3 from = p - pulse.xyz;
  float ring = exp(-pow((length(from) - pulse.w * 1.7) * 6.0, 2.0)) * exp(-pulse.w * 2.0);
  p += normalize(from + 0.0001) * ring * 0.2;
  vec3 q = turn * p;
  float near = lens / (lens - q.z);
  gl_Position = vec4(q.xy * unit * near / (stage * 0.5), 0.0, 1.0);
  gl_PointSize = dot * near * (0.65 + fract(lag * 13.0) * 0.9);
  float depth = mix(0.35, 1.0, smoothstep(-1.0, 0.9, q.z));
  float a = clamp(soon.w * depth * (1.0 + caught * 0.6 + ring * 1.5), 0.0, 1.0);
  tint = vec4(hue.rgb * a, a * ink);
}`

const FRAGMENT = `#version 300 es
precision mediump float;
in vec4 tint;
uniform float soft;
out vec4 color;
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  color = tint * smoothstep(1.0, soft, r);
}`

/** How to draw one frame. Sizes are in CSS pixels, `pulse` is a place and its age in seconds. */
export interface Frame {
  turn: number[], unit: number[], stage: number[], pulse: number[]
  time: number, lens: number, dot: number, ink: number, soft: number, grains: number
}
export type Draw = (table: Float32Array, frame: Frame) => void

function bell() { return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random()) }

/** Returns a function that draws a frame, or null where there is no WebGL 2 (the rest still works). */
export function createParticles(canvas: HTMLCanvasElement, count: number): Draw | null {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false })
  if (!gl) return null
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    return shader
  }
  const program = gl.createProgram()
  gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX))
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT))
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { console.warn(gl.getProgramInfoLog(program)); return null }
  gl.useProgram(program)
  // One grain of each ingredient at a time, so drawing fewer thins every cloud equally.
  const data = new Float32Array(count * GRAINS * 5)
  for (let i = 0; i < count * GRAINS; i++) data.set([i % count, bell(), bell(), bell(), Math.random()], i * 5)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
  const who = gl.getAttribLocation(program, 'who'), seed = gl.getAttribLocation(program, 'seed')
  gl.enableVertexAttribArray(who)
  gl.vertexAttribPointer(who, 1, gl.FLOAT, false, 20, 0)
  gl.enableVertexAttribArray(seed)
  gl.vertexAttribPointer(seed, 4, gl.FLOAT, false, 20, 4)
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  for (const name of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, name, gl.NEAREST)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, count, ROWS, 0, gl.RGBA, gl.FLOAT, null)
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  const u = Object.fromEntries(['turn', 'unit', 'stage', 'pulse', 'time', 'lens', 'dot', 'ink', 'soft'].map((n) => [n, gl.getUniformLocation(program, n)]))
  return (table, { turn, unit, stage, pulse, time, lens, dot, ink, soft, grains }) => {
    if (gl.isContextLost()) return
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, count, ROWS, gl.RGBA, gl.FLOAT, table)
    gl.uniformMatrix3fv(u.turn, false, turn)
    gl.uniform2fv(u.unit, unit)
    gl.uniform2fv(u.stage, stage)
    gl.uniform4fv(u.pulse, pulse)
    gl.uniform1f(u.time, time)
    gl.uniform1f(u.lens, lens)
    gl.uniform1f(u.dot, dot)
    gl.uniform1f(u.ink, ink)
    gl.uniform1f(u.soft, soft)
    gl.drawArrays(gl.POINTS, 0, count * grains)
  }
}
