import { RiCheckLine, RiCloseLine, RiEqualizer2Line, RiImageLine, RiLayoutGridLine, RiListUnordered } from '@remixicon/react'
import { type KeyboardEvent, type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { BoardError, failureOf } from '@/app/board/failure'
import { useFilters } from '@/app/board/prefs'
import { type BoardSort, type BoardView, setNoImages, setSort, setView, useViewPrefs } from '@/app/board/view-prefs'
import { wordOk } from '@/contracts/board-filters'
import { MOBILE_QUERY } from '@/infra/mobile'
import { buttonClassName } from '@/shared-components/Button'
import { RAIL_BUTTON, RAIL_ICON } from '@/shared-components/FriendsSkeleton'
import { INPUT } from '@/shared-components/input'
import { Tooltip } from '@/shared-components/Tooltip'
import { useStackedWindow } from '@/shared-components/useStackedWindow'
import { cn } from '@/utils/cn'

const GAP = 6
const EDGE = 8
const PHONE_INSET = 12

const VIEWS: { value: BoardView; icon: ReactNode }[] = [
  { value: 'catalog', icon: <RiLayoutGridLine aria-hidden size={16} /> },
  { value: 'list', icon: <RiListUnordered aria-hidden size={16} /> }
]

const SORTS: BoardSort[] = ['bump', 'new', 'replies']

const HEAD = 'px-2.5 pb-1 pt-2 font-code text-[11px] font-semibold tracking-wide text-textTertiary'
const ROW =
  'flex h-[34px] w-full items-center gap-2.5 rounded-control border border-transparent px-2.5 text-left text-sm text-textPrimary hover:bg-backgroundTertiary focus-visible:bg-backgroundTertiary focus-visible:outline-none max-md:h-11 max-md:text-base'
const LINE = 'mx-1 my-1.5 h-px bg-primaryStroke'

export function ViewMenu({ id = 'board-view', archived, shown, total }: { id?: string; archived: boolean; shown: number; total: number | null }) {
  const prefs = useViewPrefs()
  const { filters, change } = useFilters()
  const [open, setOpen] = useState(false)
  const [word, setWord] = useState('')
  const [failed, setFailed] = useState<string | null>(null)
  const button = useRef<HTMLButtonElement | null>(null)
  const pop = useRef<HTMLDivElement | null>(null)
  useStackedWindow(pop, 'board-view', open)
  const on = filters.words.length > 0 || prefs.noImages || prefs.sort !== 'bump'
  const next = word.trim().toLowerCase()
  const bad = next !== '' && !wordOk(next)

  const close = (back = false) => {
    setOpen(false)
    if (back) button.current?.focus({ preventScroll: true })
  }

  const run = (target: string, hide: boolean) =>
    change(target, hide).catch((err: unknown) => {
      const words = failureOf(err)
      if (words) setFailed(words)
    })

  useLayoutEffect(() => {
    const el = pop.current
    if (!open || !el) return
    const place = () => {
      const a = button.current?.getBoundingClientRect()
      if (!a) return
      const vw = document.documentElement.clientWidth
      const vh = document.documentElement.clientHeight
      const phone = window.matchMedia(MOBILE_QUERY).matches
      el.style.maxHeight = ''
      const below = vh - a.bottom - GAP - EDGE
      const above = a.top - GAP - EDGE
      const up = el.scrollHeight > below && above > below
      el.style.top = up ? '' : `${a.bottom + GAP}px`
      el.style.bottom = up ? `${vh - a.top + GAP}px` : ''
      el.style.maxHeight = `${Math.max(0, up ? above : below)}px`
      if (phone) {
        el.style.left = `${PHONE_INSET}px`
        el.style.right = `${PHONE_INSET}px`
      } else {
        el.style.right = ''
        const left = a.left + el.offsetWidth > vw - EDGE ? a.right - el.offsetWidth : a.left
        el.style.left = `${Math.max(EDGE, Math.min(left, vw - el.offsetWidth - EDGE))}px`
      }
    }
    place()
    const first = el.querySelector<HTMLElement>('[aria-checked="true"]') ?? el.querySelector<HTMLElement>('button')
    first?.focus({ preventScroll: true })
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    const outside = (e: PointerEvent) => {
      if (!(e.target instanceof Node)) return
      if (pop.current?.contains(e.target) || button.current?.contains(e.target)) return
      if (e.target instanceof Element && e.target.closest(`[id="${id}-failed"]`)) return
      close()
    }
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      close(pop.current?.contains(document.activeElement) ?? false)
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  function keys(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close(true)
      return
    }
    const typing = e.target instanceof HTMLInputElement
    if (!typing && !archived && (e.key === '1' || e.key === '2')) {
      e.preventDefault()
      setView(e.key === '1' ? 'catalog' : 'list')
      return
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const all = Array.from(pop.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input') ?? [])
    const i = all.indexOf(document.activeElement as HTMLElement)
    all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
  }

  const reset = () => {
    setSort('bump')
    setNoImages(false)
    filters.words.forEach((item) => void run(item, false))
  }

  return (
    <>
      <Tooltip content={open ? null : 'view options'}>
        <button
          ref={button}
          id={id}
          type="button"
          aria-label={on ? 'view options, filter on' : 'view options'}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? `${id}-menu` : undefined}
          data-on={on || undefined}
          onClick={() => setOpen((was) => !was)}
          className={cn(buttonClassName('secondary', cn('relative', RAIL_BUTTON, 'max-md:h-11 max-md:w-11')), open && 'border-primaryBlue bg-backgroundTertiary text-textPrimary')}
        >
          <RiEqualizer2Line aria-hidden size={RAIL_ICON} />
          {on && <span id={`${id}-on`} aria-hidden className="pointer-events-none absolute right-1.5 top-1 h-[7px] w-[7px] rounded-avatar bg-primaryBlue max-md:right-2.5 max-md:top-2" />}
        </button>
      </Tooltip>
      {open &&
        createPortal(
          <div
            ref={pop}
            id={`${id}-menu`}
            role="dialog"
            aria-label="view options"
            onKeyDown={keys}
            className="fixed flex w-[300px] flex-col overflow-y-auto rounded-panel border border-secondaryStroke bg-backgroundSecondary p-1.5 text-sm max-md:w-auto"
          >
            {!archived && (
              <>
                <p className={HEAD}>view</p>
                <div role="radiogroup" aria-label="view">
                  {VIEWS.map((option, i) => (
                    <button
                      key={option.value}
                      id={`${id}-${option.value}`}
                      type="button"
                      role="radio"
                      aria-checked={prefs.view === option.value}
                      onClick={() => setView(option.value)}
                      className={ROW}
                    >
                      <RiCheckLine aria-hidden size={16} className={cn('shrink-0 text-primaryBlue', prefs.view !== option.value && 'invisible')} />
                      <span className="flex shrink-0 text-textSecondary">{option.icon}</span>
                      {option.value}
                      <span aria-hidden className="ml-auto font-code text-[11px] text-textTertiary max-md:hidden">
                        {i + 1}
                      </span>
                    </button>
                  ))}
                </div>
                <div className={LINE} />
              </>
            )}
            <p className={HEAD}>sort by</p>
            <div role="radiogroup" aria-label="sort by" className="flex gap-1 px-1 pb-1.5 pt-0.5">
              {SORTS.map((sort) => (
                <button
                  key={sort}
                  id={`${id}-sort-${sort}`}
                  type="button"
                  role="radio"
                  aria-checked={prefs.sort === sort}
                  onClick={() => setSort(sort)}
                  className={cn(
                    "h-8 flex-1 rounded-control border text-xs font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue max-md:relative max-md:h-10 max-md:text-sm max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-[3px] max-md:after:content-['']",
                    prefs.sort === sort
                      ? 'border-primaryBlue bg-primaryBlue text-background'
                      : 'border-primaryStroke bg-background text-textSecondary hover:border-secondaryStroke hover:text-textPrimary'
                  )}
                >
                  {sort}
                </button>
              ))}
            </div>
            <div className={LINE} />
            <p className={HEAD}>filter</p>
            <button
              id={`${id}-no-images`}
              type="button"
              role="switch"
              aria-checked={prefs.noImages}
              onClick={() => setNoImages(!prefs.noImages)}
              className={ROW}
            >
              <RiImageLine aria-hidden size={16} className="shrink-0 text-textSecondary" />
              hide images
              <span aria-hidden className={cn('relative ml-auto h-[18px] w-[30px] shrink-0 rounded-control', prefs.noImages ? 'bg-primaryBlue' : 'bg-secondaryStroke')}>
                <span
                  className={cn(
                    'absolute left-0.5 top-0.5 h-3.5 w-3.5 rounded-control transition-transform duration-150',
                    prefs.noImages ? 'translate-x-3 bg-background' : 'bg-textSecondary'
                  )}
                />
              </span>
            </button>
            <form
              className="px-1.5 pb-1.5 pt-1"
              onSubmit={(e) => {
                e.preventDefault()
                if (!next || bad) return
                setWord('')
                if (!filters.words.includes(next)) void run(next, true)
              }}
            >
              <input
                id={`${id}-word`}
                value={word}
                placeholder="hide threads with word…"
                aria-label="hide word"
                aria-invalid={bad || undefined}
                autoComplete="off"
                onChange={(e) => setWord(e.target.value)}
                className={cn(INPUT, 'h-8 text-sm max-md:h-11', bad && 'border-decrease focus:border-decrease')}
              />
              <ul id={`${id}-words`} className="mt-1.5 flex h-14 flex-wrap content-start gap-1 overflow-y-auto">
                {filters.words.map((item) => (
                  <li key={item} className="inline-flex h-6 items-center gap-0.5 rounded-control border border-primaryStroke py-0 pl-2.5 pr-0.5 text-xs text-textSecondary">
                    {item}
                    <Tooltip content="remove">
                      <button
                        type="button"
                        aria-label={`remove ${item}`}
                        onClick={() => void run(item, false)}
                        className="relative flex h-5 w-5 items-center justify-center rounded-control border border-transparent text-textTertiary hover:bg-backgroundTertiary hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none max-md:after:absolute max-md:after:-inset-3 max-md:after:content-['']"
                      >
                        <RiCloseLine aria-hidden size={12} />
                      </button>
                    </Tooltip>
                  </li>
                ))}
              </ul>
            </form>
            <div className="flex items-center justify-between px-2.5 pb-1 text-xs text-textTertiary">
              <span id={`${id}-count`} className="tabular-nums">
                {total === null ? '' : `${shown} of ${total} threads`}
              </span>
              <button
                id={`${id}-reset`}
                type="button"
                disabled={!on}
                onClick={reset}
                className={buttonClassName('secondary', 'h-7 px-2.5 text-xs max-md:h-11 max-md:px-4', 'sm')}
              >
                reset
              </button>
            </div>
          </div>,
          document.body
        )}
      {failed && <BoardError id={`${id}-failed`} words={failed} onClose={() => setFailed(null)} />}
    </>
  )
}
