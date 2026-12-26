import { useEffect, useLayoutEffect, useRef } from 'react'

import { shouldIgnore } from '@/infra/save-shortcut'
import { stackOrder } from '@/infra/window-stack'

export interface SearchKeys {
  words: string
  onType: (next: string) => void
  onClose?: () => void
}

function stepFrom(cards: HTMLElement[], at: number, key: string): number | null {
  const first = cards[0]?.getBoundingClientRect().top
  const across = cards.filter((card) => card.getBoundingClientRect().top === first).length
  if (key === 'ArrowLeft') return Math.max(0, at - 1)
  if (key === 'ArrowRight') return Math.min(cards.length - 1, at + 1)
  if (key === 'ArrowUp') return at - across
  if (key !== 'ArrowDown') return null
  if (at + across < cards.length) return at + across
  return Math.floor(at / across) < Math.floor((cards.length - 1) / across) ? cards.length - 1 : at
}

export function useSearchKeys(field: string, items: string, now: SearchKeys | null) {
  const latest = useRef(now)
  const on = now !== null
  useLayoutEffect(() => {
    latest.current = now
  })
  useEffect(() => {
    if (!on) return
    const toField = () => document.getElementById(field)?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      const { target, key } = e
      const search = latest.current
      if (!search || e.defaultPrevented || shouldIgnore(e) || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !(target instanceof HTMLElement) || target.closest('dialog')) return
      const card = target.closest(items)
      if (key === 'Escape') {
        if (!card && !target.closest(`#${field}-box`) && (stackOrder().length > 0 || !(target === document.body || target.closest('main')))) return
        e.preventDefault()
        if (search.words) search.onType('')
        else search.onClose?.()
        toField()
        return
      }
      const cards = Array.from(document.querySelectorAll<HTMLElement>(items), (item) => item.querySelector<HTMLElement>('a')).filter((link) => link !== null)
      const at = cards.indexOf(target)
      const next = target.id === field && key === 'ArrowDown' ? 0 : at < 0 ? null : stepFrom(cards, at, key)
      if (next === null) return
      e.preventDefault()
      if (next < 0) toField()
      else cards[next]?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [field, items, on])
}
