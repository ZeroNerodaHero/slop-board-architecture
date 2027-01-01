import { useAtomValue } from 'jotai'
import { type KeyboardEvent, type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useNavigationType, useSearchParams } from 'react-router-dom'

import { HOME_VIEWS, homePath, type RailMark, railAt, rowAt, viewAt, wordShows } from '@/app/home/front-page'
import { useKeptTop } from '@/app/home/kept-top'
import { PhoneBoards } from '@/app/home/phone-boards'
import { PhoneBulletin } from '@/app/home/phone-bulletin'
import { PhoneGroups, usePhoneGroups } from '@/app/home/phone-groups'
import { PhoneProfileTab } from '@/app/home/phone-profile-tab'
import { PhoneHomeFound, PhoneHomeSearch, usePhoneSearch } from '@/app/search/phone-search'
import { askDraft, heldDraft } from '@/infra/about-held'
import { meAtom } from '@/infra/atoms/auth-atoms'
import { spotUnder } from '@/infra/block-spot'
import { SLOW_CONTAINER_UNIT } from '@/infra/container-unit'
import { PHONE_SHELL } from '@/infra/mobile'
import { isValidName } from '@/infra/names'
import { EditorPart } from '@/shared-components/about/editor-part'
import { EditAboutIcon } from '@/shared-components/EditAboutIcon'
import { BAR_BUTTON } from '@/shared-components/PhoneBar'
import { PhoneSearchButton } from '@/shared-components/PhoneSearch'
import { PhoneTop } from '@/shared-components/PhoneTop'
import { profilePath } from '@/shared-components/ProfileLink'
import { SearchTurnContext, useSearchTurn } from '@/shared-components/search-turn'
import { cn } from '@/utils/cn'
import { HIDE_BARS } from '@/utils/hide-bars'

const SETTLE_MS = 140
const REST_PART = 0.02
const WORD_PAD = 5
const EDITOR_WAIT_MS = 4000
const SEARCH = { place: '', field: 'home-search', opener: 'home-search-open' }
const PENCIL = 'home-profile-edit'
const PROFILE = HOME_VIEWS.indexOf('profile')
const WORD_SIZES = SLOW_CONTAINER_UNIT
  ? '[--word:clamp(13px,calc(var(--tabs-width)*4.71/100+3.2px),17px)] [--gap:clamp(6px,calc(var(--tabs-width)*12/100-18.9px),16px)]'
  : '[--word:clamp(13px,calc(4.71cqw+3.2px),17px)] [--gap:clamp(6px,calc(12cqw-18.9px),16px)]'
const RING_KEYS = ['Tab', 'ArrowLeft', 'ArrowRight', 'Enter', ' ']

function still(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function slide(el: HTMLElement | null, to: number, drawnLeft: RefObject<number>) {
  if (!el) return
  const instant = still()
  el.scrollTo({ left: to * el.clientWidth, behavior: instant ? 'instant' : 'smooth' })
  if (instant) drawnLeft.current = el.scrollLeft
}

function useTabsWidth(tabs: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const row = tabs.current
    const box = row?.parentElement
    if (!SLOW_CONTAINER_UNIT || !row || !box) return
    const size = () => box.style.setProperty('--tabs-width', `${row.getBoundingClientRect().width}px`)
    size()
    const watch = new ResizeObserver(size)
    watch.observe(row)
    return () => watch.disconnect()
  }, [tabs])
}

