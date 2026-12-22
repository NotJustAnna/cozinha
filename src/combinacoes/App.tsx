import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, Dispatch, KeyboardEvent as KeyPress, ReactNode, SetStateAction } from 'react'
import { Icon } from '@notjustanna/design-system'
import { HAS_SEASONS, CATS, CUISINES, affordable, around, byKey, current, entries, fold, formulasFor, graph, groupByCat, inSeason, isMeta, matchAll, pairingsOf, recipesFor, search } from './model'
import type { Bounds, CloudItem, Entry as Ingredient, Item, Level, PairStrength, Rating, TypeGroup } from './model'
import Explorer from './Explorer'

const STRENGTH: Record<PairStrength, string> = { 1: 'Funciona', 2: 'Muito bom', 3: 'Clássico' }
const PRICE: Record<Level, string> = { 1: 'Barato', 2: 'Médio', 3: 'Caro', 4: 'Luxo' }
const RARITY: Record<Level, string> = { 1: 'Qualquer mercado ou feira', 2: 'Mercado grande ou hortifruti', 3: 'Loja especializada ou internet', 4: 'Raro: em geral só em São Paulo ou importado' }
const whereOf = (cost: Rating) => (cost.region ? `Comum na região (${cost.region}), difícil fora dela` : RARITY[cost.rarity])
const NO_LIMITS: Bounds = { price: 4, rarity: 4 }
const DEFAULT_LIMITS: Bounds = { price: 4, rarity: 3 } // what you'd have to travel for starts hidden
const SEASONS = ['primavera', 'verão', 'outono', 'inverno']

/** What every page shares. `pot` and `fav` hold ingredient keys. */
interface Shared {
  params: URLSearchParams, pot: string[], fav: string[], limits: Bounds
  setLimits: (limits: Bounds) => void, setPot: (keys: string[]) => void, toggle: (key: string) => void, toggleFav: (key: string) => void
}
const Ctx = createContext<Shared>(null!) // App always provides it
/** The keys in `pot` and `fav` were checked when they were read. */
const entryOf = (key: string) => byKey.get(key)!
const linkTo = (e: Ingredient) => '#/i/' + encodeURIComponent(e.key)
/** The cloud around one ingredient, or around several bonded together. */
const graphOf = (...es: Ingredient[]) => '#/' + (es.length ? '?' + new URLSearchParams(es.map((e) => ['foco', e.key])) : '')

function useStored(name: string, initial: string[]) {
  const [value, set] = useState<string[]>(() => {
    try { return ((JSON.parse(localStorage.getItem(name)!) || initial) as string[]).flatMap(current).filter((k, i, all) => all.indexOf(k) === i) } catch { return initial }
  })
  useEffect(() => { try { localStorage.setItem(name, JSON.stringify(value)) } catch { /* private mode */ } }, [name, value])
  return [value, set] as const
}

function useLimits() {
  const [limits, set] = useState<Bounds>(() => {
    try {
      const ok = (n: Level, otherwise: Level) => ([1, 2, 3, 4].includes(n) ? n : otherwise)
      const v: Bounds | null = JSON.parse(localStorage.getItem('pwbr-limites')!)
      if (v) return { price: ok(v.price, 4), rarity: ok(v.rarity, 3) }
      return DEFAULT_LIMITS
    } catch { return DEFAULT_LIMITS }
  })
  useEffect(() => { try { localStorage.setItem('pwbr-limites', JSON.stringify(limits)) } catch { /* private mode */ } }, [limits])
  return [limits, set] as const
}

