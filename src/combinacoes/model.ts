import file from './data.json'

/** The food types. Cuisines and "ideas" (seasons, tastes) are not food, but have entries too. */
export type FoodType = 'meat' | 'fish' | 'veg' | 'fruit' | 'herb' | 'spice' | 'dairy' | 'grain' | 'nut'
  | 'sauce' | 'sweet' | 'drink' | 'dish' | 'snack' | 'other' | 'cuisine' | 'idea'
/** 1 works, 2 is very good, 3 is a classic. */
export type PairStrength = 1 | 2 | 3
export type Level = 1 | 2 | 3 | 4
/** The most one is willing to pay, and how far to go for it. */
export interface Bounds { price: Level, rarity: Level }
export interface Rating extends Bounds { region?: string }

/** Anything in a list: an entry (`to` is its id) or loose text (`to` is negative). */
export interface Item { text: string, to: number, cat: FoodType, cost: Rating | null, strength?: PairStrength, why?: string }
export interface Pairing extends Item { strength: PairStrength, reverse?: boolean }
/** What surrounds the chosen ingredients: `with` are the ones it goes with, `all` when that's every one. */
export interface CloudItem extends Item { with?: number[], all?: boolean }
export interface SharedItem extends Pairing { with: number[], all: boolean, total: number }
export interface TypeGroup<T = Item> { id: FoodType, label: string, items: T[] }

export type Recipe = [title: string, url: string]
type ComboPart = [text: string, id: number, cost: Rating | null]
export interface Entry {
  id: number, key: string, name: string, cat: FoodType, cost: Rating | null, facts: Record<string, string>
  see?: string, avoid?: string, note?: string, recipes: Recipe[], combos: ComboPart[][], mentionOnly: boolean, pairs: Pairing[]
}

/** data.json, which keeps its keys short. */
interface Data {
  cats: [id: FoodType, label: string][]
  entries: {
    n: string, c: FoodType, f: Record<string, string>, see?: string, no?: string, note?: string, r?: Recipe[], x?: boolean
    p: [text: string, strength: PairStrength, to: number, cat: FoodType, why: string][]
    a: [text: string, id: number][][]
  }[]
  redirects: { n: string, i: number }[]
  rates?: Record<string, [price: Level, rarity: Level]>
  regions?: Record<string, string>
  renamed?: Record<string, string[]>
}
// TypeScript reads the file's tuples as plain arrays, so it can't check this by itself.
const data = file as unknown as Data

export const CATS = data.cats.map(([id, label]) => ({ id, label }))

export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

// Price and rarity, 1-4 each. Finished dishes may have none.
const rates = data.rates || {}
const rateOf = (raw: string): Rating | null => (rates[raw] ? { price: rates[raw][0], rarity: rates[raw][1], region: data.regions?.[raw] } : null)
const effort = (x: Item) => (x.cost ? x.cost.price + x.cost.rarity : 2)

/** Is it within the limits? Things without a rating always are. */
export const affordable = (cost: Rating | null, limits: Bounds) => !cost || (cost.price <= limits.price && cost.rarity <= limits.rarity)

export const entries = data.entries.map((e, id): Entry => ({
  id, key: e.n, name: e.n, cat: e.c, cost: rateOf(e.n), facts: e.f, see: e.see, avoid: e.no,
  note: e.note, recipes: e.r || [], combos: e.a.map((c) => c.map(([t, id]): ComboPart => [t, id, rateOf(id >= 0 ? data.entries[id].n : t)])), mentionOnly: !!e.x,
  pairs: e.p.map(([text, strength, to, cat, why]) => ({
    why,
    text: text, strength, to, cat, cost: rateOf(to >= 0 ? data.entries[to].n : text),
  })),
}))
export const byKey = new Map(entries.map((e) => [e.key, e]))

// Cuisines, seasons and tastes describe an ingredient; they aren't something to cook
// with. They show as tags and filters, never among the things that go together.
const META: FoodType[] = ['cuisine', 'idea']
export const isMeta = (x: { cat: FoodType }) => META.includes(x.cat)

export const current = (key: string) => (byKey.has(key) ? [key] : (data.renamed?.[key] || []).filter((k) => byKey.has(k)))

const names = ([
  ...entries.map((e) => ({ name: e.name, id: e.id })),
  ...data.redirects.map((r) => ({ name: r.n, id: r.i, alias: true })),
] as { name: string, id: number, alias?: boolean }[]).map((x) => ({ ...x, f: fold(x.name) }))

export function search(q: string, n = 10) {
  const f = fold(q.trim())
  if (!f) return []
  return names
    .filter((x) => x.f.includes(f))
    .sort((a, b) => Number(b.f.startsWith(f)) - Number(a.f.startsWith(f)) || a.f.length - b.f.length)
    .filter((x, i, all) => all.findIndex((y) => y.id === x.id) === i)
    .slice(0, n)
}

