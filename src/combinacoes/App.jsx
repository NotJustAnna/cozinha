import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '@notjustanna/design-system'
import { HAS_SEASONS, CATS, CUISINES, affordable, byKey, current, entries, fold, graph, groupByCat, inSeason, isMeta, matchAll, pairingsOf, search } from './model.js'

const STRENGTH = { 1: 'Funciona', 2: 'Muito bom', 3: 'Clássico' }
const PRICE = { 1: 'Barato', 2: 'Médio', 3: 'Caro', 4: 'Luxo' }
const RARITY = { 1: 'Qualquer mercado ou feira', 2: 'Mercado grande ou hortifruti', 3: 'Loja especializada ou internet', 4: 'Raro: em geral só em São Paulo ou importado' }
const whereOf = (cost) => (cost.region ? `Comum na região (${cost.region}), difícil fora dela` : RARITY[cost.rarity])
const NO_LIMITS = { price: 4, rarity: 4 }
const DEFAULT_LIMITS = { price: 4, rarity: 3 } // what you'd have to travel for starts hidden
const SEASONS = ['primavera', 'verão', 'outono', 'inverno']
const Ctx = createContext(null)
const linkTo = (e) => '#/i/' + encodeURIComponent(e.key)

function useStored(name, initial) {
  const [value, set] = useState(() => {
    try { return (JSON.parse(localStorage.getItem(name)) || initial).flatMap(current).filter((k, i, all) => all.indexOf(k) === i) } catch { return initial }
  })
  useEffect(() => { try { localStorage.setItem(name, JSON.stringify(value)) } catch { /* private mode */ } }, [name, value])
  return [value, set]
}

