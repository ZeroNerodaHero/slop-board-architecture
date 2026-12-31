import { RiCheckLine, RiCloseLine, RiEqualizer2Line, RiLayoutGridLine, RiListUnordered } from '@remixicon/react'
import { type KeyboardEvent, type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { BoardError, failureOf } from '@/app/board/failure'
import { useFilters } from '@/app/board/prefs'
import { type BoardSort, type BoardView, type PhoneView, setPhoneView, setSort, setView, useViewPrefs } from '@/app/board/view-prefs'
import { wordOk } from '@/contracts/board-filters'
import { type Keyboard, watchKeyboard } from '@/infra/keyboard'
import { MOBILE_QUERY } from '@/infra/mobile'
import { shouldIgnore } from '@/infra/save-shortcut'
import { buttonClassName } from '@/shared-components/Button'
import { RAIL_BUTTON, RAIL_ICON } from '@/shared-components/FriendsSkeleton'
import { INPUT } from '@/shared-components/input'
import { useSheetBack } from '@/shared-components/MobileSheet'
import { TIGHT_BUTTON } from '@/shared-components/PhoneBar'
import { BUTTON_ICON } from '@/shared-components/search-turn'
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

type Rect = [x: number, y: number, width: number, height: number]

const PHONE_VIEWS: { value: PhoneView; name: string; pictures: Rect[]; lines: Rect[] }[] = [
  {
    value: 'rows',
    name: 'rows',
    pictures: [0, 15, 30].map((y) => [0, y, 11, 11]),
    lines: [0, 15, 30].flatMap((y): Rect[] => [
      [15, y + 1, 26, 3],
      [15, y + 7, 41, 3]
    ])
  },
  {
    value: 'cards',
    name: 'cards',
    pictures: [[0, 0, 56, 26]],
    lines: [
      [0, 30, 34, 3],
      [0, 36, 56, 3]
    ]
  },
  {
    value: 'columns',
    name: 'two columns',
    pictures: [0, 30].flatMap((x): Rect[] => [
      [x, 0, 26, 14],
      [x, 22, 26, 14]
    ]),
    lines: [0, 30].flatMap((x): Rect[] => [
      [x, 16, 18, 3],
      [x, 38, 18, 3]
    ])
  }
]

const SORTS: BoardSort[] = ['bump', 'new', 'replies']

const HEAD = 'px-2.5 pb-1 pt-2 font-code text-[11px] font-semibold tracking-wide text-textTertiary'
const ROW =
  'flex h-[34px] w-full items-center gap-2.5 rounded-control border border-transparent px-2.5 text-left text-sm text-textPrimary hover:bg-backgroundTertiary focus-visible:bg-backgroundTertiary focus-visible:outline-none max-md:h-11 max-md:text-base'
const LINE = 'mx-1 my-1.5 h-px bg-primaryStroke'
const TILE =
  'flex min-h-11 min-w-0 select-none flex-col items-center gap-1.5 rounded-card border px-1 pb-1.5 pt-2 text-[min(0.75rem,3.75vw)] font-medium leading-4 [-webkit-touch-callout:none] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue'

function Sketch({ pictures, lines }: { pictures: Rect[]; lines: Rect[] }) {
  const draw = (rects: Rect[], className: string) => rects.map(([x, y, width, height]) => <rect key={`${x} ${y}`} x={x} y={y} width={width} height={height} className={className} />)
  return (
    <svg aria-hidden viewBox="0 0 56 41" className="h-auto w-full max-w-[64px]">
      {draw(pictures, 'fill-textTertiary')}
      {draw(lines, 'fill-secondaryStroke')}
    </svg>
  )
}

function eatClick() {
  const off = new AbortController()
  const listen = { capture: true, signal: off.signal }
  window.addEventListener(
    'click',
    (e) => {
      if (e.detail === 0) return
      e.preventDefault()
      e.stopPropagation()
      off.abort()
    },
    listen
  )
  window.addEventListener('pointerdown', () => off.abort(), listen)
}

export function ViewMenu({ id = 'board-view', archived, shown, total, phone = false, disabled }: { id?: string; archived: boolean; shown: number; total: number | null; phone?: boolean; disabled?: boolean }) {
  const prefs = useViewPrefs()
  const { filters, change } = useFilters()
  const [open, setOpen] = useState(false)
  const [word, setWord] = useState('')
  const [failed, setFailed] = useState<string | null>(null)
  const button = useRef<HTMLButtonElement | null>(null)
  const pop = useRef<HTMLDivElement | null>(null)
  useStackedWindow(pop, 'board-view', open)
  useSheetBack(() => setOpen(false), phone && open, 'board-view')
  const on = filters.words.length > 0 || prefs.sort !== 'bump'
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
    let kb: Keyboard | null = null
    const place = () => {
      const a = button.current?.getBoundingClientRect()
      if (!a) return
      const vw = document.documentElement.clientWidth
      const vh = document.documentElement.clientHeight
      const narrow = window.matchMedia(MOBILE_QUERY).matches
      el.style.maxHeight = ''
      if (narrow && kb?.keyboard) {
        const lo = kb.top + EDGE
        const hi = kb.top + kb.height - EDGE
        const top = Math.max(lo, Math.min(a.bottom + GAP, hi - el.scrollHeight))
        el.style.top = `${top}px`
        el.style.bottom = ''
        el.style.maxHeight = `${Math.max(0, hi - top)}px`
        el.style.left = `${PHONE_INSET}px`
        el.style.right = `${PHONE_INSET}px`
        return
      }
      const below = vh - a.bottom - GAP - EDGE
      const above = a.top - GAP - EDGE
      const up = el.scrollHeight > below && above > below
      el.style.top = up ? '' : `${a.bottom + GAP}px`
      el.style.bottom = up ? `${vh - a.top + GAP}px` : ''
      el.style.maxHeight = `${Math.max(0, up ? above : below)}px`
      if (narrow) {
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
    const scrolled = (e: Event) => {
      if (e.target instanceof Node && el.contains(e.target)) return
      place()
    }
    window.addEventListener('scroll', scrolled, true)
    window.addEventListener('resize', place)
    const unwatch = watchKeyboard((now) => {
      kb = now
      place()
    })
    const outside = (e: PointerEvent) => {
      if (!(e.target instanceof Node)) return
      if (pop.current?.contains(e.target) || button.current?.contains(e.target)) return
      if (e.target instanceof Element && e.target.closest(`[id="${id}-failed"]`)) return
      if (phone) eatClick()
      close()
    }
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || shouldIgnore(e)) return
      close(pop.current?.contains(document.activeElement) ?? false)
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('scroll', scrolled, true)
      window.removeEventListener('resize', place)
      unwatch()
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  function keys(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape' && !shouldIgnore(e.nativeEvent)) {
      e.preventDefault()
      e.stopPropagation()
      close(true)
      return
    }
    const typing = e.target instanceof HTMLInputElement
    if (phone && !typing) {
      const picked = PHONE_VIEWS[Number(e.key) - 1]
      if (picked) {
        e.preventDefault()
        setPhoneView(picked.value)
        return
      }
      const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
      const group = e.target instanceof Element ? e.target.closest('[role="radiogroup"]') : null
      if (step && group) {
        e.preventDefault()
        const near = Array.from(group.querySelectorAll<HTMLElement>('[role="radio"]'))
        near[(near.indexOf(document.activeElement as HTMLElement) + step + near.length) % near.length]?.focus()
        return
      }
    } else if (!typing && !archived && (e.key === '1' || e.key === '2')) {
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
    filters.words.forEach((item) => void run(item, false))
  }

  return (
    <>
      <Tooltip content={open ? null : 'view options'}>
        <button
          ref={button}
          id={id}
          type="button"
          disabled={disabled}
          aria-label={on ? 'view options, filter on' : 'view options'}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? `${id}-menu` : undefined}
          data-on={on || undefined}
          onClick={() => setOpen((was) => !was)}
          className={cn(phone ? buttonClassName('secondary', TIGHT_BUTTON, 'sm') : buttonClassName('secondary', cn('relative shrink-0', RAIL_BUTTON)), open && 'border-primaryBlue bg-backgroundTertiary text-textPrimary')}
        >
          <RiEqualizer2Line aria-hidden size={phone ? BUTTON_ICON : RAIL_ICON} />
          {on && <span id={`${id}-on`} aria-hidden className="pointer-events-none absolute right-1.5 top-1 h-[7px] w-[7px] rounded-avatar bg-primaryBlue" />}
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
            className="fixed flex w-[300px] flex-col overflow-y-auto overscroll-contain rounded-panel border border-secondaryStroke bg-backgroundSecondary p-1.5 text-sm max-md:ml-auto max-md:w-auto max-md:max-w-[26rem] [&>*]:shrink-0"
          >
            {phone && (
              <>
                <p className={HEAD}>display</p>
                <div role="radiogroup" aria-label="display" className="grid grid-cols-3 gap-1.5 px-1 pb-1.5 pt-0.5">
                  {PHONE_VIEWS.map(({ value, name, pictures, lines }) => (
                    <button
                      key={value}
                      id={`${id}-${value}`}
                      type="button"
                      role="radio"
                      aria-checked={prefs.phone === value}
                      onClick={() => setPhoneView(value)}
                      className={cn(TILE, prefs.phone === value ? 'border-primaryBlue bg-background text-textPrimary' : 'border-primaryStroke bg-background text-textSecondary')}
                    >
                      <Sketch pictures={pictures} lines={lines} />
                      <span className="whitespace-nowrap">{name}</span>
                    </button>
                  ))}
                </div>
                <div className={LINE} />
              </>
            )}
            {!phone && !archived && (
              <>
                <p className={HEAD}>view</p>
                <div role="radiogroup" aria-label="view">
                  {VIEWS.map((option) => (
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
                    "h-8 flex-1 select-none rounded-control border text-xs font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue max-md:relative max-md:h-10 max-md:text-sm max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-[3px] max-md:after:content-['']",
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
              {filters.words.length > 0 && (
                <ul id={`${id}-words`} className="mt-1.5 flex max-h-14 flex-wrap content-start gap-1 overflow-y-auto">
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
              )}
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