// Pairings count both ways: if A lists B, B goes with A.
export const graph = entries.map(() => new Map<number, PairStrength>())
const join = (a: number, b: number, s: PairStrength) => graph[a].set(b, Math.max(graph[a].get(b) || 0, s) as PairStrength)
for (const e of entries)
  for (const p of e.pairs)
    if (p.to >= 0 && p.to !== e.id) { join(e.id, p.to, p.strength); join(p.to, e.id, p.strength) }

export function groupByCat<T extends Item>(items: T[]): TypeGroup<T>[] {
  return CATS.map((c) => ({ ...c, items: items.filter((x) => x.cat === c.id) })).filter((g) => g.items.length)
}

const row = (id: number, strength: PairStrength): Pairing => ({ text: entries[id].name, to: id, strength, cat: entries[id].cat, cost: entries[id].cost })
// Between equally strong pairings, the cheaper and easier to find comes first.
const strongest = (a: Pairing, b: Pairing) => b.strength - a.strength || effort(a) - effort(b) || a.text.localeCompare(b.text, 'pt-BR')

// The entry's own list plus every other entry that names it.
export function pairingsOf(e: Entry): Pairing[] {
  const listed = new Set(e.pairs.map((p) => p.to))
  const reverse = [...graph[e.id]].filter(([id]) => !listed.has(id)).map(([id, s]) => ({ ...row(id, s), reverse: true }))
  return [...e.pairs, ...reverse].sort(strongest)
}

/** How two paired ingredients go together, whichever of them lists the other. */
export function pairBetween(a: number, b: number) {
  const said = [entries[a].pairs.find((p) => p.to === b), entries[b].pairs.find((p) => p.to === a)]
  return { strength: graph[a].get(b)!, why: said.find((p) => p?.why)?.why }
}

/** What surrounds a molecule: whatever goes with all of `ids`, and (`all: false`) with all but one. */
export function around(ids: number[]): SharedItem[] {
  return entries.filter((e) => !isMeta(e) && !ids.includes(e.id)).map((e) => {
    const bonds = ids.filter((id) => graph[id].has(e.id))
    const total = bonds.reduce((sum, id) => sum + graph[id].get(e.id)!, 0)
    return { ...row(e.id, Math.round(total / bonds.length) as PairStrength), total, with: bonds, all: bonds.length === ids.length }
  }).filter((x) => x.with.length >= Math.max(1, ids.length - 1)).sort((a, b) => Number(b.all) - Number(a.all) || b.total - a.total || strongest(a, b))
}

// Every combination written down for some ingredient, once, as ids. Those with loose text can't be built.
const formulas = [...new Map(entries.flatMap((e) => e.combos).map((c) => [...new Set(c.map(([, id]) => id))])
  .filter((ids) => ids.length > 2 && ids.every((id) => id >= 0)).map((ids): [string, number[]] => [[...ids].sort((a, b) => a - b).join(), ids])).values()]

/** Written combinations this one already completes, and what is missing for the nearest others. */
export function formulasFor(ids: number[]) {
  const holds = formulas.filter((f) => ids.every((id) => f.includes(id))).map((f) => f.filter((id) => !ids.includes(id)))
  return {
    done: formulas.some((f) => f.every((id) => ids.includes(id))),
    missing: holds.filter((left) => left.length).sort((a, b) => a.length - b.length).slice(0, 3),
  }
}

/** Anna's recipes that use every one of `ids`. */
export const recipesFor = (ids: number[]) => entries[ids[0]].recipes.filter(([, url]) => ids.every((id) => entries[id].recipes.some((r) => r[1] === url)))

export function matchAll(ids: number[]) {
  const score = new Map<number, number[]>()
  for (const id of ids)
    for (const [to, s] of graph[id])
      if (!ids.includes(to)) score.set(to, [...(score.get(to) || []), s])
  const pick = (n: number) => [...score].filter(([, v]) => v.length === n)
    .map(([id, v]) => ({ ...row(id, Math.round(v.reduce((a, b) => a + b) / n) as PairStrength), total: v.reduce((a, b) => a + b) }))
    .sort((a, b) => b.total - a.total || effort(a) - effort(b) || a.text.localeCompare(b.text, 'pt-BR'))
  const unpaired = ids.flatMap((a, i) => ids.slice(i + 1).filter((b) => !graph[a].has(b)).map((b) => [a, b]))
  const all = pick(ids.length)
  return {
    all: all.filter((x) => !isMeta(x)), meta: all.filter(isMeta), unpaired,
    most: ids.length > 2 ? pick(ids.length - 1).filter((x) => !isMeta(x)) : [],
  }
}

export const CUISINES = entries.filter((e) => e.cat === 'cuisine').sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))

export const HAS_SEASONS = entries.some((e) => e.facts['estação'])

export function inSeason(e: Entry, season: string) {
  const s = fold(e.facts['estação'] || '')
  return s.includes(fold(season)) || s.includes('ano todo')
}
