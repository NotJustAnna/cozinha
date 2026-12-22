import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '@notjustanna/design-system'
import { CATS, around, entries, graph, pairBetween } from './model.js'
import { Cloud } from './engine.js'

const IDLE = { hot: null, auto: false, held: false, armed: null, breaking: null }
const catName = new Map(CATS.map((c) => [c.id, c.label]))
const plural = (n) => `${n} ${n === 1 ? 'combinação' : 'combinações'}`

/** What is said about the ingredient being observed: how it goes with each nucleus, and why. */
function Card({ id, nuclei, state, strengthNames, hrefWith, onFuse, bind }) {
  const { auto, armed, held } = state
  const e = entries[id]
  const shared = useMemo(() => (armed == null ? 0 : around([...(nuclei.length ? nuclei : [armed]), id]).filter((x) => x.all).length), [armed, id, nuclei])
  const classics = useMemo(() => [...graph[id]].filter(([, s]) => s === 3).slice(0, 4).map(([to]) => entries[to].name), [id])
  const paired = nuclei.filter((n) => graph[n].has(id)), missing = nuclei.filter((n) => !graph[n].has(id))
  return (
    <div className={`card c-${e.cat}${auto ? ' auto' : ''}${armed != null ? ' armed' : ''}`} ref={bind}>
      <div className="card-top">
        <a href={hrefWith(id)} draggable={false}>{e.name}</a>
        {nuclei.length > 0 && !auto && !held && <button onClick={() => onFuse(id)} aria-label={`Juntar ${e.name}`} title="Juntar"><Icon name="plus" size={16} /></button>}
      </div>
      {armed != null ? <p><strong>Solte para juntar.</strong> {shared ? `${shared} em comum` : 'Nada em comum'}{!nuclei.length && ` com ${entries[armed].name}`}.</p>
        : nuclei.length ? <>
          {paired.map((n) => {
            const { strength, why } = pairBetween(n, id)
            return <p key={n}><strong>{nuclei.length > 1 ? `Com ${entries[n].name}` : strengthNames[strength]}</strong>{why && `: ${why}`}</p>
          })}
          {missing.map((n) => <p key={n}>Sem par com {entries[n].name}.</p>)}
        </> : <p><strong>{plural(graph[id].size)}</strong>{classics.length > 0 && `. Clássico com ${classics.join(', ')}`}</p>}
    </div>
  )
}

/** The ingredients as an atom's cloud. `nuclei` are ids: none shows everything, one shows what
    goes with it, several show what they share. `children` sits in the corner of the stage. */
export default function Explorer({ nuclei, items, strengthNames, hrefWith, pageOf, onOpen, onFuse, onSplit, onType, children }) {
  const stage = useRef(null), cloud = useRef(null), ink = useRef(null), engine = useRef(null)
  const [state, setState] = useState(IDLE)
  const act = useRef(null)
  act.current = { onOpen, onFuse, onSplit, onType }
  const els = useRef(new Map()), cores = useRef(new Map()), tipEls = useRef(new Map())

  useEffect(() => {
    const e = new Cloud(stage.current, { cloud: cloud.current, ink: ink.current }, {
      change: setState,
      open: (id) => act.current.onOpen(id),
      fuse: (id, onto) => act.current.onFuse(id, onto),
      split: (id) => act.current.onSplit(id),
      type: (cat) => act.current.onType(cat),
    })
    Object.assign(e, { els: els.current, cores: cores.current, tipEls: tipEls.current })
    engine.current = e
    return () => e.destroy()
  }, [])
  const key = nuclei.join()
  useEffect(() => { engine.current.setScene(nuclei, items) }, [key, items])

  const keep = (map, id) => (el) => { map.current.set(id, el); return () => map.current.delete(id) }
  const bindCard = (el) => { if (engine.current) { engine.current.cardEl = el; engine.current.placeCard() } }
  useLayoutEffect(() => () => { if (engine.current) engine.current.cardEl = null }, [])
  const types = useMemo(() => {
    const whole = items.filter((x) => x.all !== false)
    return nuclei.length > 1 ? [] : CATS.map((c) => [c.id, whole.filter((x) => x.cat === c.id).length]).filter(([, n]) => n)
  }, [items, key])
  const { hot, breaking } = state

  return (
    <div className="stage" ref={stage} role="group" aria-label="Nuvem de combinações">
      <canvas ref={cloud} aria-hidden="true" />
      <canvas ref={ink} aria-hidden="true" />
      {types.length > 1 && types.map(([cat, n]) => <span key={cat} data-type={cat} aria-hidden="true" className={`tip c-${cat}`} ref={keep(tipEls, cat)}>{catName.get(cat)} <small>{n}</small></span>)}
      {items.map(({ to: id, text, strength }) => (
        <a key={id} ref={keep(els, id)} href={hrefWith(id)} draggable={false} className={'name' + (strength === 3 ? ' strong' : '')}
          tabIndex={nuclei.length ? undefined : -1} aria-label={nuclei.length ? `${text}, ${strengthNames[strength]}` : text}
          onFocus={(e) => e.currentTarget.matches(':focus-visible') && engine.current.observe(id)} onBlur={() => engine.current?.observe(null)}>{text}</a>
      ))}
      {nuclei.map((id) => (
        <a key={id} data-nucleus={id} ref={keep(cores, id)} href={pageOf(entries[id])} draggable={false} title="Abrir a página"
          className={`core c-${entries[id].cat}${nuclei.length > 1 ? ' small' : ''}${breaking === id ? ' breaking' : ''}`}>{entries[id].name}</a>
      ))}
      {hot != null && <Card key={hot} id={hot} nuclei={nuclei} state={state} strengthNames={strengthNames} hrefWith={hrefWith} onFuse={onFuse} bind={bindCard} />}
      {!items.length && <p className="dim nothing">Nada dentro dos filtros.</p>}
      {children && <div className="hud" data-keep>{children}</div>}
      <div className="zoom" data-keep role="group" aria-label="Zoom">
        <button onClick={() => engine.current.zoomBy(1.4)} aria-label="Aproximar" title="Aproximar (Ctrl + rolagem)"><Icon name="plus" size={16} /></button>
        <button onClick={() => engine.current.zoomBy(1 / 1.4)} aria-label="Afastar" title="Afastar (Ctrl + rolagem)"><i /></button>
      </div>
    </div>
  )
}
