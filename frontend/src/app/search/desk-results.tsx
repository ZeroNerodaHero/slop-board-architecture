import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { CATALOG_GRID, CatalogTile, OpText } from '@/app/board/catalog'
import { boardColor } from '@/app/board/data'
import { failureOf } from '@/app/board/failure'
import { useFilters } from '@/app/board/prefs'
import { Failed } from '@/app/home/phone-lists'
import { MoreRow, useOwnList, useYours } from '@/app/search/search-lists'
import { DeskTitle } from '@/app/search/desk-search'
import { forget, keptAt, searchesAtom } from '@/app/search/search-state'
import { CARD_MARK, FoundText, Marked } from '@/app/search/Marked'
import { allowed } from '@/app/search/SearchResults'
import type { ThreadCard } from '@/contracts/model'
import { placeOf } from '@/infra/my-threads'
import { type FoundThread, useSiteSearch } from '@/infra/site-search'
import { shouldIgnore } from '@/infra/save-shortcut'
import { store } from '@/infra/store'
import { stackOrder } from '@/infra/window-stack'
import { cn } from '@/utils/cn'
import { counted } from '@/utils/count'
import { enoughToSearch } from '@/utils/found-words'

const MORE_PX = 600
const YOURS = 'yours'
const FAILED = 'failed'
const RESULTS = 'desk-results'
const KEPT = 20

const cardOf = ({ board, slug, subject, no, at, replies = 0, images = 0, lastPostAt, excerpt, text, thumb = null, video }: FoundThread): ThreadCard => ({
  board,
  slug,
  subject,
  opNum: no ?? 0,
  createdAt: at,
  bumpedAt: lastPostAt ?? at,
  replies,
  images,
  views: 0,
  sticky: false,
  sunk: false,
  excerpt: excerpt ?? text ?? '',
  thumb,
  video
})

const scrollerOf = (el: HTMLElement): HTMLElement => el.closest<HTMLElement>('[data-desk-scroll]') ?? document.documentElement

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

function useKeysAndPresses(field: string, now: { words: string; onType: (next: string) => void; onClose: () => void }) {
  const latest = useRef(now)
  useLayoutEffect(() => {
    latest.current = now
  })
  useEffect(() => {
    const toField = () => document.getElementById(field)?.focus({ preventScroll: true })
    const onClick = ({ target }: MouseEvent) => {
      if (latest.current.words || !(target instanceof Element) || target.closest(`#${field}-box, #${RESULTS} :is(a, button), dialog`)) return
      latest.current.onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      const { target, key } = e
      if (e.defaultPrevented || shouldIgnore(e) || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !(target instanceof HTMLElement) || target.closest('dialog')) return
      const inside = !!target.closest(`#${field}-box, #${RESULTS}`)
      if (key === 'Escape') {
        if (!inside && (stackOrder().length > 0 || !(target === document.body || target.closest('main')))) return
        e.preventDefault()
        if (latest.current.words) latest.current.onType('')
        else latest.current.onClose()
        toField()
        return
      }
      const cards = Array.from(document.querySelectorAll<HTMLElement>(`#${RESULTS} a`))
      const at = cards.indexOf(target)
      const next = target.id === field && key === 'ArrowDown' ? 0 : at < 0 ? null : stepFrom(cards, at, key)
      if (next === null) return
      e.preventDefault()
      if (next < 0) toField()
      else cards[next]?.focus()
    }
    document.addEventListener('click', onClick, { capture: true })
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('click', onClick, { capture: true })
      document.removeEventListener('keydown', onKey)
    }
  }, [field])
}

function Told({ words }: { words: string }) {
  const line = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (line.current) line.current.textContent = words
  }, [words])
  return <p ref={line} role="status" className="sr-only" />
}

function tileOf({ board, hue, subject, no, line, excerpt, text, archived, replies }: FoundThread, words: string, named: boolean) {
  return {
    counted: replies !== undefined,
    tag: (named || archived) && (
      <span className="mt-0.5 flex h-4 items-center gap-1.5 font-code text-xs font-semibold leading-4" style={{ color: boardColor(hue) }}>
        {named && <span className="min-w-0 truncate">{`/${board}/`}</span>}
        {archived && <span className="shrink-0 rounded-bubble-join border border-secondaryStroke px-[5px] text-[10.5px] font-normal leading-[14px] text-textTertiary">archive</span>}
      </span>
    ),
    subject: <Marked text={subject || `no.${no ?? ''}`} words={words} mark={CARD_MARK} />,
    text: line ? (
      <Marked text={line} words={words} mark={CARD_MARK} className="block [overflow-wrap:anywhere]" />
    ) : (
      <OpText text={excerpt ?? text ?? ''} draw={(part, signs) => <FoundText text={part} signs={signs} words={words} mark={CARD_MARK} />} />
    )
  }
}

