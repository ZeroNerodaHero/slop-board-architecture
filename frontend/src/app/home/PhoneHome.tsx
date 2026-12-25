import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate, useNavigationType, useSearchParams } from 'react-router-dom'

import { HOME_VIEWS, homePath, type RailMark, railAt, viewAt } from '@/app/home/front-page'
import { useKeptTop } from '@/app/home/kept-top'
import { PhoneBoards } from '@/app/home/phone-boards'
import { PhoneBulletin } from '@/app/home/phone-bulletin'
import { PhoneGroups, usePhoneGroups } from '@/app/home/phone-groups'
import { HOME_SEARCH_OPENER, PhoneHomeFound, PhoneHomeSearch, useHomeSearch } from '@/app/home/phone-search'
import { PHONE_SHELL } from '@/infra/mobile'
import { PhoneSearchButton } from '@/shared-components/PhoneSearch'
import { PhoneTop } from '@/shared-components/PhoneTop'
import { cn } from '@/utils/cn'
import { HIDE_BARS } from '@/utils/hide-bars'

const SETTLE_MS = 140

function still(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function slide(el: HTMLElement | null, to: number) {
  if (el) el.scrollTo({ left: to * el.clientWidth, behavior: still() ? 'instant' : 'smooth' })
}

function usePager(pages: RefObject<HTMLDivElement | null>, tabs: RefObject<HTMLDivElement | null>, bar: RefObject<HTMLSpanElement | null>, fill: RefObject<HTMLSpanElement | null>) {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const asked = viewAt(params.get('view'))
  const [at, setAt] = useState(asked)
  const here = useRef(asked)
  const settled = useRef(asked)

  useLayoutEffect(() => {
    const el = pages.current
    const row = tabs.current
    if (!el || !row) return
    const words = [...row.querySelectorAll<HTMLElement>('[data-word]')]
    let marks: RailMark[] = []
    let timer = 0
    let width = 0
    const draw = () => {
      const last = HOME_VIEWS.length - 1
      const pulled = el.scrollLeft / (el.clientWidth || 1)
      const part = Math.max(0, Math.min(last, pulled))
      const block = railAt(marks, pulled)
      if (bar.current && fill.current) {
        bar.current.style.transform = `translateX(${block.x}px)`
        bar.current.style.width = `${block.w}px`
        fill.current.style.width = `${block.x}px`
      }
      words.forEach((word, i) => {
        const lit = Math.max(0, 1 - Math.abs(part - i)) * 100
        word.style.color = `color-mix(in srgb, rgb(var(--text-primary)) ${lit}%, rgb(var(--text-tertiary)))`
      })
      here.current = Math.round(part)
      setAt(here.current)
    }
    const settle = () => {
      if (settled.current === here.current || window.location.pathname !== '/') return
      settled.current = here.current
      void navigate(homePath(here.current), { replace: true, preventScrollReset: true })
    }
    const onScroll = () => {
      draw()
      window.clearTimeout(timer)
      timer = window.setTimeout(settle, SETTLE_MS)
    }
    const onClick = (e: MouseEvent) => {
      if ((e.target as Element).closest('a')) settle()
    }
    const measure = () => {
      const left = row.getBoundingClientRect().left
      marks = words.map((word) => {
        const box = word.getBoundingClientRect()
        return { x: box.left - left, w: box.width }
      })
      if (width !== el.clientWidth) {
        width = el.clientWidth
        el.scrollTo({ left: here.current * width, behavior: 'instant' })
      }
      draw()
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    watch.observe(row)
    for (const word of words) watch.observe(word)
    el.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('click', onClick, { capture: true })
    return () => {
      window.clearTimeout(timer)
      watch.disconnect()
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('click', onClick, { capture: true })
    }
  }, [pages, tabs, bar, fill, navigate])

  useEffect(() => {
    settled.current = asked
    if (asked !== here.current) slide(pages.current, asked)
  }, [asked, pages])

  return { at, named: params.has('view') }
}

function Page({ at, name, restore, className, children }: { at: number; name: string; restore: boolean; className?: string; children: ReactNode }) {
  const box = useRef<HTMLElement>(null)
  useKeptTop(box, name, restore)
  return (
    <section
      ref={box}
      id={`home-page-${at}`}
      role="tabpanel"
      aria-labelledby={`home-tab-${at}`}
      className={cn('relative h-full w-full shrink-0 snap-start snap-always overflow-y-auto overflow-x-hidden overscroll-y-contain', HIDE_BARS)}
    >
      <div className={cn('px-2.5 pb-[calc(1.5rem+env(safe-area-inset-bottom))]', className)}>{children}</div>
    </section>
  )
}

export function PhoneHome() {
  const pages = useRef<HTMLDivElement>(null)
  const tabs = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLSpanElement>(null)
  const fill = useRef<HTMLSpanElement>(null)
  const { at, named } = usePager(pages, tabs, bar, fill)
  const go = (to: number) => slide(pages.current, to)
  const arrived = useNavigationType()
  const [restore] = useState(arrived === 'POP' || named)
  const groups = usePhoneGroups()
  const search = useHomeSearch()

  const onKey = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    const to = Math.max(0, Math.min(HOME_VIEWS.length - 1, at + step))
    e.preventDefault()
    go(to)
    document.getElementById(`home-tab-${to}`)?.focus({ preventScroll: true })
  }

  return (
    <main className={PHONE_SHELL}>
      <PhoneTop>
        <div ref={tabs} role="tablist" aria-label="home pages" onKeyDown={onKey} inert={search.on} className={cn('flex min-w-0 flex-1', search.on && 'invisible')}>
          {HOME_VIEWS.map((view, i) => (
            <button
              key={view}
              id={`home-tab-${i}`}
              type="button"
              role="tab"
              aria-selected={at === i}
              aria-controls={`home-page-${i}`}
              tabIndex={at === i ? 0 : -1}
              onClick={() => go(i)}
              className={cn(
                'flex h-14 min-w-0 flex-1 items-center rounded-control pb-[5px] pl-3 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue',
                at === i ? 'text-textPrimary' : 'text-textTertiary'
              )}
            >
              <span data-word="" className="whitespace-nowrap text-[19px] font-bold leading-none tracking-[-0.015em]">
                {view}
              </span>
            </button>
          ))}
        </div>
        <div className={cn('flex h-14 shrink-0 items-center', search.on && 'invisible')}>
          <PhoneSearchButton id={HOME_SEARCH_OPENER} onClick={search.open} />
        </div>
        <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-1.5">
          <span className="absolute inset-x-0 bottom-0 h-px bg-secondaryStroke" />
          <span ref={fill} className={cn('absolute bottom-0 left-0 h-px bg-primaryBlue', search.on && 'invisible')} />
          <span ref={bar} className={cn('absolute bottom-0 left-0 h-1.5 bg-primaryBlue will-change-transform', search.on && 'invisible')} />
        </div>
        {search.on && <PhoneHomeSearch {...search} />}
      </PhoneTop>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div ref={pages} id="home-pages" inert={search.on} className={cn(search.on && 'invisible', 'flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain', HIDE_BARS)}>
          <Page at={0} name="bulletin" restore={restore}>
            <PhoneBulletin />
          </Page>
          <Page at={1} name="boards" restore={restore} className="flex min-h-full flex-col pb-[max(0.25rem,env(safe-area-inset-bottom))]">
            <PhoneBoards />
          </Page>
          <Page at={2} name="groups" restore={restore}>
            <PhoneGroups {...groups} />
          </Page>
        </div>
        {search.on && <PhoneHomeFound words={search.words} />}
      </div>
    </main>
  )
}