function usePager(pages: RefObject<HTMLDivElement | null>, tabs: RefObject<HTMLDivElement | null>, bar: RefObject<HTMLSpanElement | null>, fill: RefObject<HTMLSpanElement | null>) {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const view = viewAt(params.get('view'))
  const [asked, setAsked] = useState(view)
  if (pathname === '/' && asked !== view) setAsked(view)
  const [at, setAt] = useState(asked)
  const here = useRef(asked)
  const settled = useRef(asked)
  const settleNow = useRef(() => {})
  const drawnLeft = useRef(0)

  useLayoutEffect(() => {
    const el = pages.current
    const row = tabs.current
    if (!el || !row) return
    const words = [...row.querySelectorAll<HTMLElement>('[data-word]')]
    let marks: RailMark[] = []
    let timer = 0
    let width = 0
    const rail = () => {
      const block = railAt(marks, el.scrollLeft / (el.clientWidth || 1))
      const x = block.x - row.scrollLeft
      if (bar.current && fill.current) {
        bar.current.style.transform = `translateX(${x}px)`
        bar.current.style.width = `${block.w}px`
        fill.current.style.width = `${Math.max(0, x)}px`
      }
      const cut = row.scrollWidth > row.clientWidth + 1
      words.forEach((word, i) => {
        const mark = marks[i]
        word.style.opacity = cut && mark && !wordShows(mark, row.scrollLeft, row.clientWidth) ? '0' : ''
      })
    }
    const draw = () => {
      const last = HOME_VIEWS.length - 1
      drawnLeft.current = el.scrollLeft
      const pulled = drawnLeft.current / (el.clientWidth || 1)
      const part = Math.max(0, Math.min(last, pulled))
      if (row.scrollWidth > row.clientWidth + 1) row.scrollLeft = rowAt(marks, part, row.clientWidth, WORD_PAD)
      rail()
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
    settleNow.current = settle
    const settleAtRest = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const rests = Math.abs(el.scrollLeft / (el.clientWidth || 1) - here.current) < REST_PART
        if (rests) settle()
        else settleAtRest()
      }, SETTLE_MS)
    }
    const onScroll = () => {
      if (width === el.clientWidth) draw()
      else measure()
      settleAtRest()
    }
    const onClick = (e: MouseEvent) => {
      if ((e.target as Element).closest('a')) settle()
    }
    const place = () => {
      width = el.clientWidth
      el.scrollTo({ left: here.current * width, behavior: 'instant' })
    }
    const onResize = () => {
      if (width === el.clientWidth && Math.abs(el.scrollLeft - drawnLeft.current) > width / 2) place()
    }
    const measure = () => {
      const left = row.getBoundingClientRect().left - row.scrollLeft
      marks = words.map((word) => {
        const box = word.getBoundingClientRect()
        return { x: box.left - left, w: box.width }
      })
      if (width !== el.clientWidth) place()
      draw()
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    watch.observe(row)
    for (const word of words) watch.observe(word)
    el.addEventListener('scroll', onScroll, { passive: true })
    el.addEventListener('click', onClick, { capture: true })
    row.addEventListener('scroll', rail, { passive: true })
    window.addEventListener('resize', onResize)
    return () => {
      window.clearTimeout(timer)
      watch.disconnect()
      el.removeEventListener('scroll', onScroll)
      el.removeEventListener('click', onClick, { capture: true })
      row.removeEventListener('scroll', rail)
      window.removeEventListener('resize', onResize)
    }
  }, [pages, tabs, bar, fill, navigate])

  useEffect(() => {
    if (settled.current === asked) return
    settled.current = asked
    if (asked !== here.current) slide(pages.current, asked, drawnLeft)
  }, [asked, pages])

  return { at, named: params.has('view'), settleNow, drawnLeft }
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

function Swap({ shown, children }: { shown: boolean; children: ReactNode }) {
  return (
    <span inert={!shown} className={cn('flex transition-opacity duration-150 [grid-area:1/1] motion-reduce:transition-none', !shown && 'opacity-0')}>
      {children}
    </span>
  )
}

function useEditorPress(name: string | null, covered: boolean, go: () => void) {
  const [opening, setOpening] = useState(false)
  const press = useRef(0)
  useEffect(
    () => () => {
      press.current += 1
      setOpening(false)
    },
    [name, covered]
  )
  const edit = () => {
    if (!name || opening || window.location.pathname !== '/') return
    if (EditorPart.here() && heldDraft(name)) return go()
    const mine = ++press.current
    setOpening(true)
    void Promise.race([Promise.allSettled([EditorPart.load(), heldDraft(name) ?? askDraft(name)]), new Promise((done) => setTimeout(done, EDITOR_WAIT_MS))]).then(() => {
      if (mine !== press.current) return
      setOpening(false)
      go()
    })
  }
  return { opening, edit }
}