export function DeskResults({
  field,
  place,
  words,
  board,
  only,
  covered: hidden,
  over = false,
  rest,
  onTitle,
  onType,
  onClose
}: {
  field: string
  place: string
  words: string
  board: string | null
  only?: string
  covered: boolean
  over?: boolean
  rest?: () => number | undefined
  onTitle?: (title: string | null) => void
  onType: (next: string) => void
  onClose: () => void
}) {
  const box = useRef<HTMLElement>(null)
  useKeysAndPresses(field, { words, onType, onClose })
  const fresh = useRef(true)
  const searching = enoughToSearch(words)
  const { filters, ready } = useFilters()
  const { found, earlier, failure, retry, more, broken, next } = useSiteSearch(searching ? words : '', board)
  const [cleared, setCleared] = useState<string | null>(null)
  const name = found ? `${found.board ?? ''} ${found.words}` : null
  if (!searching && cleared !== name) setCleared(name)
  const failed = searching && failure
  const answer = searching && !failed && ready && found && !(earlier && name === cleared) ? found : null
  const rows = useYours(place, box, true, { board: only }).yours
  const ownList = useOwnList(place, !failed && !answer, { board: only })
  const recent = ready && !failed && !answer && !ownList && rows.length > 0
  const threads: FoundThread[] = answer ? answer.threads.items.filter((post) => allowed(post, filters)) : recent ? rows.map((one) => ({ ...one, line: null })) : []
  const growing = !!answer?.threads.more && answer.board !== null
  const nothing = !!answer && threads.length === 0 && !growing
  const shown = failed ? FAILED : answer ? name : recent ? YOURS : null
  const count = `${threads.length}${answer?.threads.more ? '+' : ''}`
  const title = shown === null ? null : recent ? 'recent threads' : threads.length === 0 ? '' : count === '1' ? '1 thread' : `${count} threads`
  const covered = over ? title !== null : hidden

  useLayoutEffect(() => onTitle?.(title), [title, onTitle])
  useLayoutEffect(() => () => onTitle?.(null), [onTitle])
  useEffect(() => {
    const places = Object.keys(store.get(searchesAtom)).filter((one) => one.startsWith('desk:'))
    places.slice(0, -KEPT).forEach(forget)
  }, [])
  useLayoutEffect(() => {
    const list = box.current
    if (!list || shown === null) {
      fresh.current = true
      return
    }
    if (!covered) return
    const el = scrollerOf(list)
    const kept = keptAt(place)
    list.style.minHeight = rest ? `${el.clientHeight}px` : ''
    const start = rest ? list.offsetTop - (document.getElementById('board-toolbar')?.offsetHeight ?? 0) : 0
    el.scrollTop = kept.found === shown ? kept.top : Math.min(start, (rest && fresh.current ? rest() : el.scrollTop) ?? start)
    if (rest) list.style.minHeight = `${el.clientHeight - Math.max(0, list.getBoundingClientRect().top - el.getBoundingClientRect().top)}px`
    kept.found = shown
    kept.top = el.scrollTop
    fresh.current = false
  }, [place, covered, shown])

  const loadNext = () => {
    const el = box.current && scrollerOf(box.current)
    if (el && covered && answer && more && !broken && el.scrollHeight - el.scrollTop - el.clientHeight < MORE_PX) next()
  }
  const near = useRef(loadNext)
  useLayoutEffect(() => {
    near.current = loadNext
  })
  useEffect(loadNext, [covered, more, broken, answer])
  useLayoutEffect(() => {
    if (!covered || !box.current) return
    const el = scrollerOf(box.current)
    const from = el === document.documentElement ? document : el
    const scrolled = () => {
      keptAt(place).top = el.scrollTop
      near.current()
    }
    from.addEventListener('scroll', scrolled, { passive: true })
    return () => from.removeEventListener('scroll', scrolled)
  }, [place, covered])

  const area = (
    <section ref={box} id={RESULTS} aria-label={recent ? 'recent threads' : 'search results'} aria-busy={searching && !answer && !failed} className="relative">
      <Told words={failed || shown === null ? '' : nothing ? 'nothing found' : recent ? counted(threads.length, 'recent thread', 'recent threads') : (title ?? '')} />
      {failed ? (
        <Failed id="search-failed" words={failureOf(failed) ?? 'search did not load'} retry={retry} />
      ) : nothing ? (
        <p id="search-nothing" className="flex h-40 items-center justify-center text-sm text-textTertiary">
          nothing found
        </p>
      ) : (
        threads.length > 0 && (
          <div className="p-1">
            <ul className={CATALOG_GRID}>
              {threads.map((one) => (
                <li key={placeOf(one)} className="min-w-0">
                  <CatalogTile
                    card={cardOf(one)}
                    color={boardColor(one.hue)}
                    found={tileOf(one, answer?.words ?? '', only === undefined && (!answer || answer.board === null))}
                  />
                </li>
              ))}
            </ul>
          </div>
        )
      )}
      {growing && <MoreRow broken={broken} next={next} />}
    </section>
  )
  if (rest) return area
  const titled = (
    <>
      {title !== null && (
        <div className="mb-2 flex h-[34px] items-center">
          <DeskTitle title={title} />
        </div>
      )}
      {area}
    </>
  )
  if (!over) return titled
  return (
    <div data-desk-scroll="" className={cn('absolute inset-0 overflow-y-auto overscroll-contain bg-background', !covered && 'hidden')}>
      {titled}
    </div>
  )
}
