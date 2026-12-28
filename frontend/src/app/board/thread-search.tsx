import { atom, useAtomValue } from 'jotai'
import { memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { flushSync } from 'react-dom'

import { Ago } from '@/app/board/clock'
import { flatPost } from '@/app/board/post-format'
import { useFilters } from '@/app/board/prefs'
import { Marked } from '@/app/search/Marked'
import { allows, type BoardFilters } from '@/contracts/board-filters'
import type { Post } from '@/contracts/model'
import { onAccountLeft } from '@/infra/atoms/auth-atoms'
import { shouldIgnore } from '@/infra/save-shortcut'
import { SEARCH_LETTERS } from '@/infra/site-search'
import { store } from '@/infra/store'
import { Face } from '@/shared-components/Face'
import { UNDER_SHEETS, useSheetBack } from '@/shared-components/MobileSheet'
import { SearchBox } from '@/shared-components/SearchBox'
import { Bone } from '@/shared-components/Skeleton'
import { cn } from '@/utils/cn'
import { enoughToSearch, foundLine, holdsWords } from '@/utils/found-words'
import { HIDE_BARS } from '@/utils/hide-bars'

export const THREAD_SEARCH_OPENER = 'thread-search-open'
const FIELD = 'phone-thread-search'

const EMPTY = { place: '', words: '' }
const searchAtom = atom(EMPTY)
const placeAtom = atom((get) => get(searchAtom).place)
const wordsAtom = atom((get) => get(searchAtom).words)
const coveredAtom = atom((get) => {
  const { place, words } = get(searchAtom)
  return enoughToSearch(words) ? place : ''
})

const empty = () => store.set(searchAtom, EMPTY)
const focus = (id: string) => document.getElementById(id)?.focus({ preventScroll: true })

onAccountLeft(empty)

export function closeThreadSearch() {
  flushSync(empty)
  focus(THREAD_SEARCH_OPENER)
}

export function useThreadSearch(place: string) {
  const searching = useAtomValue(placeAtom) === place
  const open = () => {
    flushSync(() => store.set(searchAtom, { place, words: '' }))
    focus(FIELD)
  }
  useSheetBack(closeThreadSearch, searching, true, UNDER_SHEETS)
  return { searching, open }
}

export function useForgetThreadSearch(place: string) {
  useEffect(() => empty, [place])
}

export function useThreadCovered(place: string): boolean {
  return useAtomValue(coveredAtom) === place
}

export function ThreadSearchBox({ place }: { place: string }) {
  const words = useAtomValue(wordsAtom)
  return <SearchBox id={FIELD} label="search this thread" value={words} onChange={(next) => store.set(searchAtom, { place, words: next })} maxLength={SEARCH_LETTERS} className="h-11" />
}

const flats = new WeakMap<Post, string>()

function flatOf(post: Post): string {
  const kept = flats.get(post)
  if (kept !== undefined) return kept
  const flat = flatPost(post.text)
  flats.set(post, flat)
  return flat
}

function lineOf(post: Post, subject: string, words: string, filters: BoardFilters): string | null {
  const text = flatOf(post)
  if (!allows(filters, post.op ? `${subject} ${text}` : text)) return null
  if (holdsWords(text, words)) return foundLine(text, words)
  return post.op && holdsWords(subject, words) ? subject : null
}

const FoundPost = memo(function FoundPost({ post, line, words, onPick }: { post: Post; line: string; words: string; onPick: (id: number) => void }) {
  const { author } = post
  return (
    <li className="border-b border-primaryStroke">
      <button
        type="button"
        data-found-post={post.id}
        onClick={() => onPick(post.id)}
        className="select-inherit flex w-full flex-col gap-1 rounded-control px-3 py-2.5 text-left hover:bg-backgroundSecondary focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue bubble:rounded-none"
      >
        <span className="flex h-4 w-full items-center gap-1.5 whitespace-nowrap font-code text-[10.5px] text-textTertiary">
          {author && <Face name={author.name} version={author.avatar} className="h-4 w-4 shrink-0 rounded-avatar text-[8px]" />}
          <span className={cn('min-w-0 truncate font-semibold', author ? 'text-[11px] text-primaryBlue' : 'text-increase')}>{author?.name ?? 'anonymous'}</span>
          <Ago at={post.at} short className="shrink-0" />
          <span className="ml-auto shrink-0">{`no.${post.id}`}</span>
        </span>
        <Marked text={line} words={words} className="line-clamp-3 w-full text-[13.5px] leading-[1.45] text-textPrimary [overflow-wrap:anywhere]" />
      </button>
    </li>
  )
})

export function ThreadFound({ posts, subject, rest, onJump }: { posts: Post[]; subject: string; rest: boolean; onJump: (id: number) => void }) {
  const words = useDeferredValue(useAtomValue(wordsAtom))
  const { filters, ready } = useFilters()
  const box = useRef<HTMLDivElement>(null)
  const found = useMemo(
    () =>
      posts.flatMap((post) => {
        const line = ready ? lineOf(post, subject, words, filters) : null
        return line === null ? [] : [{ post, line }]
      }),
    [posts, subject, words, filters, ready]
  )
  const pick = useCallback(
    (id: number) => {
      closeThreadSearch()
      onJump(id)
    },
    [onJump]
  )
  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = 0
  }, [words])
  const waiting = rest || !ready
  return (
    <div
      ref={box}
      id="thread-found"
      aria-busy={waiting}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !shouldIgnore(e.nativeEvent)) closeThreadSearch()
      }}
      className={cn('absolute inset-0 overflow-y-auto overflow-x-hidden overscroll-contain bg-background pb-[env(safe-area-inset-bottom)]', HIDE_BARS)}
    >
      {found.length === 0 && !waiting ? (
        <p id="thread-found-none" role="status" className="flex items-center justify-center py-16 text-center text-sm text-textTertiary">
          no posts match
        </p>
      ) : (
        <>
          <ul>
            {found.map(({ post, line }) => (
              <FoundPost key={post.id} post={post} line={line} words={words} onPick={pick} />
            ))}
          </ul>
          <div className="flex h-11 items-center px-3">{waiting && <Bone className="h-3 w-24" />}</div>
        </>
      )}
    </div>
  )
}
