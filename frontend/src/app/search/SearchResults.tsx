import { Fragment, useCallback, useMemo } from 'react'

import { useEarlyFilters, useFilters } from '@/app/board/prefs'
import { allowed } from '@/app/search/found-text'
import { FoundBoards, FoundGroups, FoundPeople } from '@/app/search/FoundStrips'
import { ThreadCards } from '@/app/search/ThreadCards'
import { type Favorite, useFavorites } from '@/infra/favorites'
import { type MyThread, useMyThreads } from '@/infra/my-threads'
import type { SiteAnswer } from '@/infra/site-search'

export const allowedThread = (one: MyThread, words: string[]) => allowed({ ...one, line: null }, { words })

function useShownThread() {
  const {
    filters: { words },
    hiddenBoards
  } = useEarlyFilters()
  return useCallback((one: MyThread) => !hiddenBoards?.includes(one.board) && allowedThread(one, words), [words, hiddenBoards])
}

export function useRecentThreads(on = true): MyThread[] {
  return useMyThreads(useShownThread(), on)
}

export function useFavoriteThreads(options?: Parameters<typeof useFavorites>[0]) {
  const { ready } = useEarlyFilters()
  const shown = useShownThread()
  const { threads, known, ...favorites } = useFavorites(options)
  return { ...favorites, known: known && ready, threads: useMemo(() => threads.filter(shown), [threads, shown]) }
}

const unmarked = <T extends MyThread>(threads: T[]) => threads.map((one) => ({ ...one, line: null }))

export function YourThreads({ threads, favorites }: { threads: MyThread[]; favorites: Favorite[] }) {
  const { ready } = useFilters()
  if (!ready) return null
  const headed = favorites.length > 0
  return (
    <>
      <ThreadCards name="favorites" title="favorites" threads={unmarked(favorites)} few headed />
      <ThreadCards name="yours" title={headed ? 'recent' : 'your threads'} threads={unmarked(threads)} headed={headed} />
    </>
  )
}

export function SearchResults({ found }: { found: SiteAnswer }) {
  const { filters, ready } = useFilters()
  if (!ready) return null
  const { words, board: only, boards, groups, people } = found
  const threads = found.threads.items.filter((post) => allowed(post, filters))
  const growing = only !== null && found.threads.more
  if (threads.length === 0 && [boards, groups, people].every((kind) => kind.items.length === 0)) {
    if (growing) return null
    return (
      <p id="search-nothing" role="status" className="flex h-40 items-center justify-center text-sm text-textTertiary">
        nothing found
      </p>
    )
  }
  const strips = [
    people.items.length > 0 && { key: 'people', after: 1, node: <FoundPeople people={people} words={words} rows={threads.length === 0} /> },
    groups.items.length > 0 && { key: 'groups', after: 3, node: <FoundGroups groups={groups} words={words} rows={threads.length === 0} /> },
    boards.items.length > 0 && { key: 'boards', after: 5, node: <FoundBoards boards={boards} words={words} /> }
  ].filter((strip) => strip !== false)
  return (
    <div id="search-results">
      <ThreadCards name="threads" title="threads" threads={threads} words={words} bare={only !== null} growing={growing} between={strips} />
      {threads.length === 0 && (
        <div className="pt-1.5">
          {strips.map(({ key, node }) => (
            <Fragment key={key}>{node}</Fragment>
          ))}
        </div>
      )}
    </div>
  )
}
