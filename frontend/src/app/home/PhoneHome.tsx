import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate, useNavigationType, useSearchParams } from 'react-router-dom'

import { useBoards } from '@/app/board/data'
import { HOME_VIEWS, homePath, viewAt } from '@/app/home/front-page'
import { useKeptTop } from '@/app/home/kept-top'
import { PhoneBoards } from '@/app/home/phone-boards'
import { PhoneBulletin } from '@/app/home/phone-bulletin'
import { PhoneGroups, usePhoneGroups } from '@/app/home/phone-groups'
import { PHONE_SHELL } from '@/infra/mobile'
import { PhoneTop } from '@/shared-components/PhoneTop'
import { cn } from '@/utils/cn'
import { compactCount } from '@/utils/count'

const SETTLE_MS = 140
const TAB_PAD = 8
const HIDE_BARS = '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden'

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
    let marks: { x: number; w: number }[] = []
    let timer = 0
    let width = 0
    const draw = () => {
      const last = HOME_VIEWS.length - 1
      const part = Math.max(0, Math.min(last, el.scrollLeft / (el.clientWidth || 1)))
      const from = Math.min(last - 1, Math.floor(part))
      const a = marks[from]
      const b = marks[from + 1]
      if (a && b && bar.current && fill.current) {
        const x = a.x + (b.x - a.x) * (part - from)
        const w = a.w + (b.w - a.w) * (part - from)
        bar.current.style.transform = `translateX(${x}px)`
        bar.current.style.width = `${w}px`
        fill.current.style.width = `${x + w}px`
      }
      here.current = Math.round(part)
      setAt(here.current)
    }
    const settle = () => {
      if (settled.current === here.current) return
      settled.current = here.current
      void navigate(homePath(here.current), { replace: true, preventScrollReset: true })
    }
    const onScroll = () => {
      draw()
      window.clearTimeout(timer)
      timer = window.setTimeout(settle, SETTLE_MS)
    }
    const measure = () => {
      marks = [...row.querySelectorAll<HTMLElement>('[role="tab"]')].map((tab) => ({ x: tab.offsetLeft + TAB_PAD, w: tab.offsetWidth - TAB_PAD * 2 }))
      if (width !== el.clientWidth) {
        width = el.clientWidth
        el.scrollTo({ left: here.current * width, behavior: 'instant' })
      }
      draw()
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    for (const tab of row.children) watch.observe(tab)
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.clearTimeout(timer)
      watch.disconnect()
      el.removeEventListener('scroll', onScroll)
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
  const boards = useBoards().data
  const groups = usePhoneGroups()
  const counts = [boards?.totals.threads, boards?.boards.length, groups.groups?.length]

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
      <PhoneTop
        onBrand={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
          e.preventDefault()
          go(0)
        }}
      />
      <div className="relative shrink-0 bg-background">
        <div className="flex h-[54px] items-end px-1.5">
          <div ref={tabs} role="tablist" aria-label="home pages" onKeyDown={onKey} className="flex min-w-0 gap-0.5">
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
                  'relative flex h-12 items-baseline rounded-control px-2 pt-3 text-[clamp(18px,5.9vw,23px)] font-bold leading-[1.2] tracking-[-0.03em] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue',
                  at === i ? 'text-textPrimary' : 'text-textTertiary'
                )}
              >
                {view}
                <span aria-hidden className={cn('relative -top-[9px] ml-1 w-3 whitespace-nowrap font-code text-[10px] font-medium leading-none tracking-normal', at === i ? 'text-primaryBlue' : 'text-textTertiary')}>
                  {counts[i] === undefined ? '' : compactCount(counts[i])}
                </span>
              </button>
            ))}
          </div>
          <span aria-hidden className="ml-auto self-center whitespace-nowrap px-1.5 font-code text-[10px] text-textTertiary">
            <b className="font-medium text-textSecondary">{at + 1}</b>/{HOME_VIEWS.length}
          </span>
        </div>
        <div aria-hidden className="relative h-0.5 bg-primaryStroke">
          <span ref={fill} className="absolute left-0 top-0 h-0.5 bg-secondaryStroke" />
          <span ref={bar} className="absolute left-0 top-0 h-0.5 bg-primaryBlue will-change-transform" />
        </div>
      </div>
      <div ref={pages} id="home-pages" className={cn('flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain', HIDE_BARS)}>
        <Page at={0} name="bulletin" restore={restore}>
          <PhoneBulletin />
        </Page>
        <Page at={1} name="boards" restore={restore}>
          <PhoneBoards />
        </Page>
        <Page at={2} name="groups" restore={restore}>
          <PhoneGroups {...groups} />
        </Page>
      </div>
    </main>
  )
}