function useHash() {
  const [hash, set] = useState(location.hash)
  useEffect(() => {
    let page = location.hash.split('?')[0]
    const on = () => {
      const next = location.hash.split('?')[0]
      set(location.hash)
      if (next !== page) scrollTo(0, 0) // opening a section of the same page scrolls itself
      page = next
    }
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  return hash.replace(/^#\/?/, '')
}

const Strength = ({ n }: { n: PairStrength }) => (
  <span className={'strength s' + n} role="img" aria-label={STRENGTH[n]} title={STRENGTH[n]}>
    {[1, 2, 3].map((i) => <i key={i} className={i <= n ? 'on' : ''} />)}
  </span>
)

// Only says something when an ingredient is dearer or rarer than usual.
function Cost({ cost }: { cost: Rating | null }) {
  if (!cost || (cost.price < 3 && cost.rarity < 3)) return null
  const label = `${PRICE[cost.price]}, ${whereOf(cost)}`
  return (
    <span className="cost" role="img" aria-label={label} title={label}>
      {cost.price >= 3 && 'R$' + '$'.repeat(cost.price - 1)}{cost.rarity >= 3 && <em>{cost.region ? `regional: ${cost.region}` : cost.rarity === 4 ? 'raro' : 'especializado'}</em>}
    </span>
  )
}

/** Budget and availability: one setting, shared by every page and remembered. */
function Limits() {
  const { limits, setLimits } = useContext(Ctx)
  const set = (k: keyof Bounds) => (e: ChangeEvent<HTMLSelectElement>) => setLimits({ ...limits, [k]: +e.target.value as Level })
  return (
    <>
      <label>Orçamento <select className={limits.price !== DEFAULT_LIMITS.price ? 'on' : ''} value={limits.price} onChange={set('price')}>
        <option value={4}>Qualquer preço</option><option value={3}>Sem luxos</option>
        <option value={2}>Até preço médio</option><option value={1}>Só barato</option>
      </select></label>
      <label>Onde achar <select className={limits.rarity !== DEFAULT_LIMITS.rarity ? 'on' : ''} value={limits.rarity} onChange={set('rarity')}>
        <option value={1}>Mercado ou feira</option><option value={2}>No Brasil todo</option>
        <option value={3}>Até loja ou internet</option><option value={4}>Tudo, até o raro</option>
      </select></label>
    </>
  )
}

function AddButton({ entry }: { entry: Ingredient }) {
  const { pot, toggle } = useContext(Ctx)
  const on = pot.includes(entry.key)
  return (
    <button className={'add' + (on ? ' on' : '')} onClick={() => toggle(entry.key)} aria-pressed={on}
      aria-label={`Combinar com ${entry.name}`} title={on ? 'Tirar da combinação' : 'Pôr na combinação'}><Icon name={on ? 'check' : 'plus'} size={16} /></button>
  )
}

function Row({ item }: { item: Item }) {
  const target = item.to >= 0 ? entries[item.to] : null
  return (
    <li className={'row' + (item.strength === 3 ? ' strong' : '')}>
      {item.strength && <Strength n={item.strength} />}
      {target ? <a href={linkTo(target)}>{item.text}{item.why && <small>{item.why}</small>}</a> : <span className="name">{item.text}</span>}
      <Cost cost={item.cost} />
      {target && <AddButton entry={target} />}
    </li>
  )
}

function Group({ group, limit, onOpen }: { group: TypeGroup, limit: number, onOpen: () => void }) {
  return (
    <section className={'group c-' + group.id}>
      <h3>{group.label}<span>{group.items.length}</span></h3>
      <ul>{group.items.slice(0, limit).map((x, i) => <Row key={i} item={x} />)}</ul>
      {group.items.length > limit && <button className="more" onClick={onOpen}>Ver todos ({group.items.length})</button>}
    </section>
  )
}

/** The open food type. It's in the address, so the Back button closes it. */
function useType() {
  const { params } = useContext(Ctx)
  const cat = params.get('tipo') || ''
  const setCat = (id: string) => {
    if (id === cat) return
    const next = new URLSearchParams(params)
    if (id) next.set('tipo', id)
    else next.delete('tipo')
    history.replaceState({ y: scrollY }, '') // where to return to on Back
    const query = next.toString()
    location.hash = location.hash.split('?')[0].replace(/^#?$/, '#/') + (query && '?' + query)
  }
  return [cat, setCat] as const
}

interface TypePickerProps { types: TypeGroup[], total: number, active: string, setCat: (id: string) => void }

/** The food types, as a dropdown. Their colours make it the graph's legend too. */
function TypePicker({ types, total, active, setCat }: TypePickerProps) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus() } }
    addEventListener('pointerdown', outside)
    addEventListener('focusin', outside)
    addEventListener('keydown', onKey)
    return () => {
      removeEventListener('pointerdown', outside)
      removeEventListener('focusin', outside)
      removeEventListener('keydown', onKey)
    }
  }, [open])
  const pick = (id: string) => { setOpen(false); button.current?.focus({ preventScroll: true }); setCat(id) }
  const now = types.find((g) => g.id === active)
  return (
    <div className="types" ref={box}>
      <button ref={button} className={'field' + (now ? ` on c-${now.id}` : '')} aria-expanded={open} onClick={() => setOpen(!open)}>
        {now ? <><b />{now.label}</> : 'Todos os tipos'}<span>{now ? now.items.length : total}</span><i className="arrow" />
      </button>
      {open && (
        <div className="cats" role="group" aria-label="Tipo de alimento">
          <button className={active ? '' : 'on'} aria-pressed={!active} onClick={() => pick('')}>Todos os tipos<span>{total}</span></button>
          {types.map((g) => (
            <button key={g.id} className={`c-${g.id}${active === g.id ? ' on' : ''}`} aria-pressed={active === g.id}
              onClick={() => pick(active === g.id ? '' : g.id)}><b />{g.label}<span>{g.items.length}</span></button>
          ))}
        </div>
      )}
    </div>
  )
}