function useLimits() {
  const [limits, set] = useState(() => {
    try {
      const ok = (n, otherwise) => ([1, 2, 3, 4].includes(n) ? n : otherwise)
      const v = JSON.parse(localStorage.getItem('pwbr-limites'))
      if (v) return { price: ok(v.price, 4), rarity: ok(v.rarity, 3) }
      return DEFAULT_LIMITS
    } catch { return DEFAULT_LIMITS }
  })
  useEffect(() => { try { localStorage.setItem('pwbr-limites', JSON.stringify(limits)) } catch { /* private mode */ } }, [limits])
  return [limits, set]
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

const Strength = ({ n }) => (
  <span className={'strength s' + n} role="img" aria-label={STRENGTH[n]} title={STRENGTH[n]}>
    {[1, 2, 3].map((i) => <i key={i} className={i <= n ? 'on' : ''} />)}
  </span>
)

// Only says something when an ingredient is dearer or rarer than usual.
function Cost({ cost }) {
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
  const set = (k) => (e) => setLimits({ ...limits, [k]: +e.target.value })
  return (
    <>
      <label>Orçamento <select value={limits.price} onChange={set('price')}>
        <option value={4}>Qualquer preço</option><option value={3}>Sem luxos</option>
        <option value={2}>Até preço médio</option><option value={1}>Só barato</option>
      </select></label>
      <label>Onde achar <select value={limits.rarity} onChange={set('rarity')}>
        <option value={1}>Mercado ou feira</option><option value={2}>No Brasil todo</option>
        <option value={3}>Até loja ou internet</option><option value={4}>Tudo, até o raro</option>
      </select></label>
    </>
  )
}

function AddButton({ entry }) {
  const { pot, toggle } = useContext(Ctx)
  const on = pot.includes(entry.key)
  return (
    <button className={'add' + (on ? ' on' : '')} onClick={() => toggle(entry.key)} aria-pressed={on}
      aria-label={`Combinar com ${entry.name}`} title={on ? 'Tirar da combinação' : 'Pôr na combinação'}><Icon name={on ? 'check' : 'plus'} size={16} /></button>
  )
}

function Row({ item }) {
  const target = item.to >= 0 ? entries[item.to] : null
  return (
    <li className={'row' + (item.strength >= 3 ? ' strong' : '')}>
      {item.strength && <Strength n={item.strength} />}
      {target ? <a href={linkTo(target)}>{item.text}{item.why && <small>{item.why}</small>}</a> : <span className="name">{item.text}</span>}
      <Cost cost={item.cost} />
      {target && <AddButton entry={target} />}
    </li>
  )
}

function Group({ group, limit, onOpen }) {
  return (
    <section className={'group c-' + group.id}>
      <h3>{group.label}<span>{group.items.length}</span></h3>
      <ul>{group.items.slice(0, limit).map((x, i) => <Row key={i} item={x} />)}</ul>
      {group.items.length > limit && <button className="more" onClick={onOpen}>Ver todos ({group.items.length})</button>}
    </section>
  )
}

/** Any list of ingredients, grouped by food type. Opening a type lists all of it; the
    open type is in the address, so the Back button closes it. Every filter sits in the
    sidebar: `filters` are the page's own, `extra` is a second list under the first. */
function Grouped({ items, limit = 12, showAll = false, extra = [], empty = 'Nada encontrado.', filters, filtersOn = 0 }) {
  const { limits, setLimits, params } = useContext(Ctx)
  const top = useRef(null)
  const cat = params.get('tipo') || ''
  const [open, setOpen] = useState(false) // small screens only; wide ones always show the sidebar
  const setCat = (id) => {
    setOpen(false)
    if (id === cat) return
    const next = new URLSearchParams(params)
    if (id) next.set('tipo', id)
    else next.delete('tipo')
    history.replaceState({ y: scrollY }, '') // where to return to on Back
    const query = next.toString()
    location.hash = location.hash.split('?')[0].replace(/^#?$/, '#/') + (query && '?' + query)
  }
  const last = useRef(cat)
  useEffect(() => {
    if (last.current === cat) return
    last.current = cat
    if (history.state?.y != null) scrollTo(0, history.state.y)
    else if (cat) top.current.scrollIntoView()
  }, [cat])
  const fits = (x) => showAll || affordable(x.cost, limits)
  const within = items.filter(fits)
  const others = extra.filter(fits)
  const hidden = items.length + extra.length - within.length - others.length
  const both = [...within, ...others]
  const types = groupByCat(both)
  const active = types.some((g) => g.id === cat) ? cat : ''
  const limited = showAll ? 0 : (limits.price !== DEFAULT_LIMITS.price) + (limits.rarity !== DEFAULT_LIMITS.rarity)
  const on = filtersOn + limited + (active ? 1 : 0)
  const list = (all, max) => (
    <div className={'groups' + (active ? ' single' : '')}>
      {groupByCat(all).filter((g) => !active || g.id === active)
        .map((g) => <Group key={g.id} group={g} limit={active ? Infinity : max} onOpen={() => setCat(g.id)} />)}
    </div>
  )
  return (
    <div className="layout" ref={top}>
      <button className="toggle" aria-expanded={open} onClick={() => setOpen(!open)}>Filtros{on > 0 && ` (${on})`}</button>
      <div className={'side' + (open ? ' open' : '')} role="group" aria-label="Filtros">
        {filters}
        {!showAll && <Limits />}
        <div className="cats" role="group" aria-label="Tipo de alimento">
          <button className={active ? '' : 'on'} aria-pressed={!active} onClick={() => setCat('')}>Tudo<span>{both.length}</span></button>
          {types.map((g) => (
            <button key={g.id} className={`c-${g.id}${active === g.id ? ' on' : ''}`} aria-pressed={active === g.id}
              onClick={() => setCat(active === g.id ? '' : g.id)}><b />{g.label}<span>{g.items.length}</span></button>
          ))}
        </div>
      </div>
      <div className="lists">
        {hidden > 0 && (
          <p className="dim">{hidden} {hidden === 1 ? 'escondido' : 'escondidos'} pelo orçamento e por onde achar. <button className="link" onClick={() => setLimits(NO_LIMITS)}>Mostrar tudo</button></p>
        )}
        {within.length ? list(within, limit) : <p className="dim">{items.length ? 'Nada dentro dos filtros.' : empty}</p>}
        {others.length > 0 && <><h2>Combina com todos menos um <span>{others.length}</span></h2>{list(others, 6)}</>}
      </div>
    </div>
  )
}

function Search() {
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const [open, setOpen] = useState(false)
  const input = useRef(null)
  const results = useMemo(() => search(q), [q])
  useEffect(() => {
    const on = (e) => {
      if (e.key === '/' && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); input.current.focus() }
    }
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  }, [])
  const go = (r) => { location.hash = linkTo(entries[r.id]); setQ(''); setOpen(false); input.current.blur() }
  const onKey = (e) => {
    if (e.key === 'Escape') setOpen(false)
    else if (e.key === 'Enter' && results[sel]) go(results[sel])
    else if (results.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault()
      setSel((sel + (e.key === 'ArrowDown' ? 1 : results.length - 1)) % results.length)
    }
  }
  const label = (id) => CATS.find((c) => c.id === entries[id].cat).label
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
function Tags({ items, common = false }) {
  const groups = [
    [common ? 'Cozinhas em comum' : 'Cozinhas', items.filter((x) => x.cat === 'cuisine')],
    [common ? 'Estações e sabores em comum' : 'Estações e sabores', items.filter((x) => x.cat === 'idea')],
  ].filter(([, list]) => list.length)
  return groups.map(([label, list]) => (
    <p className="tags" key={label}><span>{label}</span>{list.map((x) => {
      const name = x.text.replace(/^Cozinha (?=.)/, '')
      return x.to >= 0 ? <a key={x.text} href={linkTo(entries[x.to])}>{name}</a> : <i key={x.text}>{name}</i>
    })}</p>
  ))
}

function Home() {
  const [season, setSeason] = useState('')
  const [cuisine, setCuisine] = useState('')
  const items = useMemo(() => entries.filter((e) => !isMeta(e) && (!season || inSeason(e, season)) && (!cuisine || graph[e.id].has(+cuisine)))
    .map((e) => ({ text: e.name, to: e.id, cat: e.cat, cost: e.cost })).sort((a, b) => a.text.localeCompare(b.text, 'pt-BR')), [season, cuisine])
  return (
    <>
      <h1>O que você vai cozinhar?</h1>
      <p className="dim">Abra um ingrediente para ver o que combina com ele, ou toque em + em vários para achar o que combina com todos.</p>
      <Grouped items={items} limit={10} filtersOn={!!season + !!cuisine} filters={<>
        {HAS_SEASONS && <label>Estação <select value={season} onChange={(e) => setSeason(e.target.value)}>
          <option value="">Qualquer</option>
          {SEASONS.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
        </select></label>}
        {CUISINES.length > 0 && <label>Cozinha <select value={cuisine} onChange={(e) => setCuisine(e.target.value)}>
          <option value="">Qualquer</option>
          {CUISINES.map((c) => <option key={c.id} value={c.id}>{c.name.replace(/^Cozinha (?=.)/, '')}</option>)}
        </select></label>}
      </>} />
    </>
  )
}

function Entry({ entry }) {
  const { fav, toggleFav, pot, toggle, limits } = useContext(Ctx)
  const [q, setQ] = useState('')
  const [min, setMin] = useState(1)
  const [all, meta] = useMemo(() => {
    const list = pairingsOf(entry)
    return [list.filter((p) => !isMeta(p)), list.filter(isMeta)]
  }, [entry])
  const items = useMemo(() => all.filter((p) => p.strength >= min && fold(p.text).includes(fold(q))), [all, min, q])
  const cat = CATS.find((c) => c.id === entry.cat)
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
      <Grouped items={items} filtersOn={!!q + (min > 1)} filters={<>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrar a lista" aria-label="Filtrar a lista" />
        <label>Força <select value={min} onChange={(e) => setMin(+e.target.value)}>
          <option value={1}>Todas</option><option value={2}>Muito bom ou mais</option><option value={3}>Só clássicos</option>
        </select></label>
      </>} />
    </>
  )
}

function Combine() {
  const { pot } = useContext(Ctx)
  const ids = useMemo(() => pot.map((k) => byKey.get(k).id), [pot])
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
  const items = useMemo(() => fav.map((k) => byKey.get(k)).map((e) => ({ text: e.name, to: e.id, cat: e.cat, cost: e.cost })), [fav])
  return <><h1>Salvos</h1>{items.length ? <Grouped items={items} showAll /> : <p className="dim">Abra um ingrediente e toque em Salvar para guardá-lo aqui.</p>}</>
}

export default function App() {
  const [route, query = ''] = useHash().split('?')
  const params = new URLSearchParams(query)
  const [pot, setPot] = useStored('pwbr-pot', [])
  const [fav, setFav] = useStored('pwbr-fav', [])
  const [limits, setLimits] = useLimits()
  const flip = (set) => (k) => set((v) => (v.includes(k) ? v.filter((x) => x !== k) : [...v, k]))
  let key = ''
  try { key = route.startsWith('i/') ? decodeURIComponent(route.slice(2)) : '' } catch { /* bad link */ }
  const entry = byKey.get(current(key)[0])
  return (
    <Ctx.Provider value={{ params, pot, fav, limits, setLimits, toggle: flip(setPot), toggleFav: flip(setFav) }}>
      <div className="pw">
      <div className="pw-bar"><Search /><a href="#/saved">Salvos{fav.length > 0 && ` (${fav.length})`}</a></div>
      <div className="pw-main">{entry ? <Entry key={entry.id} entry={entry} /> : route === 'combine' ? <Combine /> : route === 'saved' ? <Saved /> : <Home />}</div>
      {pot.length > 0 && (
        <aside aria-label="Combinação">
          <div className="pot">{pot.map((k) => (
            <button key={k} className={'c-' + byKey.get(k).cat} onClick={() => flip(setPot)(k)} aria-label={`Tirar ${byKey.get(k).name}`}>{byKey.get(k).name} <Icon name="x" size={14} /></button>
          ))}</div>
          <button onClick={() => setPot([])}>Limpar</button>
          <a className="primary" href="#/combine">Ver combinações</a>
        </aside>
      )}
      </div>
    </Ctx.Provider>
  )
}
