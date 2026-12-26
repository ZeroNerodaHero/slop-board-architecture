import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { cardOf } from '@/app/board/board-search'
import { CATALOG_GRID, CatalogTile, OpText } from '@/app/board/catalog'
import { boardColor } from '@/app/board/data'
import { failureOf } from '@/app/board/failure'
import { useFilters } from '@/app/board/prefs'
import { Failed } from '@/app/home/phone-lists'
import { useSearchKeys } from '@/app/search/search-keys'
import { MoreRow, useOwnList, useYours } from '@/app/search/search-lists'
import { forget, keptAt, searchesAtom } from '@/app/search/search-state'
import { CARD_MARK, FoundText, Marked } from '@/app/search/Marked'
import { allowed } from '@/app/search/SearchResults'
import { placeOf } from '@/infra/my-threads'
import { type FoundThread, useSiteSearch } from '@/infra/site-search'
import { store } from '@/infra/store'
import { counted } from '@/utils/count'
import { enoughToSearch } from '@/utils/found-words'

const MORE_PX = 600
const YOURS = 'yours'
const FAILED = 'failed'
const RESULTS = 'desk-results'
const KEPT = 20

function usePressOutside(field: string, on: boolean, onClose: () => void) {
  const close = useRef(onClose)
  useLayoutEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    if (!on) return
    const onClick = ({ target }: MouseEvent) => {
      if (target instanceof Element && !target.closest(`#${field}-box, #${RESULTS} :is(a, button), dialog`)) close.current()
    }
    document.addEventListener('click', onClick, { capture: true })
    return () => document.removeEventListener('click', onClick, { capture: true })
  }, [field, on])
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
  covered,
  onTitle,
  onType,
  onClose
}: {
  field: string
  place: string
  words: string
  board: string | null
  covered: boolean
  onTitle: (title: string | null) => void
  onType: (next: string) => void
  onClose: () => void
}) {
  const box = useRef<HTMLElement>(null)
  useSearchKeys(field, `#${RESULTS} li`, { words, onType, onClose })
  usePressOutside(field, words === '', onClose)
  const searching = enoughToSearch(words)
  const { filters, ready } = useFilters()
  const { found, earlier, failure, retry, more, broken, next } = useSiteSearch(searching ? words : '', board)
  const [cleared, setCleared] = useState<string | null>(null)
  const name = found ? `${found.board ?? ''} ${found.words}` : null
  if (!searching && cleared !== name) setCleared(name)
  const failed = searching && failure
  const answer = searching && !failed && ready && found && !(earlier && name === cleared) ? found : null
  const rows = useYours(place, box, true).yours
  const ownList = useOwnList(place, !failed && !answer)
  const recent = ready && !failed && !answer && !ownList && rows.length > 0
  const threads: FoundThread[] = answer ? answer.threads.items.filter((post) => allowed(post, filters)) : recent ? rows.map((one) => ({ ...one, line: null })) : []
  const growing = !!answer?.threads.more && answer.board !== null
  const nothing = !!answer && threads.length === 0 && !growing
  const shown = failed ? FAILED : answer ? name : recent ? YOURS : null
  const count = `${threads.length}${answer?.threads.more ? '+' : ''}`
  const title = shown === null ? null : recent ? 'recent threads' : threads.length === 0 ? '' : count === '1' ? '1 thread' : `${count} threads`

  useLayoutEffect(() => onTitle(title), [title, onTitle])
  useLayoutEffect(() => () => onTitle(null), [onTitle])
  useEffect(() => {
    const places = Object.keys(store.get(searchesAtom)).filter((one) => one.startsWith('desk:'))
    places.slice(0, -KEPT).forEach(forget)
  }, [])
  useLayoutEffect(() => {
    if (!covered || shown === null) return
    const kept = keptAt(place)
    const el = document.documentElement
    el.scrollTop = kept.found === shown ? kept.top : 0
    kept.found = shown
    kept.top = el.scrollTop
  }, [place, covered, shown])

  const loadNext = () => {
    const el = document.documentElement
    if (covered && answer && more && !broken && el.scrollHeight - el.scrollTop - el.clientHeight < MORE_PX) next()
  }
  const near = useRef(loadNext)
  useLayoutEffect(() => {
    near.current = loadNext
  })
  useEffect(loadNext, [covered, more, broken, answer])
  useLayoutEffect(() => {
    if (!covered) return
    const scrolled = () => {
      keptAt(place).top = document.documentElement.scrollTop
      near.current()
    }
    document.addEventListener('scroll', scrolled, { passive: true })
    return () => document.removeEventListener('scroll', scrolled)
  }, [place, covered])

  return (
    <>
      {title !== null && (
        <div className="mb-2 flex h-[34px] items-center">
          <h2 className="mr-auto min-w-0 truncate pl-1 text-sm font-semibold text-textSecondary">{title}</h2>
        </div>
      )}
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
                      found={tileOf(one, answer?.words ?? '', !answer || answer.board === null)}
                    />
                  </li>
                ))}
              </ul>
            </div>
          )
        )}
        {growing && <MoreRow broken={broken} next={next} />}
      </section>
    </>
  )
}