/** Every filter, in a bar above the lists and the graph: `children` are the page's own. */
const Filters = ({ children, showAll = false, ...types }: TypePickerProps & { children?: ReactNode, showAll?: boolean }) => (
  <div className="filters" role="group" aria-label="Filtros">
    <TypePicker {...types} />
    {children}
    {!showAll && <Limits />}
  </div>
)

function Hidden({ count }: { count: number }) {
  const { setLimits } = useContext(Ctx)
  return count > 0 && (
    <p className="dim">{count} {count === 1 ? 'escondido' : 'escondidos'} pelo orçamento e por onde achar. <button className="link" onClick={() => setLimits(NO_LIMITS)}>Mostrar tudo</button></p>
  )
}

interface GroupedProps { items: Item[], limit?: number, showAll?: boolean, extra?: Item[], empty?: string, filters?: ReactNode }

/** Any list of ingredients, grouped by food type. Opening a type lists all of it.
    `filters` are the page's own, `extra` is a second list under the first. */
function Grouped({ items, limit = 12, showAll = false, extra = [], empty = 'Nada encontrado.', filters }: GroupedProps) {
  const { limits } = useContext(Ctx)
  const top = useRef<HTMLDivElement>(null)
  const [cat, setCat] = useType()
  const last = useRef(cat)
  useEffect(() => {
    if (last.current === cat) return
    last.current = cat
    if (history.state?.y != null) scrollTo(0, history.state.y)
    else if (cat) top.current?.scrollIntoView()
  }, [cat])
  const fits = (x: Item) => showAll || affordable(x.cost, limits)
  const within = items.filter(fits)
  const others = extra.filter(fits)
  const hidden = items.length + extra.length - within.length - others.length
  const both = [...within, ...others]
  const types = groupByCat(both)
  const active = types.some((g) => g.id === cat) ? cat : ''
  const list = (all: Item[], max: number) => (
    <div className={'groups' + (active ? ' single' : '')}>
      {groupByCat(all).filter((g) => !active || g.id === active)
        .map((g) => <Group key={g.id} group={g} limit={active ? Infinity : max} onOpen={() => setCat(g.id)} />)}
    </div>
  )
  return (
    <div className="layout" ref={top}>
      <Filters showAll={showAll} types={types} total={both.length} active={active} setCat={setCat}>{filters}</Filters>
      <div className="lists">
        <Hidden count={hidden} />
        {within.length ? list(within, limit) : <p className="dim">{items.length ? 'Nada dentro dos filtros.' : empty}</p>}
        {others.length > 0 && <><h2>Combina com todos menos um <span>{others.length}</span></h2>{list(others, 6)}</>}
      </div>
    </div>
  )
}

