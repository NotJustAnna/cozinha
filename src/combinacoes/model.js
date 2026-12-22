import data from './data.json'

export const CATS = data.cats.map(([id, label]) => ({ id, label }))

export const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

// Price and rarity, 1-4 each. Finished dishes may have none.
const rates = data.rates || {}
const rateOf = (raw) => (rates[raw] ? { price: rates[raw][0], rarity: rates[raw][1], region: data.regions?.[raw] } : null)
const effort = (x) => (x.cost ? x.cost.price + x.cost.rarity : 2)

/** Is it within the limits? Things without a rating always are. */
export const affordable = (cost, limits) => !cost || (cost.price <= limits.price && cost.rarity <= limits.rarity)

export const entries = data.entries.map((e, id) => ({
  id, key: e.n, name: e.n, cat: e.c, cost: rateOf(e.n), facts: e.f, see: e.see, avoid: e.no,
  note: e.note, recipes: e.r || [], combos: e.a.map((c) => c.map(([t, id]) => [t, id, rateOf(id >= 0 ? data.entries[id].n : t)])), mentionOnly: !!e.x,
  pairs: e.p.map(([text, strength, to, cat, why]) => ({
    why,
    text: text, strength, to, cat, cost: rateOf(to >= 0 ? data.entries[to].n : text),
  })),
}))
export const byKey = new Map(entries.map((e) => [e.key, e]))

// Cuisines, seasons and tastes describe an ingredient; they aren't something to cook
// with. They show as tags and filters, never among the things that go together.
const META = ['cuisine', 'idea']
export const isMeta = (x) => META.includes(x.cat)

export const current = (key) => (byKey.has(key) ? [key] : (data.renamed?.[key] || []).filter((k) => byKey.has(k)))

const names = [
  ...entries.map((e) => ({ name: e.name, id: e.id })),
  ...data.redirects.map((r) => ({ name: r.n, id: r.i, alias: true })),
].map((x) => ({ ...x, f: fold(x.name) }))

export function search(q, n = 10) {
  const f = fold(q.trim())
  if (!f) return []
  return names
    .filter((x) => x.f.includes(f))
    .sort((a, b) => b.f.startsWith(f) - a.f.startsWith(f) || a.f.length - b.f.length)
    .filter((x, i, all) => all.findIndex((y) => y.id === x.id) === i)
    .slice(0, n)
}

// Pairings count both ways: if A lists B, B goes with A.
export const graph = entries.map(() => new Map())
const join = (a, b, s) => graph[a].set(b, Math.max(graph[a].get(b) || 0, s))
for (const e of entries)
  for (const p of e.pairs)
    if (p.to >= 0 && p.to !== e.id) { join(e.id, p.to, p.strength); join(p.to, e.id, p.strength) }

export function groupByCat(items) {
  return CATS.map((c) => ({ ...c, items: items.filter((x) => x.cat === c.id) })).filter((g) => g.items.length)
}

const row = (id, strength) => ({ text: entries[id].name, to: id, strength, cat: entries[id].cat, cost: entries[id].cost })
// Between equally strong pairings, the cheaper and easier to find comes first.
const strongest = (a, b) => b.strength - a.strength || effort(a) - effort(b) || a.text.localeCompare(b.text, 'pt-BR')

// The entry's own list plus every other entry that names it.
export function pairingsOf(e) {
  const listed = new Set(e.pairs.map((p) => p.to))
  const reverse = [...graph[e.id]].filter(([id]) => !listed.has(id)).map(([id, s]) => ({ ...row(id, s), reverse: true }))
  return [...e.pairs, ...reverse].sort(strongest)
}

/** How two paired ingredients go together, whichever of them lists the other. */
export function pairBetween(a, b) {
  const said = [entries[a].pairs.find((p) => p.to === b), entries[b].pairs.find((p) => p.to === a)]
  return { strength: graph[a].get(b), why: said.find((p) => p?.why)?.why }
}

/** What surrounds a molecule: whatever goes with all of `ids`, and (`all: false`) with all but one. */
export function around(ids) {
  return entries.filter((e) => !isMeta(e) && !ids.includes(e.id)).map((e) => {
    const bonds = ids.filter((id) => graph[id].has(e.id))
    const total = bonds.reduce((sum, id) => sum + graph[id].get(e.id), 0)
    return { ...row(e.id, Math.round(total / bonds.length)), total, with: bonds, all: bonds.length === ids.length }
  }).filter((x) => x.with.length >= Math.max(1, ids.length - 1)).sort((a, b) => b.all - a.all || b.total - a.total || strongest(a, b))
}

// Every combination written down for some ingredient, once, as ids. Those with loose text can't be built.
const formulas = [...new Map(entries.flatMap((e) => e.combos).map((c) => [...new Set(c.map(([, id]) => id))])
  .filter((ids) => ids.length > 2 && ids.every((id) => id >= 0)).map((ids) => [[...ids].sort((a, b) => a - b).join(), ids])).values()]

/** Written combinations this one already completes, and what is missing for the nearest others. */
export function formulasFor(ids) {
  const holds = formulas.filter((f) => ids.every((id) => f.includes(id))).map((f) => f.filter((id) => !ids.includes(id)))
  return {
    done: formulas.some((f) => f.every((id) => ids.includes(id))),
    missing: holds.filter((left) => left.length).sort((a, b) => a.length - b.length).slice(0, 3),
  }
}

/** Anna's recipes that use every one of `ids`. */
export const recipesFor = (ids) => entries[ids[0]].recipes.filter(([, url]) => ids.every((id) => entries[id].recipes.some((r) => r[1] === url)))

export function matchAll(ids) {
  const score = new Map()
  for (const id of ids)
    for (const [to, s] of graph[id])
      if (!ids.includes(to)) score.set(to, [...(score.get(to) || []), s])
  const pick = (n) => [...score].filter(([, v]) => v.length === n)
    .map(([id, v]) => ({ ...row(id, Math.round(v.reduce((a, b) => a + b) / n)), total: v.reduce((a, b) => a + b) }))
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

export function inSeason(e, season) {
  const s = fold(e.facts['estação'] || '')
  return s.includes(fold(season)) || s.includes('ano todo')
}
