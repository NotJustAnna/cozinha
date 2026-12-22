import { CATS, graph } from './model'
import type { CloudItem, FoodType, SharedItem } from './model'

export interface Point { x: number, y: number, z: number }
/** Where an ingredient's cloud is, the point it hangs from (`c…`) and how wide it spreads. */
export interface Place extends Point { cx: number, cy: number, cz: number, spread: number }
export interface Tip extends Point { cat: FoodType, count: number }
type Reach = (x: CloudItem) => number

// Where each ingredient's cloud sits, in a space about one unit in radius: x to the right,
// y up, z towards the reader. Deterministic, so the same ingredients always look the same.

const TURN = 2 * Math.PI
const noise = (id: number, k: number) => { const n = (id + 1) * k; return (n - Math.floor(n)) * 2 - 1 } // -1 to 1, evenly spread
const SHELL = { 3: 0.44, 2: 0.74, 1: 1 } // the stronger the pairing, the nearer the nucleus
const LIFT = [0.15, 0.85, -0.75, 0.45, -0.35, 1.0, -0.95]
const mostPairs = Math.max(...graph.map((g) => g.size))

/** Splits a full turn between the food types there are: one petal each, wider for the fuller ones. */
function petals<T extends CloudItem>(items: T[]) {
  const types = CATS.map((c) => ({ cat: c.id, items: items.filter((x) => x.cat === c.id) })).filter((t) => t.items.length)
  const share = (t: { items: T[] }) => Math.sqrt(t.items.length) + 1.2
  const total = types.reduce((sum, t) => sum + share(t), 0)
  let at = Math.PI * 0.55
  return types.map((t, i) => {
    const wide = (share(t) / total) * TURN
    const petal = { ...t, turn: at + wide / 2, wide, lift: types.length > 2 ? LIFT[i % LIFT.length] : 0 }
    at += wide
    return petal
  })
}

/** One nucleus, or none: petals all around the middle. */
function atom(items: CloudItem[], reachOf: Reach) {
  const places = new Map<number, Place>(), tips: Tip[] = []
  for (const { cat, items: own, turn, wide, lift } of petals(items)) {
    own.forEach((x, i) => {
      const angle = turn + noise(i, 0.618034) * wide * 0.42
      const up = lift + noise(x.to, 0.754878) * 0.32
      const reach = reachOf(x) * (1 + noise(x.to, 0.569840) * 0.1)
      const flat = Math.cos(up) * reach
      places.set(x.to, { x: Math.cos(angle) * flat, y: Math.sin(up) * reach, z: Math.sin(angle) * flat, cx: 0, cy: 0, cz: 0, spread: 0.17 })
    })
    const far = Math.max(...own.map(reachOf)) * 1.2
    tips.push({ cat, count: own.length, x: Math.cos(turn) * Math.cos(lift) * far, y: Math.sin(lift) * far, z: Math.sin(turn) * Math.cos(lift) * far })
  }
  return { places, tips }
}

const nucleiAt = (n: number): Point[] => (n < 2 ? [{ x: 0, y: 0, z: 0 }] : n === 2 ? [{ x: -0.52, y: 0, z: 0 }, { x: 0.52, y: 0, z: 0 }]
  : Array.from({ length: n }, (_, i) => ({ x: Math.cos(Math.PI / 2 + (i / n) * TURN) * -0.62, y: Math.sin(Math.PI / 2 + (i / n) * TURN) * 0.66, z: 0 })))

/** Several nuclei: what they share gathers between them, what one of them lacks stays outside, on the others' side. */
function molecule(ids: number[], items: SharedItem[]) {
  const at = nucleiAt(ids.length)
  const places = new Map<number, Place>(), tips: Tip[] = []
  for (const { items: own, turn } of petals(items.filter((x) => x.all))) own.forEach((x, i) => {
    let sum = 0, mx = 0, my = 0
    ids.forEach((id, k) => { const s = graph[id].get(x.to)! ** 2; sum += s; mx += at[k].x * s; my += at[k].y * s })
    const angle = turn + noise(i, 0.618034) * 0.5
    const out = (1.25 - x.strength * 0.2) * (0.8 + Math.abs(noise(x.to, 0.754878)) * 0.4)
    const cx = (mx / sum) * 0.7, cy = (my / sum) * 0.7
    places.set(x.to, { x: cx + Math.cos(angle) * out * 0.3, y: cy + Math.sin(angle) * out * (ids.length > 2 ? 0.5 : 0.8), z: noise(x.to, 0.569840) * 0.45, cx, cy, cz: 0, spread: 0.28 })
  })
  for (const x of items.filter((x) => !x.all)) {
    const near = x.with.map((id) => at[ids.indexOf(id)])
    const cx = near.reduce((s, p) => s + p.x, 0) / near.length, cy = near.reduce((s, p) => s + p.y, 0) / near.length
    const away = Math.hypot(cx, cy) || 1
    const angle = Math.atan2(cy, cx) + noise(x.to, 0.618034) * 1.25
    const out = 0.2 + Math.abs(noise(x.to, 0.754878)) * 0.2
    places.set(x.to, { x: cx * (1 + 0.1 / away) + Math.cos(angle) * out, y: cy + Math.sin(angle) * out * 1.5, z: noise(x.to, 0.569840) * 0.5, cx, cy, cz: 0, spread: 0.22 })
  }
  return { places, tips }
}

/** `places`: id → where its cloud is and what it hangs from. `nuclei`: one place per id. `tips`: where each type's name goes. */
export function arrange(ids: number[], items: CloudItem[]) {
  // With one nucleus every item has a strength; with several they come from `around`, whole.
  const made = ids.length > 1 ? molecule(ids, items as SharedItem[])
    : atom(items, ids.length ? (x) => SHELL[x.strength!] : (x) => 0.3 + 0.75 * (1 - graph[x.to].size / mostPairs) ** 1.4)
  return { ...made, nuclei: nucleiAt(ids.length) }
}