function Search({ hrefOf }: { hrefOf: (entry: Ingredient) => string }) {
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const results = useMemo(() => search(q), [q])
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === '/' && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName ?? '')) { e.preventDefault(); input.current?.focus() }
    }
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  }, [])
  const go = (r: { id: number }) => { location.hash = hrefOf(entries[r.id]); setQ(''); setOpen(false); input.current?.blur() }
  const onKey = (e: KeyPress) => {
    if (e.key === 'Escape') setOpen(false)
    else if (e.key === 'Enter' && results[sel]) go(results[sel])
    else if (results.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      setSel((sel + (e.key === 'ArrowDown' ? 1 : results.length - 1)) % results.length)
    }
  }
  const label = (id: number) => CATS.find((c) => c.id === entries[id].cat)?.label
  return (
    <div className="search" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <input ref={input} type="search" value={q} placeholder="Busque um ingrediente" aria-label="Buscar"
        onChange={(e) => { setQ(e.target.value); setSel(0); setOpen(true) }} onFocus={() => setOpen(true)} onKeyDown={onKey} />
      {open && q.trim() && (
        <div className="results">
          {results.map((r, i) => (
            <button key={i} className={`c-${entries[r.id].cat}${i === sel ? ' on' : ''}`} onClick={() => go(r)}>
              <b /><span>{r.name}{r.alias && <em> → {entries[r.id].name}</em>}</span><small>{label(r.id)}</small>
            </button>
          ))}
          {!results.length && <p>Nada com esse nome.</p>}
        </div>
      )}
    </div>
  )
}

/** The cuisines, seasons and tastes an ingredient belongs to. */
function Tags({ items, common = false }: { items: Item[], common?: boolean }) {
  const groups = ([
    [common ? 'Cozinhas em comum' : 'Cozinhas', items.filter((x) => x.cat === 'cuisine')],
    [common ? 'Estações e sabores em comum' : 'Estações e sabores', items.filter((x) => x.cat === 'idea')],
  ] as [label: string, list: Item[]][]).filter(([, list]) => list.length)
  return groups.map(([label, list]) => (
    <p className="tags" key={label}><span>{label}</span>{list.map((x) => {
      const name = x.text.replace(/^Cozinha (?=.)/, '')
      return x.to >= 0 ? <a key={x.text} href={linkTo(entries[x.to])}>{name}</a> : <i key={x.text}>{name}</i>
    })}</p>
  ))
}

const byName = (a: Item, b: Item) => a.text.localeCompare(b.text, 'pt-BR')
const itemOf = (e: Ingredient): Item => ({ text: e.name, to: e.id, cat: e.cat, cost: e.cost })
const INGREDIENTS = entries.filter((e) => !isMeta(e)).map(itemOf).sort(byName)

const MinStrength = ({ min, setMin }: { min: number, setMin: (min: number) => void }) => (
  <label>Força <select className={min > 1 ? 'on' : ''} value={min} onChange={(e) => setMin(+e.target.value)}>
    <option value={1}>Qualquer força</option><option value={2}>Muito bom ou mais</option><option value={3}>Só clássicos</option>
  </select></label>
)

const Views = ({ list = false }: { list?: boolean }) => (
  <nav className="views" aria-label="Modo de ver">
    <a href="#/" aria-current={list ? undefined : 'page'}>Explorar</a>
    <a href="#/lista" aria-current={list ? 'page' : undefined}>Lista</a>
  </nav>
)

/** What the ingredients put together so far lead to: Anna's recipes, and what completes a known combination. */
function Leads({ ids, onAdd }: { ids: number[], onAdd: (ids: number[]) => void }) {
  const recipes = recipesFor(ids)
  const { done, missing } = useMemo(() => formulasFor(ids), [ids])
  const more = ids.length > 1 ? missing : []
  if (!recipes.length && !more.length && !done) return null
  return (
    <>
      {done && <p className="done"><Icon name="check" size={16} /> Combinação completa</p>}
      {recipes.length > 0 && <p className="tags"><span>Vira</span>{recipes.slice(0, 3).map(([title, url]) => <a key={url} href={url}>{title}</a>)}</p>}
      {more.length > 0 && <p className="tags"><span>Fecha com</span>{more.map((left) => (
        <button key={left.join()} onClick={() => onAdd(left)}>{left.map((id) => entries[id].name).join(' + ')}</button>
      ))}</p>}
    </>
  )
}

