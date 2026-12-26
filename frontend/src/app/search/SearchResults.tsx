import { type ReactNode, useCallback, useMemo } from 'react'
import { Link } from 'react-router-dom'

import { boardColor } from '@/app/board/data'
import { plainSnippet } from '@/app/board/post-format'
import { useFilters } from '@/app/board/prefs'
import { Marked } from '@/app/search/Marked'
import { HEADING, textOf, ThreadCards } from '@/app/search/ThreadCards'
import { allows, type BoardFilters } from '@/contracts/board-filters'
import { groupWords } from '@/infra/api'
import { type Favorite, useFavorites } from '@/infra/favorites'
import { groupPath } from '@/infra/group-slugs'
import { type MyThread, useMyThreads } from '@/infra/my-threads'
import type { FoundKind, FoundThread, SiteAnswer } from '@/infra/site-search'
import { Face } from '@/shared-components/Face'
import { GroupMark } from '@/shared-components/GroupMark'
import { OAuthMark } from '@/shared-components/OAuthMark'
import { ProfileLink } from '@/shared-components/ProfileLink'

const ROW =
  'flex h-11 min-w-0 items-center gap-2 rounded-control px-3 text-sm text-textPrimary hover:bg-backgroundSecondary focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue'
const SMALL = 'shrink-0 font-code text-[10.5px] tabular-nums text-textTertiary'

function Row({ to, children }: { to: string; children: ReactNode }) {
  return (
    <li className="border-b border-primaryStroke">
      <Link to={to} className={ROW}>
        {children}
      </Link>
    </li>
  )
}

function Kind<T>({ name, kind, children }: { name: string; kind: FoundKind<T>; children: (item: T) => ReactNode }) {
  if (kind.items.length === 0) return null
  return (
    <section aria-labelledby={`found-${name}`} data-found={name}>
      <h2 id={`found-${name}`} className={HEADING}>
        {name}
      </h2>
      <ul>{kind.items.map(children)}</ul>
    </section>
  )
}

export const allowed = (post: FoundThread, filters: BoardFilters) => allows(filters, `${post.subject} ${textOf(post)} ${plainSnippet(post.excerpt ?? '', 140)}`)

export const allowedThread = (one: MyThread, words: string[]) => allowed({ ...one, line: null }, { words })

function useShownThread(board?: string) {
  const {
    filters: { words },
    hiddenBoards
  } = useFilters()
  return useCallback((one: MyThread) => (board === undefined || one.board === board) && !hiddenBoards?.includes(one.board) && allowedThread(one, words), [board, words, hiddenBoards])
}

export function useRecentThreads(on = true, board?: string): MyThread[] {
  return useMyThreads(useShownThread(board), on)
}

export function useFavoriteThreads(options?: Parameters<typeof useFavorites>[0]) {
  const { ready } = useFilters()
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
  return (
    <div id="search-results">
      <ThreadCards name="threads" title="threads" threads={threads} words={words} bare={only !== null} growing={growing} />
      <Kind name="boards" kind={boards}>
        {(board) => (
          <Row key={board.slug} to={`/board/${board.slug}`}>
            <span className="max-w-[60%] shrink-0 truncate font-code text-xs font-semibold" style={{ color: boardColor(board.hue) }}>
              /<Marked text={board.slug} words={words.replaceAll('/', ' ')} />/
            </span>
            <Marked text={board.title} words={words} className="min-w-0 flex-1 truncate text-[13px] text-textTertiary" />
          </Row>
        )}
      </Kind>
      <Kind name="groups" kind={groups}>
        {(group) => {
          const { title, tag } = groupWords(group)
          return (
            <Row key={group.name} to={groupPath(group.name)}>
              <GroupMark name={group.name} color={group.color} icon={group.icon} className="h-7 w-7 overflow-hidden rounded-avatar" />
              <Marked text={title} words={words} className="max-w-[60%] shrink-0 truncate font-semibold" />
              {tag && <span className={SMALL}>#{tag}</span>}
              <Marked text={group.line} words={words} className="min-w-0 flex-1 truncate text-textTertiary" />
            </Row>
          )
        }}
      </Kind>
      <Kind name="people" kind={people}>
        {(person) => (
          <li key={person.name} className="border-b border-primaryStroke">
            <ProfileLink person={person} className={ROW}>
              <Face name={person.name} version={person.avatar} className="h-7 w-7" />
              <Marked text={person.name} words={words} className="min-w-0 truncate" />
              {person.oauth_verified && <OAuthMark size={14} />}
            </ProfileLink>
          </li>
        )}
      </Kind>
    </div>
  )
}
