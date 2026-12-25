import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { Ago } from '@/app/board/clock'
import { boardColor } from '@/app/board/data'
import { plainPost, plainSnippet } from '@/app/board/post-format'
import { useFilters } from '@/app/board/prefs'
import { allows, type BoardFilters } from '@/contracts/board-filters'
import { groupWords } from '@/infra/api'
import { groupPath } from '@/infra/group-slugs'
import type { FoundKind, FoundReply, FoundThread, SiteAnswer } from '@/infra/site-search'
import { markedPieces } from '@/shared-components/direction-marks'
import { Face } from '@/shared-components/Face'
import { GroupMark } from '@/shared-components/GroupMark'
import { OAuthMark } from '@/shared-components/OAuthMark'
import { ProfileLink } from '@/shared-components/ProfileLink'
import { cardBound } from '@/shared-components/text-bound'
import { cn } from '@/utils/cn'
import { foundPieces } from '@/utils/found-words'

const ROW =
  'flex h-11 min-w-0 items-center gap-2 rounded-control px-3 text-sm text-textPrimary hover:bg-backgroundSecondary focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue'
const SMALL = 'shrink-0 font-code text-[10.5px] tabular-nums text-textTertiary'

function Marked({ text, words, className }: { text: string; words: string; className?: string }) {
  const bound = cardBound(text)
  return (
    <span className={cn(className, bound.className)}>
      {foundPieces(bound.text, words).map((piece, i) =>
        piece.found ? (
          <mark key={i} className="rounded-control bg-primaryBlue/25 text-inherit">
            {markedPieces(piece.text)}
          </mark>
        ) : (
          <span key={i}>{markedPieces(piece.text)}</span>
        )
      )}
    </span>
  )
}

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
      <h2 id={`found-${name}`} className="flex h-8 items-end justify-between border-b border-secondaryStroke px-3 pb-1.5 font-code text-[11px] leading-none text-textTertiary">
        {name}
        <span className="tabular-nums">
          {kind.items.length}
          {kind.more && '+'}
        </span>
      </h2>
      <ul>{kind.items.map(children)}</ul>
    </section>
  )
}

function Slug({ slug, hue }: { slug: string; hue: number }) {
  return (
    <span className="max-w-[38%] shrink-0 truncate font-code text-xs font-semibold" style={{ color: boardColor(hue) }}>
      /{slug}/
    </span>
  )
}

function Post({ post, words, line, to }: { post: FoundThread; words: string; line: string; to: string }) {
  return (
    <Row to={to}>
      <Slug slug={post.board} hue={post.hue} />
      <Marked text={line} words={words} className="min-w-0 flex-1 truncate" />
      {post.archived && <span className={SMALL}>archive</span>}
      <Ago short at={post.at} className={SMALL} />
    </Row>
  )
}

const flat = (line: string) => plainPost(line).replace(/\s+/g, ' ').trim()

function allowed<T extends FoundThread>(kind: FoundKind<T>, filters: BoardFilters): FoundKind<T> {
  return { ...kind, items: kind.items.filter((post) => allows(filters, `${post.subject} ${post.line ?? ''} ${plainSnippet(post.excerpt ?? '', 140)}`)) }
}

export function SearchResults({ found }: { found: SiteAnswer }) {
  const { filters, ready } = useFilters()
  if (!ready) return null
  const { words, boards, groups, people } = found
  const threads = allowed(found.threads, filters)
  const replies = allowed<FoundReply>(found.replies, filters)
  if ([boards, threads, replies, groups, people].every((kind) => kind.items.length === 0)) {
    return (
      <p id="search-nothing" role="status" className="flex h-40 items-center justify-center text-sm text-textTertiary">
        nothing found
      </p>
    )
  }
  return (
    <div id="search-results">
      <Kind name="boards" kind={boards}>
        {(board) => (
          <Row key={board.slug} to={`/board/${board.slug}`}>
            <span className="max-w-[60%] shrink-0 truncate font-code font-semibold" style={{ color: boardColor(board.hue) }}>
              /<Marked text={board.slug} words={words.replaceAll('/', ' ')} />/
            </span>
            {board.title.toLowerCase() !== board.slug && <Marked text={board.title} words={words} className="min-w-0 flex-1 truncate text-textSecondary" />}
          </Row>
        )}
      </Kind>
      <Kind name="threads" kind={threads}>
        {(thread) => (
          <Post key={`${thread.board}/${thread.slug}`} post={thread} words={words} line={thread.line === null ? thread.subject : flat(thread.line) || thread.subject} to={`/board/${thread.board}/${thread.slug}`} />
        )}
      </Kind>
      <Kind name="replies" kind={replies}>
        {(reply) => <Post key={reply.id} post={reply} words={words} line={flat(reply.line)} to={`/board/${reply.board}/${reply.slug}#p${reply.id}`} />}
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
              <Marked text={person.name} words={words} className="min-w-0 truncate font-semibold" />
              {person.oauth_verified && <OAuthMark size={14} />}
            </ProfileLink>
          </li>
        )}
      </Kind>
    </div>
  )
}