/** The explorer: a cloud of everything, or of what goes with the ingredients in the address (`foco`). */
function Explore() {
  const { params, limits, setPot } = useContext(Ctx)
  const [min, setMin] = useState(1)
  const [cat, setCat] = useType()
  const address = params.getAll('foco').join('\n')
  const nuclei = useMemo(() => [...new Set(address.split('\n').flatMap(current).map(entryOf).filter((e) => !isMeta(e)))], [address])
  const ids = useMemo(() => nuclei.map((e) => e.id), [nuclei])
  const all = useMemo<CloudItem[]>(() => (ids.length > 1 ? around(ids)
    : ids.length ? pairingsOf(nuclei[0]).filter((p) => p.to >= 0 && p.to !== ids[0] && !isMeta(p)).map((p) => ({ ...p, strength: graph[ids[0]].get(p.to), all: true }))
      : INGREDIENTS), [ids])
  const strong = useMemo(() => (ids.length ? all.filter((p) => (p.strength ?? 0) >= min) : all), [all, ids, min])
  const within = useMemo(() => strong.filter((x) => affordable(x.cost, limits)), [strong, limits])
  const shared = useMemo(() => within.filter((x) => x.all !== false), [within])
  const types = groupByCat(shared)
  const active = types.some((g) => g.id === cat) ? cat : ''
  const items = useMemo(() => (active ? within.filter((x) => x.cat === active) : within), [within, active])
  const hidden = strong.filter((x) => x.all !== false).length - shared.length
  const go = (list: Ingredient[]) => { location.hash = graphOf(...list) }
  // Bonding is combining: the same ingredients follow to the other pages.
  const bond = (next: number[]) => { const list = [...new Set([...ids, ...next])].map((id) => entries[id]); setPot(list.map((e) => e.key)); go(list) }
  const drop = (id: number) => { const list = nuclei.filter((e) => e.id !== id); setPot(list.length > 1 ? list.map((e) => e.key) : []); go(list) }
  const type = nuclei.length === 1 && CATS.find((c) => c.id === nuclei[0].cat)
  return (
    <>
      <div className="head">
        <div>
          {type && <p className={'tag c-' + type.id}><b />{type.label}</p>}
          <h1>{!nuclei.length ? 'O que você vai cozinhar?' : nuclei.length === 1 ? nuclei[0].name : nuclei.map((e, i) => (
            <span key={e.id} className="part">{i > 0 && ' + '}{e.name}<button onClick={() => drop(e.id)} aria-label={`Tirar ${e.name}`} title={`Tirar ${e.name}`}><Icon name="x" size={14} /></button></span>
          ))}</h1>
        </div>
        {nuclei.length > 0 && (
          <div className="tools">
            {nuclei.length === 1 ? <a className="button" href={linkTo(nuclei[0])}>Abrir a página</a>
              : <a className="button" href="#/combine" onClick={() => setPot(nuclei.map((e) => e.key))}>Ver em lista</a>}
            <a className="button" href="#/">Recomeçar</a>
          </div>
        )}
        <Views />
      </div>
      <p className="dim">{!nuclei.length ? 'Abra um ingrediente, ou jogue um em cima do outro.'
        : nuclei.length === 1 ? `${shared.length} ${shared.length === 1 ? 'combinação' : 'combinações'}, ${shared.filter((x) => x.strength === 3).length} clássicas`
          : shared.length ? `${shared.length} ${shared.length === 1 ? 'combina' : 'combinam'} com ${nuclei.length === 2 ? 'os dois' : 'todos'}` : 'Nada combina com todos.'}</p>
      <div className="layout exploring">
        <Filters types={types} total={shared.length} active={active} setCat={setCat}>
          {nuclei.length > 0 && <MinStrength min={min} setMin={setMin} />}
        </Filters>
        <Hidden count={hidden} />
        <Explorer nuclei={ids} items={items} strengthNames={STRENGTH} hrefWith={(id) => graphOf(entries[id])} pageOf={linkTo}
          onOpen={(id) => go([entries[id]])} onType={setCat} onSplit={drop}
          onFuse={(id, onto) => bond(onto == null || ids.length ? [id] : [onto, id])}>
          {ids.length > 0 && <Leads ids={ids} onAdd={bond} />}
        </Explorer>
      </div>
    </>
  )
}

