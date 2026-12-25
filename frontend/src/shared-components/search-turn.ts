import { createContext, type RefObject, useLayoutEffect, useRef, useState } from 'react'

import { EASE_OUT } from '@/infra/motion'

const OPEN_MS = 200
const CLOSE_MS = 150
const WORDS_AT = 0.97
export const BUTTON_ICON = 18
export const FIELD_ICON = 16

export interface SearchTurn {
  on: boolean
  turning: boolean
}

type Frame = Partial<Record<'opacity' | 'clipPath' | 'transform', string>>
type Moves = Map<Element, Animation>

export const SearchTurnContext = createContext<SearchTurn>({ on: false, turning: false })

function growth(root: HTMLElement): { ring: [Frame, Frame]; field: [Frame, Frame]; icon: Frame; glass: Element; input: Element } | null {
  const button = root.querySelector<HTMLElement>('[data-search-opener]')
  const field = root.querySelector<HTMLElement>('[data-search-field]')
  const input = field?.querySelector('input')
  const glass = field?.querySelector('svg')
  if (!button || !field || !input || !glass) return null
  const from = button.getBoundingClientRect()
  const to = field.getBoundingClientRect()
  const scale = to.width / field.offsetWidth || 1
  const middle = { x: ((from.left + from.right) / 2 - to.left) / scale, y: ((from.top + from.bottom) / 2 - to.top) / scale }
  const [w, h] = [button.offsetWidth / 2, button.offsetHeight / 2]
  const sides = [middle.y - h, field.offsetWidth - middle.x - w, field.offsetHeight - middle.y - h, middle.x - w]
  const [round, end] = [button, input].map((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0) as [number, number]
  const cut = (by: number[], less: number, radius: number): Frame => ({ clipPath: `inset(${by.map((side) => `${side + less}px`).join(' ')} round ${Math.max(0, radius - less)}px)` })
  const grown = [0, 0, 0, 0]
  const x = middle.x - parseFloat(getComputedStyle(glass).left) - FIELD_ICON / 2
  const y = middle.y - field.offsetHeight / 2
  return {
    glass,
    input,
    ring: [cut(sides, 0, round), cut(grown, 0, end)],
    field: [cut(sides, 1, round), cut(grown, 1, end)],
    icon: { transform: `translate(${x}px, calc(-50% + ${y}px)) scale(${BUTTON_ICON / FIELD_ICON})` }
  }
}

function move(root: HTMLElement, on: boolean, moves: Moves) {
  const all = (name: string) => [...root.querySelectorAll(`[data-search-${name}]`)]
  const small = growth(root)
  const late = small ? [small.input, ...all('words')] : []
  const rest = { transform: 'translate(0px, -50%) scale(1)' }
  const plan: [Element[], Frame, Frame][] = [
    [all('away'), { opacity: '1' }, { opacity: '0' }],
    [all('comes'), { opacity: '0' }, { opacity: '1' }]
  ]
  if (small) {
    plan.push([all('ring'), ...small.ring], [all('field'), ...small.field], [all('fill'), ...small.field], [late, { opacity: '0' }, { opacity: '1' }])
    plan.push([[small.glass], { opacity: '0' }, { opacity: '0' }])
    plan.push([all('icon-field'), { ...small.icon, opacity: '0' }, { ...rest, opacity: '1' }])
    plan.push([all('icon-button'), { ...small.icon, opacity: '1' }, { ...rest, opacity: '0' }])
  }
  const steps = plan.flatMap(([els, shut, open]) =>
    els.map((el) => {
      const [from, to] = on ? [shut, open] : [open, shut]
      const now = moves.has(el) ? getComputedStyle(el) : null
      return { el, to, words: late.includes(el), from: now ? Object.fromEntries(Object.keys(to).map((key) => [key, now[key as keyof Frame]])) : from }
    })
  )
  for (const { el, from, to, words } of steps) {
    const still = words ? [{ opacity: on ? from.opacity : '0', offset: on ? WORDS_AT : 1 - WORDS_AT }] : []
    moves.get(el)?.cancel()
    moves.set(el, el.animate([from, ...still, to], { duration: on ? OPEN_MS : CLOSE_MS, easing: EASE_OUT, fill: 'both' }))
  }
}

export function useSearchTurn(root: RefObject<HTMLElement | null>, on: boolean): SearchTurn {
  const [was, setWas] = useState(on)
  const [turning, setTurning] = useState(false)
  const moves = useRef<Moves>(new Map())
  if (was !== on) {
    setWas(on)
    setTurning(!window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  }
  useLayoutEffect(() => {
    if (!turning || !root.current) return
    move(root.current, on, moves.current)
    const timer = window.setTimeout(() => setTurning(false), on ? OPEN_MS : CLOSE_MS)
    return () => window.clearTimeout(timer)
  }, [root, on, turning])
  useLayoutEffect(() => {
    if (turning) return
    for (const one of moves.current.values()) one.cancel()
    moves.current.clear()
  }, [turning])
  return { on, turning }
}