export function PhoneHome() {
  const pages = useRef<HTMLDivElement>(null)
  const tabs = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLSpanElement>(null)
  const fill = useRef<HTMLSpanElement>(null)
  useTabsWidth(tabs)
  const { at, named, settleNow, drawnLeft } = usePager(pages, tabs, bar, fill)
  const [near, setNear] = useState(at >= PROFILE - 1)
  if (!near && at >= PROFILE - 1) setNear(true)
  const go = (to: number) => {
    if (to === PROFILE) setNear(true)
    slide(pages.current, to, drawnLeft)
  }
  const ring = (on: boolean) => {
    if (tabs.current) tabs.current.dataset.ring = on ? 'on' : 'off'
  }
  const navigate = useNavigate()
  const arrived = useNavigationType()
  const [restore] = useState(arrived === 'POP' || named)
  const groups = usePhoneGroups()
  const me = useAtomValue(meAtom)
  const [draftOf, setDraftOf] = useState<string | null>(null)
  const onDraft = useCallback((waits: boolean) => setDraftOf(waits ? (me ?? null) : null), [me])
  const mine = me && isValidName(me) ? me : null
  const pencil = at === PROFILE && mine !== null
  const search = usePhoneSearch({ ...SEARCH, opener: pencil ? PENCIL : SEARCH.opener })
  const main = useRef<HTMLElement>(null)
  const turn = useSearchTurn(main, search.on)
  const covered = turn.on && !turn.turning

  const { opening, edit } = useEditorPress(pencil ? mine : null, search.on, () => {
    settleNow.current()
    const tab = document.getElementById(`home-page-${PROFILE}`)
    const spot = mine && tab && tab.scrollTop > 0 ? spotUnder(mine, tab.getBoundingClientRect().top) : null
    if (mine) void navigate(profilePath(mine), { state: { edit: true, ...(spot && { spot }) } })
  })

  const onKey = (e: KeyboardEvent) => {
    if (RING_KEYS.includes(e.key)) ring(true)
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    const to = Math.max(0, Math.min(HOME_VIEWS.length - 1, at + step))
    e.preventDefault()
    go(to)
    document.getElementById(`home-tab-${to}`)?.focus({ preventScroll: true })
  }

  return (
    <SearchTurnContext value={turn}>
      <main ref={main} className={PHONE_SHELL}>
        <PhoneTop>
          <div data-search-away="" className="flex min-w-0 flex-1 [container-type:inline-size] print:![--tabs-width:100cqw]">
            <div
              ref={tabs}
              role="tablist"
              aria-label="home pages"
              inert={search.on}
              onKeyDown={onKey}
              onKeyUp={(e) => e.key === 'Tab' && ring(true)}
              onPointerDown={() => ring(false)}
              className={cn('group/tabs relative flex min-w-0 flex-1 overflow-x-auto overflow-y-hidden overscroll-x-contain', WORD_SIZES, HIDE_BARS, covered && 'invisible')}
            >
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
                    'group/tab flex h-full shrink-0 items-center px-[calc(var(--gap)/2)] pb-[calc(5px-0.25rem)] outline-none first:pl-2.5 last:pr-[5px]',
                    at === i ? 'text-textPrimary' : 'text-textTertiary'
                  )}
                >
                  <span
                    data-word=""
                    className="whitespace-nowrap rounded-control text-[length:var(--word)] font-bold leading-none tracking-[-0.015em] outline-offset-[3px] outline-primaryBlue group-focus-visible/tab:outline group-focus-visible/tab:outline-2 group-data-[ring=off]/tabs:outline-none"
                  >
                    {view}
                  </span>
                </button>
              ))}
            </div>
          </div>
          <div className={cn('grid h-14 shrink-0 items-center', search.on && 'invisible')}>
            <Swap shown={at !== PROFILE || (me !== undefined && !mine)}>
              <PhoneSearchButton id={SEARCH.opener} onClick={search.open} />
            </Swap>
            <Swap shown={pencil}>
              <EditAboutIcon
                id={PENCIL}
                pending={draftOf !== null && draftOf === mine}
                opening={opening}
                className={cn(BAR_BUTTON, turn.turning && 'opacity-0')}
                dotClassName="-right-[4px] -top-[4px] border-background bubble:-right-[2px] bubble:-top-[2px]"
                onClick={edit}
              />
            </Swap>
          </div>
          <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-1.5">
            <span className="absolute inset-x-0 bottom-0 h-px bg-secondaryStroke" />
            <span ref={fill} data-search-away="" className={cn('absolute bottom-0 left-0 h-px bg-primaryBlue', covered && 'invisible')} />
            <span ref={bar} data-search-away="" className={cn('absolute bottom-0 left-0 h-1.5 bg-primaryBlue will-change-transform', covered && 'invisible')} />
          </div>
          {(turn.on || turn.turning) && <PhoneHomeSearch {...search} />}
        </PhoneTop>
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div ref={pages} id="home-pages" inert={search.on} className={cn(covered && 'invisible', 'flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain', HIDE_BARS)}>
            <Page at={0} name="bulletin" restore={restore}>
              <PhoneBulletin />
            </Page>
            <Page at={1} name="boards" restore={restore} className="flex min-h-full flex-col pb-[max(10px,env(safe-area-inset-bottom))]">
              <PhoneBoards restore={restore} />
            </Page>
            <Page at={2} name="groups" restore={restore}>
              <PhoneGroups {...groups} restore={restore} />
            </Page>
            <Page at={PROFILE} name="profile" restore={restore} className="flex min-h-full flex-col px-0 [&_.overflow-x-auto]:overscroll-x-contain">
              <PhoneProfileTab near={near} seen={at === PROFILE} onDraft={onDraft} />
            </Page>
          </div>
          {(turn.on || turn.turning) && <PhoneHomeFound {...search} />}
        </div>
      </main>
    </SearchTurnContext>
  )
}