function List() {
  const [season, setSeason] = useState('')
  const [cuisine, setCuisine] = useState('')
  const items = useMemo(() => INGREDIENTS.filter(({ to }) => (!season || inSeason(entries[to], season)) && (!cuisine || graph[to].has(+cuisine))), [season, cuisine])
  return (
    <>
      <div className="head"><h1>O que você vai cozinhar?</h1><Views list /></div>
      <p className="dim">Abra um ingrediente para ver o que combina com ele, ou toque em + em vários para achar o que combina com todos.</p>
      <Grouped items={items} limit={10} filters={<>
        {HAS_SEASONS && <label>Estação <select className={season ? 'on' : ''} value={season} onChange={(e) => setSeason(e.target.value)}>
          <option value="">Qualquer</option>
          {SEASONS.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
        </select></label>}
        {CUISINES.length > 0 && <label>Cozinha <select className={cuisine ? 'on' : ''} value={cuisine} onChange={(e) => setCuisine(e.target.value)}>
          <option value="">Qualquer</option>
          {CUISINES.map((c) => <option key={c.id} value={c.id}>{c.name.replace(/^Cozinha (?=.)/, '')}</option>)}
        </select></label>}
      </>} />
    </>
  )
}

function Entry({ entry }: { entry: Ingredient }) {
  const { fav, toggleFav, pot, toggle, limits } = useContext(Ctx)
  const [q, setQ] = useState('')
  const [min, setMin] = useState(1)
  const [all, meta] = useMemo(() => {
    const list = pairingsOf(entry)
    return [list.filter((p) => !isMeta(p)), list.filter(isMeta)]
  }, [entry])
  const items = useMemo(() => all.filter((p) => p.strength >= min && fold(p.text).includes(fold(q))), [all, min, q])
  const cat = CATS.find((c) => c.id === entry.cat)!
  const facts = Object.entries(entry.facts)
  if (entry.cost) facts.push(['preço', PRICE[entry.cost.price]], ['onde achar', whereOf(entry.cost)])
  // The open ingredient itself doesn't count: you are already looking at it.
  const combos = entry.combos.filter((c) => c.every(([, id, cost]) => id === entry.id || affordable(cost, limits)))
  return (
    <>
      <p className={'tag c-' + cat.id}><b />{cat.label}</p>
      <h1>{entry.name}</h1>
      <div className="tools">
        <button className="primary" onClick={() => toggle(entry.key)}>{pot.includes(entry.key) ? 'Tirar da combinação' : 'Pôr na combinação'}</button>
        <button onClick={() => toggleFav(entry.key)} aria-pressed={fav.includes(entry.key)}>{fav.includes(entry.key) ? '★ Salvo' : '☆ Salvar'}</button>
        {!isMeta(entry) && <a className="button" href={graphOf(entry)}>Explorar</a>}
      </div>
      {entry.note && <p className="note">{entry.note}</p>}
      {entry.mentionOnly && <p className="dim">Não tem lista própria: aqui aparece tudo que cita este item.</p>}
      {facts.length > 0 && <dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
      <Tags items={meta} />
      {entry.avoid && <p className="avoid"><strong>Evite:</strong> {entry.avoid}</p>}
      {combos.length > 0 && (
        <details open={combos.length <= 8}>
          <summary>Combinações que funcionam <span>{combos.length < entry.combos.length ? `${combos.length} de ${entry.combos.length}` : combos.length}</span></summary>
          <ul className="combos">{combos.map((c, i) => (
            <li key={i}>{c.map(([t, id], j) => (
              <span key={j}>{j > 0 && ' + '}{id >= 0 && id !== entry.id ? <a href={linkTo(entries[id])}>{t}</a> : t}</span>
            ))}</li>
          ))}</ul>
        </details>
      )}
      {entry.recipes.length > 0 && (
        <p className="tags"><span>Receitas da Anna</span>{entry.recipes.map(([title, url]) => <a key={url} href={url}>{title}</a>)}</p>
      )}
      <h2>{isMeta(entry) ? 'Ingredientes típicos' : 'Combina com'}</h2>
      <Grouped items={items} filters={<>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrar a lista" aria-label="Filtrar a lista" />
        <MinStrength min={min} setMin={setMin} />
      </>} />
    </>
  )
}

function Combine() {
  const { pot } = useContext(Ctx)
  const ids = useMemo(() => pot.map((k) => entryOf(k).id), [pot])
  const { all, most, meta, unpaired } = useMemo(() => matchAll(ids), [ids])
  if (!ids.length) return <><h1>Combinar ingredientes</h1><p className="dim">Toque em + ao lado de um ingrediente para começar.</p></>
  return (
    <>
      <h1>{ids.map((i) => entries[i].name).join(' + ')}</h1>
      {unpaired.length > 0 && (
        <p className="dim">Sem combinação registrada: {unpaired.map(([a, b]) => `${entries[a].name} com ${entries[b].name}`).join('; ')}.</p>
      )}
      <Tags items={meta} common={ids.length > 1} />
      <h2>{ids.length > 1 ? 'Combina com todos' : 'Combina com'} <span>{all.length}</span></h2>
      <Grouped items={all} extra={most} empty="Nada combina com todos. Tente tirar um." />
    </>
  )
}

function Saved() {
  const { fav } = useContext(Ctx)
  const items = useMemo(() => fav.map((k) => itemOf(entryOf(k))), [fav])
  return <><h1>Salvos</h1>{items.length ? <Grouped items={items} showAll /> : <p className="dim">Abra um ingrediente e toque em Salvar para guardá-lo aqui.</p>}</>
}

export default function App() {
  const [route, query = ''] = useHash().split('?')
  const params = new URLSearchParams(query)
  const [pot, setPot] = useStored('pwbr-pot', [])
  const [fav, setFav] = useStored('pwbr-fav', [])
  const [limits, setLimits] = useLimits()
  const flip = (set: Dispatch<SetStateAction<string[]>>) => (k: string) => set((v) => (v.includes(k) ? v.filter((x) => x !== k) : [...v, k]))
  let key = ''
  try { key = route.startsWith('i/') ? decodeURIComponent(route.slice(2)) : '' } catch { /* bad link */ }
  const entry = byKey.get(current(key)[0])
  const exploring = !entry && !['combine', 'saved', 'lista'].includes(route)
  return (
    <Ctx.Provider value={{ params, pot, fav, limits, setLimits, setPot, toggle: flip(setPot), toggleFav: flip(setFav) }}>
      <div className="pw">
      <div className="pw-bar"><Search hrefOf={exploring ? (e) => (isMeta(e) ? linkTo(e) : graphOf(e)) : linkTo} /><a href="#/saved">Salvos{fav.length > 0 && ` (${fav.length})`}</a></div>
      <div className="pw-main">{entry ? <Entry key={entry.id} entry={entry} /> : route === 'combine' ? <Combine /> : route === 'saved' ? <Saved /> : exploring ? <Explore /> : <List />}</div>
      {pot.length > 0 && !(exploring && params.has('foco')) && (
        <aside aria-label="Combinação">
          <div className="pot">{pot.map((k) => (
            <button key={k} className={'c-' + entryOf(k).cat} onClick={() => flip(setPot)(k)} aria-label={`Tirar ${entryOf(k).name}`}>{entryOf(k).name} <Icon name="x" size={14} /></button>
          ))}</div>
          <button onClick={() => setPot([])}>Limpar</button>
          {route === 'combine' ? null : <a className="primary" href="#/combine">Ver combinações</a>}
          <a className="button" href={graphOf(...pot.map(entryOf))}>Explorar</a>
        </aside>
      )}
      </div>
    </Ctx.Provider>
  )
}
