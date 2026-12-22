import { entries, graph } from './model'
import type { CloudItem, FoodType, PairStrength } from './model'
import { arrange } from './layout'
import type { Point, Tip } from './layout'
import { GRAINS, ROWS, createParticles } from './particles'
import type { Draw } from './particles'

// Runs the cloud, outside React: it moves every ingredient, decides what is being observed,
// draws, and tells the page when something happens (`on`).
//
// One body per ingredient, always the same one. In a scene it is a nucleus, an electron, or
// away; changing the scene only changes where it is headed, so everything morphs.

const LENS = 3.4
const COUNT = entries.length
const SEE = 120 // px around the pointer where the cloud settles into ingredients
const FUSE = 78 // px from a nucleus where letting go makes a bond
const SNAP = 150 // px a nucleus has to be pulled to break its bonds
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
const toward = (from: number, to: number, rate: number, dt: number) => from + (to - from) * (1 - Math.exp(-rate * dt))
const calmly = matchMedia('(prefers-reduced-motion: reduce)')
const mostPairs = Math.max(...graph.map((g) => g.size))

const put = (el: HTMLElement, x: number, y: number, align = '-50%, -50%') => { el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(${align})` }

type RGB = [number, number, number]
/** Where something falls on the stage, in pixels, and how near the reader it is. */
interface OnScreen { px: number, py: number, near: number, depth: number }
const offScreen = (): OnScreen => ({ px: 0, py: 0, near: 1, depth: 0 })
interface ShownTip extends Tip, OnScreen { on: boolean }
interface Spot { x: number, y: number }
interface Finger extends Spot { x0: number, y0: number, t?: number }
type Role = 'nucleus' | 'electron' | 'away'
type Box = [left: number, top: number, right: number, bottom: number]

/** One ingredient. Besides where it is, a few points trail behind it, for the grains to stream between. */
interface Body extends Point, OnScreen {
  id: number, role: Role, was: Role | null
  vx: number, vy: number, vz: number // speed
  gx: number, gy: number, gz: number // where it is headed
  fx: number, fy: number, fz: number // its cloud's far end, first grains
  sx: number, sy: number, sz: number // and last grains
  tx: number, ty: number, tz: number // its own trail
  cx: number, cy: number, cz: number // what its cloud should hang from
  kx: number, ky: number, kz: number // what it hangs from now
  spread: number, wide: number, alpha: number, caught: number // how wide now and in the end, how visible, how observed
  strength: PairStrength, whole: boolean, with: number[]
  phase: number, pace: number, size: number, rgb: RGB, color: string
  label: boolean, labelOff: number, shown: boolean, el: HTMLElement | null
}
const change = (b: Body, to: Partial<Body>) => Object.assign(b, to)

const newBody = (id: number): Body => ({
  id, role: 'away', was: null, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, gx: 0, gy: 0, gz: 0, fx: 0, fy: 0, fz: 0, sx: 0, sy: 0, sz: 0,
  tx: 0, ty: 0, tz: 0, cx: 0, cy: 0, cz: 0, kx: 0, ky: 0, kz: 0, spread: 0.2, wide: 0.2, alpha: 0, caught: 0,
  strength: 1, whole: true, with: [], phase: (id * 2.4) % 6.283, pace: 0.25 + ((id * 0.618) % 1) * 0.35, size: 4,
  rgb: [0, 0, 0], color: '', ...offScreen(), label: false, labelOff: 0, shown: false, el: null,
})

/** What the page has to know: which ingredient is observed, and what letting go now would do. */
export interface Observation { hot: number | null, auto: boolean, held: boolean, armed: number | null, breaking: number | null }
export interface CloudEvents {
  change: (now: Observation) => void
  open: (id: number) => void
  fuse: (id: number, onto: number) => void
  split: (id: number) => void
  type: (cat: string) => void
}

export class Cloud {
  // The page's elements, which it keeps up to date.
  els = new Map<number, HTMLElement>() // id → its label
  cores = new Map<number, HTMLElement>() // id → its nucleus
  tipEls = new Map<string, HTMLElement>() // food type → its name
  cardEl: HTMLElement | null = null

  private stage: HTMLElement
  private glass: HTMLCanvasElement
  private ink: HTMLCanvasElement
  private pen: CanvasRenderingContext2D
  private on: CloudEvents
  private draw: Draw | null
  private table = new Float32Array(COUNT * ROWS * 4)

  // The scene.
  private bodies = entries.map((e) => newBody(e.id))
  private nuclei: number[] = []
  private items: CloudItem[] = []
  private tips: ShownTip[] = []
  private pulse = { x: 0, y: 0, z: 0, age: 99 }
  private plucks = new Map<string, number>() // bond → how hard it is still shaking

  // The view.
  private w = 0; private h = 0; private ratio = 1
  private yaw = 0.5; private pitch = 0.3; private spinX = 0; private spinY = 0
  private cosY = 1; private sinY = 0; private cosP = 1; private sinP = 0
  private ux = 1; private uy = 1 // px per unit
  private zoom = 1; private zoomGoal = 1
  private dark = false; private text = ''; private muted = ''
  private widths = new Map<number, number>() // id → its label's width
  private card: { l: number, t: number, r: number, b: number } | null = null

  // What is being observed, and the hands on it.
  private hot: number | null = null; private auto = false
  private pinned: number | null = null; private tapped: number | null = null
  private armed: number | null = null; private breaking = false
  private pointer: Spot | null = null
  private fingers = new Map<number, Finger>()
  private grab: Body | null = null
  private held: Spot & { body: Body } | null = null
  private moved = false; private turning = false
  private beat = -1; private lastAuto: number | null = null
  private said = ''

  // The clock.
  private frame = 0; private time = 0; private before = 0; private seen = true
  private quality = 1; private slow = 0
  private idleSince = performance.now(); private choseAt = 0; private flying = 0

  private watchSize: ResizeObserver
  private watchSeen: IntersectionObserver
  private watchMode: MutationObserver
  private unlisten: () => void

  constructor(stage: HTMLElement, { cloud, ink }: { cloud: HTMLCanvasElement, ink: HTMLCanvasElement }, on: CloudEvents) {
    this.stage = stage
    this.ink = ink
    this.glass = cloud
    this.pen = ink.getContext('2d')!
    this.on = on
    this.draw = createParticles(cloud, COUNT)
    cloud.addEventListener('webglcontextlost', this.lost)
    cloud.addEventListener('webglcontextrestored', this.back)
    this.watchSize = new ResizeObserver(() => this.measure())
    this.watchSize.observe(stage)
    this.watchSeen = new IntersectionObserver(([x]) => { this.seen = x.isIntersecting })
    this.watchSeen.observe(stage)
    this.watchMode = new MutationObserver(() => this.readColors())
    this.watchMode.observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode', 'class', 'style'] })
    document.fonts.ready.then(() => { this.widths = new Map() })
    this.unlisten = this.listen()
    this.measure()
    this.readColors()
    this.before = performance.now()
    const tick = (now: number) => { this.frame = requestAnimationFrame(tick); if (this.seen) this.step(now); else this.before = now }
    this.frame = requestAnimationFrame(tick)
  }

  private lost = (e: Event) => e.preventDefault()
  private back = () => { this.draw = createParticles(this.glass, COUNT) }

  destroy() {
    cancelAnimationFrame(this.frame)
    for (const w of [this.watchSize, this.watchSeen, this.watchMode]) w.disconnect()
    this.glass.removeEventListener('webglcontextlost', this.lost)
    this.glass.removeEventListener('webglcontextrestored', this.back)
    this.unlisten()
    this.glass.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext()
  }

  private measure() {
    this.w = this.stage.clientWidth
    this.h = this.stage.clientHeight
    this.ratio = Math.min(devicePixelRatio || 1, 2)
    for (const c of [this.glass, this.ink]) { c.width = Math.round(this.w * this.ratio); c.height = Math.round(this.h * this.ratio) }
  }

  private readColors() {
    const probe = this.stage.appendChild(document.createElement('i'))
    const read = (name: string) => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color.match(/[\d.]+/g)!.slice(0, 3).map(Number) as RGB }
    const hues = {} as Record<FoodType, RGB>
    for (const cat of new Set(entries.map((e) => e.cat))) { probe.className = 'c-' + cat; hues[cat] = read('--hue') }
    probe.className = ''
    this.text = `rgb(${read('--ds-text')})`
    this.muted = `rgb(${read('--ds-muted')})`
    this.dark = read('--ds-bg').reduce((a, b) => a + b) < 380
    probe.remove()
    for (const b of this.bodies) { b.rgb = hues[entries[b.id].cat]; b.color = `rgb(${b.rgb})` }
  }

  /** `items` are what surrounds `nuclei` (ids), or everything when there are none. */
  setScene(nuclei: number[], items: CloudItem[]) {
    const before = this.nuclei, first = !this.items.length && !before.length
    const same = before.length === nuclei.length && nuclei.every((id) => before.includes(id))
    const { places, nuclei: at, tips } = arrange(nuclei, items)
    const source: Point & { role?: Role } = this.bodies[nuclei[nuclei.length - 1]] || { x: 0, y: 0, z: 0 }
    const from = { x: source.x, y: source.y, z: source.z }
    const wasShown = source.role && source.role !== 'away'
    this.nuclei = nuclei
    this.items = items
    this.tips = tips.map((tip) => ({ ...tip, ...offScreen(), on: false }))
    for (const b of this.bodies) if (b.role !== 'away') { b.was = b.role; b.role = 'away' }
    nuclei.forEach((id, i) => {
      const b = this.bodies[id]
      change(b, { role: 'nucleus', gx: at[i].x, gy: at[i].y, gz: 0, whole: true })
      if (!b.was) change(b, { x: 0, y: 0, z: 0 })
    })
    for (const x of items) {
      const b = this.bodies[x.to], p = places.get(x.to)!
      change(b, { role: 'electron', gx: p.x, gy: p.y, gz: p.z, cx: p.cx, cy: p.cy, cz: p.cz, wide: p.spread, strength: x.strength || 2, whole: x.all !== false, with: x.with || nuclei })
      b.size = nuclei.length ? 4.5 + b.strength * 1.3 : 4 + Math.sqrt(graph[b.id].size / mostPairs) * 6
      if (!b.was) { // newcomers burst out of the nucleus
        const o = wasShown ? from : { x: 0, y: 0, z: 0 }
        change(b, { x: o.x, y: o.y, z: o.z, fx: o.x, fy: o.y, fz: o.z, sx: o.x, sy: o.y, sz: o.z, tx: o.x, ty: o.y, tz: o.z, kx: o.x, ky: o.y, kz: o.z, vx: 0, vy: 0, vz: 0, spread: 0.02 })
      }
    }
    for (const b of this.bodies) {
      if (b.role === 'away') { // the rest drifts off and thins out
        const far = 1.7 / (Math.hypot(b.gx, b.gy, b.gz) || 1)
        change(b, { gx: b.gx * far, gy: b.gy * far, gz: b.gz * far, label: false })
      }
      b.was = null
    }
    if (!same || first) {
      this.pulse = { ...(wasShown ? from : { x: 0, y: 0, z: 0 }), age: 0 }
      this.zoomGoal = 1
      if (nuclei.length > 1) { // face the reader, by the shortest way
        this.yaw -= Math.round(this.yaw / (2 * Math.PI)) * 2 * Math.PI
        this.spinX = 0
        for (const a of nuclei) if (a !== nuclei.at(-1)) this.plucks.set(this.bondKey(a, nuclei.at(-1)!), 18)
      }
    }
    this.held = null; this.tapped = null; this.pinned = null; this.armed = null; this.breaking = false
    this.choseAt = 0
    if (!same) this.flying = this.before + 700 // nothing is observed while everything is on the move
    this.idleSince = performance.now() - 1500
    if (calmly.matches) this.settle()
  }

  private settle() {
    for (const b of this.bodies) change(b, { x: b.gx, y: b.gy, z: b.gz, fx: b.gx, fy: b.gy, fz: b.gz, sx: b.gx, sy: b.gy, sz: b.gz, tx: b.gx, ty: b.gy, tz: b.gz, kx: b.cx, ky: b.cy, kz: b.cz, vx: 0, vy: 0, vz: 0, spread: b.wide, alpha: this.alphaGoal(b) })
    this.pulse.age = 99
    if (this.nuclei.length > 1) this.yaw = 0
  }

  private bondKey = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`)
  zoomBy(by: number) { this.zoomGoal = clamp(this.zoomGoal * by, 0.7, 4); this.touched() }
  observe(id: number | null) { this.pinned = id; this.touched() }
  private touched() { this.idleSince = performance.now() }

  // Projection. `near` grows towards the reader.

  private project(p: Point, out: OnScreen) {
    const cy = this.cosY, sy = this.sinY, cp = this.cosP, sp = this.sinP
    const x = p.x * cy + p.z * sy, z1 = p.z * cy - p.x * sy
    const y = p.y * cp - z1 * sp, z = p.y * sp + z1 * cp
    const near = LENS / (LENS - Math.min(z, LENS * 0.8))
    out.px = this.w / 2 + x * this.ux * near
    out.py = this.h / 2 - y * this.uy * near
    out.near = near
    out.depth = z
    return out
  }

  /** The point under (px, py) on the screen, as deep as `like`. */
  private unproject(px: number, py: number, like: { near: number, depth: number }): Point {
    const x = (px - this.w / 2) / (this.ux * like.near), y = -(py - this.h / 2) / (this.uy * like.near), z = like.depth
    const y0 = y * this.cosP + z * this.sinP, z1 = z * this.cosP - y * this.sinP
    return { x: x * this.cosY - z1 * this.sinY, y: y0, z: x * this.sinY + z1 * this.cosY }
  }

  // One frame.

  private step(now: number) {
    const spent = now - this.before
    this.before = now
    const dt = clamp(spent / 1000, 0.001, 0.05)
    const calm = calmly.matches
    if (!calm) this.time += dt
    // Too slow for this machine: draw fewer grains, and try more again when there's room.
    this.slow = this.slow * 0.95 + spent * 0.05
    if (this.slow > 24) this.quality = Math.max(0.15, this.quality * 0.985)
    else if (this.slow < 18) this.quality = Math.min(1, this.quality * 1.003)
    this.pulse.age += dt
    this.turnView(dt, calm)
    this.choose(now)
    this.move(dt, calm)
    for (const b of this.bodies) if (b.alpha > 0.004 || b.role !== 'away') this.project(b, b)
    if (now - this.choseAt > 110) { this.choseAt = now; this.pickLabels() }
    this.paintCloud()
    this.paintInk()
    this.place(now)
    this.tell()
  }

  private turnView(dt: number, calm: boolean) {
    const busy = this.held || this.fingers.size || (this.hot != null && !this.auto)
    if (!this.turning) {
      if (this.nuclei.length > 1) { // a molecule sways around facing the reader
        const goal = calm ? 0 : Math.sin(this.time * 0.35) * 0.22
        if (!busy) this.yaw = toward(this.yaw, goal, 1.6, dt)
        this.pitch = toward(this.pitch, 0.16, 1.2, dt)
      } else {
        const rest = calm || busy ? 0 : this.pointer ? 0.03 : 0.1
        this.spinX = toward(this.spinX, rest, busy ? 7 : 1.6, dt)
        this.yaw += this.spinX * dt
        this.pitch = clamp(this.pitch + this.spinY * dt, -0.7, 1)
        if (Math.abs(this.spinY) < 0.05) this.pitch = toward(this.pitch, 0.3, 0.25, dt)
      }
      this.spinY = toward(this.spinY, 0, 3, dt)
    }
    this.zoom = calm ? this.zoomGoal : toward(this.zoom, this.zoomGoal, 9, dt)
    this.cosY = Math.cos(this.yaw); this.sinY = Math.sin(this.yaw); this.cosP = Math.cos(this.pitch); this.sinP = Math.sin(this.pitch)
    // Wide stages get a wide cloud, tall ones a tall one.
    this.uy = this.h * 0.4 * this.zoom
    this.ux = Math.min(this.w * 0.37 * this.zoom, this.uy * 2.2)
    this.uy = Math.min(this.uy, this.ux * 1.35)
  }

  /** What is being observed: dragged, reached with the keyboard, pointed at, or, left alone, whatever comes up. */
  private choose(now: number) {
    let id: number | null = null, auto = false
    const alive = (b: Body) => b.role === 'electron' && b.alpha > 0.05
    if (this.held) id = this.held.body.role === 'electron' ? this.held.body.id : null
    else if (this.pinned != null) id = this.pinned
    else if (this.tapped != null) id = this.tapped
    else if (this.turning || now < this.flying) id = null
    else if (this.pointer) {
      const { x, y } = this.pointer
      const c = this.card, was = this.hot != null && !this.auto ? this.bodies[this.hot] : null
      const bridge = was && c && x > Math.min(c.l, was.px - 14) - 4 && x < Math.max(c.r, was.px + 14) + 4 && y > c.t - 4 && y < c.b + 4
      if (bridge) id = this.hot
      else if (!this.onCore(x, y)) {
        let best = 34
        for (const b of this.bodies) {
          if (!alive(b)) continue
          let d = Math.hypot(b.px - x, b.py - y) + (b.whole ? 0 : 10)
          if (b.label && Math.abs(x - b.px) < this.widthOf(b.id) / 2 + 3 && y > b.py - 6 && y < b.py + 26) d = Math.min(d, 6)
          if (b.id === this.hot && !this.auto) d -= 9
          if (d < best) { best = d; id = b.id }
        }
      }
    } else if (!calmly.matches && now - this.idleSince > 3000) {
      // Nobody around: the cloud observes itself, one good pairing at a time.
      auto = true
      const beat = Math.floor((now - this.idleSince - 3000) / 4200), rest = (now - this.idleSince - 3000) % 4200 > 3400
      if (beat !== this.beat) {
        this.beat = beat
        const front = this.bodies.filter((b) => alive(b) && b.whole && b.depth > 0.1 && b.id !== this.lastAuto && (this.nuclei.length ? b.strength === 3 : graph[b.id].size > mostPairs * 0.4))
        this.lastAuto = front.length ? front[Math.floor(Math.random() * front.length)].id : null
      }
      id = rest ? null : this.lastAuto
    }
    if (id != null && this.bodies[id].role !== 'electron') id = null
    this.hot = id
    this.auto = auto && id != null
  }

  private onCore(x: number, y: number) {
    return this.nuclei.some((id) => { const b = this.bodies[id], el = this.cores.get(id); return el && Math.abs(b.px - x) < el.offsetWidth / 2 + 4 && Math.abs(b.py - y) < el.offsetHeight / 2 + 4 })
  }

  private alphaGoal(b: Body) {
    if (b.role !== 'electron') return 0
    const base = !b.whole ? 0.2 : this.nuclei.length > 1 ? 1 : this.nuclei.length ? [0, 0.5, 0.75, 1][b.strength] : 0.85
    if (this.hot == null || b.id === this.hot) return b.id === this.hot ? 1 : base
    return base * (graph[this.hot].has(b.id) ? 1 : this.auto ? 0.6 : 0.3)
  }

  private move(dt: number, calm: boolean) {
    const hot = this.hot != null ? this.bodies[this.hot] : null
    const mates = hot && graph[hot.id]
    const grip = this.held, held = grip?.body
    const quick = calm ? 60 : 1
    for (const b of this.bodies) {
      if (b.role === 'away' && b.alpha < 0.004) { b.alpha = 0; continue }
      b.alpha = toward(b.alpha, this.alphaGoal(b), (b.role === 'away' ? 2.4 : 4) * quick, dt)
      // Where its cloud hangs, following the nuclei when they are pulled around.
      let dx = 0, dy = 0, dz = 0
      if (b.role === 'electron') for (const id of b.with) {
        const n = this.bodies[id], part = 0.85 / b.with.length
        dx += (n.x - n.gx) * part; dy += (n.y - n.gy) * part; dz += (n.z - n.gz) * part
      }
      let gx = b.gx + dx, gy = b.gy + dy, gz = b.gz + dz
      if (hot && b !== hot && b.role === 'electron' && mates?.has(b.id)) { // what also goes with it leans in
        const pull = held === hot ? 0.26 : 0.07
        gx += (hot.x - gx) * pull; gy += (hot.y - gy) * pull; gz += (hot.z - gz) * pull
      }
      const f = 4.2 * quick, s = 1.7 * quick
      b.fx = toward(b.fx, gx, f, dt); b.fy = toward(b.fy, gy, f, dt); b.fz = toward(b.fz, gz, f, dt)
      b.sx = toward(b.sx, gx, s, dt); b.sy = toward(b.sy, gy, s, dt); b.sz = toward(b.sz, gz, s, dt)
      b.kx = toward(b.kx, b.cx + dx, f, dt); b.ky = toward(b.ky, b.cy + dy, f, dt); b.kz = toward(b.kz, b.cz + dz, f, dt)
      b.spread = toward(b.spread, b.wide, 2.2 * quick, dt)
      // Observed things hold still; the rest is a blur that comes back slowly.
      let caught = 0
      if (b === hot) caught = 1
      else if (b.role === 'electron') {
        if (mates?.has(b.id)) caught = this.nuclei.length ? 0.55 : 0.4
        if (this.pointer && !this.turning && !held && !(this.before < this.flying)) caught = Math.max(caught, 1 - Math.hypot(b.px - this.pointer.x, b.py - this.pointer.y) / SEE)
      }
      b.caught = toward(b.caught, clamp(caught, 0, 1), (caught > b.caught ? 9 : 2) * quick, dt)

      if (grip && b === held) {
        const to = this.unproject(grip.x, grip.y, b)
        b.vx = (to.x - b.x) / dt; b.vy = (to.y - b.y) / dt; b.vz = (to.z - b.z) / dt
        const cap = 6 / (Math.hypot(b.vx, b.vy, b.vz) || 1)
        if (cap < 1) { b.vx *= cap; b.vy *= cap; b.vz *= cap }
        b.x = to.x; b.y = to.y; b.z = to.z
      } else {
        let x = b.fx, y = b.fy, z = b.fz
        if (b.role === 'nucleus') { x = b.gx; y = b.gy; z = b.gz }
        else if (!calm) { // round and round its place
          b.phase += dt * b.pace * (1.15 - b.caught) * (0.6 + b.strength * 0.35)
          const r = b.spread * 0.42
          x += Math.cos(b.phase) * r; y += Math.sin(b.phase * 1.3 + b.id) * r * 0.8; z += Math.sin(b.phase) * r
        }
        if (calm) { b.x = x; b.y = y; b.z = z }
        else {
          const k = b.role === 'nucleus' ? 70 : 42, c = b.role === 'nucleus' ? 7 : 7.5
          for (let i = 0, n = Math.ceil(dt / 0.012), h = dt / n; i < n; i++) {
            b.vx += ((x - b.x) * k - b.vx * c) * h; b.vy += ((y - b.y) * k - b.vy * c) * h; b.vz += ((z - b.z) * k - b.vz * c) * h
            b.x += b.vx * h; b.y += b.vy * h; b.z += b.vz * h
          }
        }
      }
      b.tx = toward(b.tx, b.x, 6 * quick, dt); b.ty = toward(b.ty, b.y, 6 * quick, dt); b.tz = toward(b.tz, b.z, 6 * quick, dt)
    }
    for (const [key, amp] of this.plucks) { if (amp < 0.3) this.plucks.delete(key); else this.plucks.set(key, amp * Math.exp(-2.6 * dt)) }

    // What letting go now would do.
    this.armed = null; this.breaking = false
    if (grip && held?.role === 'electron') {
      let best = this.nuclei.length ? FUSE : 40
      for (const b of this.nuclei.length ? this.nuclei.map((id) => this.bodies[id]) : this.bodies) {
        if (b === held || (b.role !== 'nucleus' && (b.role !== 'electron' || !graph[held.id].has(b.id)))) continue
        const d = Math.hypot(b.px - grip.x, b.py - grip.y)
        if (d < best) { best = d; this.armed = b.id }
      }
    } else if (grip && held && this.nuclei.length > 1) {
      const rest = this.project({ x: held.gx, y: held.gy, z: held.gz }, offScreen())
      this.breaking = Math.hypot(rest.px - grip.x, rest.py - grip.y) > SNAP
    }
  }

  // Names. Only a few at a time: what is near the pointer, then what matters most and is in front.

  private widthOf(id: number) {
    let w = this.widths.get(id)
    if (!w) { w = this.els.get(id)?.offsetWidth || 0; if (w) this.widths.set(id, w) }
    return w
  }

  private pickLabels() {
    const boxes: Box[] = []
    const fits = (...[l, t, r, b]: Box) => !boxes.some((q) => l < q[2] && r > q[0] && t < q[3] && b > q[1])
    const around = (el: HTMLElement | undefined, px: number, py: number, pad: number) => el && boxes.push([px - el.offsetWidth / 2 - pad, py - el.offsetHeight / 2 - pad, px + el.offsetWidth / 2 + pad, py + el.offsetHeight / 2 + pad])
    for (const id of this.nuclei) around(this.cores.get(id), this.bodies[id].px, this.bodies[id].py, 6)
    for (const el of this.stage.querySelectorAll<HTMLElement>('[data-keep]')) boxes.push([el.offsetLeft - 6, el.offsetTop - 6, el.offsetLeft + el.offsetWidth + 6, el.offsetTop + el.offsetHeight + 6])
    if (this.hot != null && this.card) boxes.push([this.card.l - 6, this.card.t - 6, this.card.r + 6, this.card.b + 6])
    const hot = this.hot != null ? graph[this.hot] : null
    // The petals' names, when nothing is being looked at.
    for (const tip of this.tips) {
      const el = this.tipEls.get(tip.cat)
      tip.on = false
      if (!el || hot || this.held) continue
      this.project(tip, tip)
      const w = el.offsetWidth / 2 + 8, h = el.offsetHeight / 2 + 3
      tip.px = clamp(tip.px, w, this.w - w); tip.py = clamp(tip.py, h + 2, this.h - h - 2)
      if (tip.depth < -0.35 || !fits(tip.px - w, tip.py - h, tip.px + w, tip.py + h)) continue
      tip.on = true
      boxes.push([tip.px - w, tip.py - h, tip.px + w, tip.py + h])
    }
    const room = clamp((this.w * this.h) / 42000, 5, 16) * Math.max(1, this.zoom ** 1.5)
    const wanted: [score: number, b: Body, close: boolean][] = []
    for (const b of this.bodies) {
      if (b.role !== 'electron' || b.id === this.hot) { b.label = false; continue }
      const mate = hot?.get(b.id) // how well they go together, if they do
      const close = b.caught > 0.45 && !mate
      const score = (close ? 3 + b.caught * 3 : 0) + (mate ? 2 + mate * 0.5 : 0) + (this.nuclei.length ? b.strength * 0.5 : (graph[b.id].size / mostPairs) * 2)
        + b.depth * 0.7 + (b.label ? 0.6 : 0) + (b.whole ? 0 : -3)
      if ((hot && !mate && !close) || (!b.whole && !close && !mate) || b.depth < -0.5) { b.label = false; continue }
      wanted.push([score, b, close])
    }
    wanted.sort((a, b) => b[0] - a[0])
    let used = 0
    for (const [, b, close] of wanted) {
      const w = this.widthOf(b.id) / 2 + 5, t = b.py + b.size * b.near * 0.6
      const box: Box = [b.px - w, t, b.px + w, t + 20]
      b.label = (close || used < room) && w > 5 && box[0] > 0 && box[2] < this.w && box[1] > 0 && box[3] < this.h && fits(...box)
      if (b.label) { boxes.push(box); if (!close) used++ }
    }
  }

  private paintCloud() {
    if (!this.draw) return
    const t = this.table, row = COUNT * 4
    this.bodies.forEach((b, i) => {
      const at = i * 4
      t[at] = b.x; t[at + 1] = b.y; t[at + 2] = b.z; t[at + 3] = b.caught
      t[row + at] = b.fx; t[row + at + 1] = b.fy; t[row + at + 2] = b.fz; t[row + at + 3] = b.alpha * (this.dark ? 0.8 : 0.85)
      t[row * 2 + at] = b.kx; t[row * 2 + at + 1] = b.ky; t[row * 2 + at + 2] = b.kz; t[row * 2 + at + 3] = b.spread
      t[row * 3 + at] = b.tx; t[row * 3 + at + 1] = b.ty; t[row * 3 + at + 2] = b.tz
      t[row * 4 + at] = b.rgb[0] / 255; t[row * 4 + at + 1] = b.rgb[1] / 255; t[row * 4 + at + 2] = b.rgb[2] / 255
      t[row * 5 + at] = b.sx; t[row * 5 + at + 1] = b.sy; t[row * 5 + at + 2] = b.sz
    })
    const { cosY: cy, sinY: sy, cosP: cp, sinP: sp } = this
    const fill = this.items.length > 200 ? 0.35 : 1 // everything at once needs fewer grains each
    this.draw(t, {
      turn: [cy, sy * sp, -sy * cp, 0, cp, sp, sy, -cy * sp, cy * cp], unit: [this.ux, this.uy], stage: [this.w, this.h],
      pulse: [this.pulse.x, this.pulse.y, this.pulse.z, this.pulse.age], time: this.time, lens: LENS,
      dot: (this.dark ? 2.8 : 2.3) * this.ratio, ink: this.dark ? 0.25 : 1, soft: this.dark ? 0.1 : 0.55,
      grains: Math.max(8, Math.round(GRAINS * fill * this.quality)),
    })
  }

  /** A bond, in chemists' notation: one line works, two very good, three a classic. */
  private bond(a: Body, b: Body, strength: number, alpha: number, { shake = 0, spark = true, width = 2 } = {}) {
    const pen = this.pen
    const dx = b.px - a.px, dy = b.py - a.py, long = Math.hypot(dx, dy) || 1
    const nx = -dy / long, ny = dx / long
    const fade = pen.createLinearGradient(a.px, a.py, b.px, b.py)
    fade.addColorStop(0, a.color); fade.addColorStop(1, b.color)
    pen.strokeStyle = fade
    pen.lineWidth = width
    pen.globalAlpha = alpha
    pen.setLineDash(strength ? [] : [2, 7])
    const bow = Math.sin(this.time * 34) * shake
    const n = strength || 1
    for (let i = 0; i < n; i++) {
      const off = (i - (n - 1) / 2) * (width + 3)
      pen.beginPath()
      pen.moveTo(a.px + nx * off, a.py + ny * off)
      pen.quadraticCurveTo((a.px + b.px) / 2 + nx * (off + bow * 2), (a.py + b.py) / 2 + ny * (off + bow * 2), b.px + nx * off, b.py + ny * off)
      pen.stroke()
      if (!spark || !strength || calmly.matches) continue
      const t = (this.time * 0.55 + i / n) % 1, u = i % 2 ? 1 - t : t, belly = 4 * u * (1 - u) * bow
      pen.fillStyle = this.text
      pen.globalAlpha = alpha * Math.sin(u * Math.PI)
      pen.fillRect(a.px + dx * u + nx * (off + belly) - 1.5, a.py + dy * u + ny * (off + belly) - 1.5, 3, 3)
      pen.globalAlpha = alpha
    }
    pen.setLineDash([])
  }

  private paintInk() {
    const pen = this.pen
    pen.setTransform(this.ratio, 0, 0, this.ratio, 0, 0)
    pen.clearRect(0, 0, this.w, this.h)
    const nuclei = this.nuclei.map((id) => this.bodies[id])
    const pulled = this.breaking ? this.held?.body : undefined
    for (const b of nuclei) { // each nucleus glows
      const r = (nuclei.length > 1 ? 90 : 120) * this.zoom * (1 + 0.05 * Math.sin(this.time * 1.7 + b.id))
      const glow = pen.createRadialGradient(b.px, b.py, 0, b.px, b.py, r)
      glow.addColorStop(0, `rgba(${b.rgb}, ${this.dark ? 0.34 : 0.26})`); glow.addColorStop(1, `rgba(${b.rgb}, 0)`)
      pen.globalAlpha = 1
      pen.fillStyle = glow
      pen.fillRect(b.px - r, b.py - r, r * 2, r * 2)
    }
    for (let i = 0; i < nuclei.length; i++) for (let j = i + 1; j < nuclei.length; j++) {
      const a = nuclei[i], b = nuclei[j]
      const torn = pulled === a || pulled === b
      this.bond(a, b, torn ? 0 : graph[a.id].get(b.id) || 0, torn ? 0.5 : 0.9, { width: 3, shake: (this.plucks.get(this.bondKey(a.id, b.id)) || 0) })
    }
    const hot = this.hot != null ? this.bodies[this.hot] : null
    if (hot) {
      if (nuclei.length) for (const n of nuclei) { const s = graph[hot.id].get(n.id); if (s) this.bond(n, hot, s, 0.9 * hot.caught) }
      for (const [id, s] of graph[hot.id]) {
        const b = this.bodies[id]
        if (b.role === 'electron' && b.whole && s === 3) this.bond(hot, b, 1, (nuclei.length ? 0.3 : 0.5) * hot.caught, { spark: false, width: 1 })
      }
    }
    const target = this.armed != null ? this.bodies[this.armed] : pulled
    if (target) { // letting go now does something
      const beat = (this.time * 1.4) % 1, r = 30 + beat * 46
      pen.strokeStyle = this.armed != null ? target.color : this.muted
      pen.lineWidth = 3
      pen.globalAlpha = 1 - beat
      pen.strokeRect(target.px - r * 1.5, target.py - r, r * 3, r * 2)
    }
    const order = this.bodies.filter((b) => b.role !== 'nucleus' && b.alpha > 0.02).sort((a, b) => a.depth - b.depth)
    for (const b of order) {
      const size = (b.size + b.caught * 4 + (b === hot ? 5 : 0)) * b.near * Math.min(1.5, this.zoom ** 0.4)
      pen.globalAlpha = clamp(b.alpha * (b === hot ? 1 : clamp(0.7 + b.depth * 0.5, 0.25, 1)), 0, 1)
      pen.fillStyle = b.color
      pen.fillRect(b.px - size / 2, b.py - size / 2, size, size)
    }
    pen.globalAlpha = 1
  }

  /** Moves the few page elements there are: names, nuclei and the card. */
  private place(now: number) {
    for (const b of this.bodies) {
      const el = this.els.get(b.id)
      if (!el) continue
      if (b.label !== b.shown || el !== b.el) { el.classList.toggle('on', b.label); b.shown = b.label; b.el = el; if (!b.label) b.labelOff = now }
      if (b.label || now - b.labelOff < 300) put(el, b.px, b.py + b.size * b.near * 0.6, '-50%, 0')
    }
    for (const id of this.nuclei) {
      const el = this.cores.get(id), b = this.bodies[id]
      if (el) put(el, b.px, b.py)
    }
    for (const tip of this.tips) {
      const el = this.tipEls.get(tip.cat)
      if (!el) continue
      if (tip.on) { this.project(tip, tip); const w = el.offsetWidth / 2 + 8, h = el.offsetHeight / 2 + 3; tip.px = clamp(tip.px, w, this.w - w); tip.py = clamp(tip.py, h + 2, this.h - h - 2); put(el, tip.px, tip.py) }
      el.classList.toggle('on', tip.on)
    }
    this.placeCard()
  }

  placeCard() {
    const el = this.cardEl
    if (!el || this.hot == null) { this.card = null; return }
    const b = this.bodies[this.hot], w = el.offsetWidth, h = el.offsetHeight
    // Beside it, on the side away from the middle; with no room there, above or below, also away from it.
    let x, y = b.py - 20
    const onto = this.armed != null ? this.bodies[this.armed] : null
    const right = b.px + 16 + w < this.w - 4, left = b.px - 16 - w > 4
    if (onto) { x = onto.px - w / 2; y = onto.py + 34 + h < this.h ? onto.py + 34 : onto.py - 34 - h } // never over what it is dropped on
    else if (right && (b.px >= this.w / 2 - 20 || !left)) x = b.px + 16
    else if (left) x = b.px - 16 - w
    else { x = b.px - w / 2; const under = b.py + 18, above = b.py - 18 - h; y = (b.py < this.h / 2 && above > 4) || under + h > this.h ? above : under }
    x = clamp(x, 4, Math.max(4, this.w - w - 4)); y = clamp(y, 4, Math.max(4, this.h - h - 4))
    this.card = { l: x, t: y, r: x + w, b: y + h }
    put(el, x, y, '0, 0')
  }

  private tell() {
    const now: Observation = { hot: this.hot, auto: this.auto, held: !!this.held, armed: this.armed, breaking: this.breaking && this.held ? this.held.body.id : null }
    const said = JSON.stringify(now)
    if (said === this.said) return
    this.said = said
    this.stage.classList.toggle('pointing', this.hot != null && !this.auto)
    this.on.change(now)
  }

  // Hands. Pull an ingredient into a nucleus and they bond, pull a nucleus far enough and it lets
  // go, turn the cloud by dragging anywhere else.

  private listen() {
    const at = (e: MouseEvent): Spot => { const box = this.stage.getBoundingClientRect(); return { x: e.clientX - box.left - this.stage.clientLeft, y: e.clientY - box.top - this.stage.clientTop } }
    const over = (e: Event, what: string) => (e.target as Element).closest?.<HTMLElement>(what)
    const h = {
      pointerdown: (e: PointerEvent) => {
        if (e.button || over(e, '[data-keep]')) return
        this.touched()
        const p = at(e)
        if (!this.fingers.size) {
          this.moved = false
          const core = over(e, '[data-nucleus]')?.dataset.nucleus
          const mouse = e.pointerType === 'mouse'
          const grabbed = core != null ? +core : over(e, '.card') || (mouse && !this.auto) ? this.hot : null
          this.grab = grabbed != null ? this.bodies[grabbed] : null
        } else { this.held = null; this.grab = null }
        this.fingers.set(e.pointerId, { ...p, x0: p.x, y0: p.y })
      },
      pointermove: (e: PointerEvent) => {
        const p = at(e), f = this.fingers.get(e.pointerId)
        if (e.pointerType === 'mouse') this.pointer = over(e, '[data-keep]') && !f ? null : p
        if (e.pointerType === 'mouse') this.touched()
        if (!f) return
        if (e.pointerType === 'mouse' && !e.buttons) { h.pointerup(e); return }
        if (!this.moved && Math.hypot(p.x - f.x0, p.y - f.y0) < 6) return
        if (!this.moved) {
          this.moved = true
          this.tapped = null
          if (this.grab && this.fingers.size === 1) this.held = { body: this.grab, ...p }
          else this.turning = true
        }
        if (!this.stage.hasPointerCapture(e.pointerId)) this.stage.setPointerCapture(e.pointerId)
        const dx = p.x - f.x, dy = p.y - f.y
        const other = [...this.fingers].find(([id]) => id !== e.pointerId)?.[1]
        if (other) {
          const was = Math.hypot(f.x - other.x, f.y - other.y), is = Math.hypot(p.x - other.x, p.y - other.y)
          if (was > 0) this.zoomGoal = clamp((this.zoomGoal * is) / was, 0.7, 4)
        }
        if (this.held) { this.held.x = p.x; this.held.y = p.y } else {
          this.turning = true
          const turnX = (dx / this.w) * 4.5, turnY = (dy / this.h) * 2
          this.yaw += turnX
          this.pitch = clamp(this.pitch + turnY, -0.7, 1)
          const dt = Math.max(0.008, (e.timeStamp - (f.t || e.timeStamp - 16)) / 1000)
          this.spinX = this.spinX * 0.6 + clamp(turnX / dt, -5, 5) * 0.4
          this.spinY = this.spinY * 0.6 + clamp(turnY / dt, -3, 3) * 0.4
        }
        f.t = e.timeStamp
        f.x = p.x; f.y = p.y
      },
      pointerup: (e: PointerEvent) => {
        if (!this.fingers.delete(e.pointerId)) return
        this.touched()
        if (this.fingers.size) return
        this.turning = false
        const { held, armed, breaking } = this
        this.held = null
        this.grab = null
        if (held && e.type !== 'pointercancel') {
          const { body } = held
          if (armed != null) this.on.fuse(body.id, armed)
          else if (breaking) this.on.split(body.id)
          else if (body.role === 'nucleus') for (const id of this.nuclei) if (id !== body.id) this.plucks.set(this.bondKey(id, body.id), 14)
        }
      },
      pointerleave: () => { this.pointer = null },
      // Runs before links do, so the end of a drag never opens one.
      click: (e: PointerEvent) => {
        if (this.moved && e.detail) { this.moved = false; e.preventDefault(); e.stopPropagation(); return }
        if (over(e, 'a, button, [data-keep]')) return
        const p = at(e), tip = over(e, '[data-type]')
        if (tip) { this.on.type(tip.dataset.type!); return }
        if (e.pointerType !== 'mouse') {
          // No hovering with a finger: the first tap observes, the second goes.
          const was = this.tapped
          this.tapped = null; this.pointer = p; this.auto = false
          this.choose(performance.now())
          this.pointer = null
          if (this.hot != null && this.hot === was) { this.on.open(this.hot); return }
          this.tapped = this.hot
          if (this.hot != null) return
        } else if (this.hot != null && !this.auto) { this.on.open(this.hot); return }
        this.pulse = { ...this.unproject(p.x, p.y, { near: 1, depth: 0 }), age: 0 } // poke the cloud
      },
      wheel: (e: WheelEvent) => {
        if (!e.ctrlKey && !e.metaKey) return // a plain wheel scrolls the page
        e.preventDefault()
        this.zoomBy(Math.exp(-clamp(e.deltaY, -60, 60) * 0.008))
      },
    }
    const all = Object.entries({ ...h, pointercancel: h.pointerup }) as [string, EventListener][]
    const how: Record<string, AddEventListenerOptions> = { wheel: { passive: false }, click: { capture: true } }
    for (const [name, f] of all) this.stage.addEventListener(name, f, how[name])
    return () => { for (const [name, f] of all) this.stage.removeEventListener(name, f, how[name]) }
  }
}
