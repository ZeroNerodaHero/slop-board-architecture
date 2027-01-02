import { memo, type ReactNode } from 'react'

import { Ago } from '@/app/board/clock'
import { rowOf } from '@/app/board/attach-order'
import { PostAttachments, viewable } from '@/app/board/attach-row'
import { boardColor } from '@/app/board/data'
import { LeadThumb } from '@/app/board/lead-thumb'
import { PostEmbeds } from '@/app/board/post-embeds'
import { quoteIdsOf } from '@/app/board/post-format'
import { PostText } from '@/app/board/quotes'
import { PHONE_POST_HEAD, PHONE_POST_WORDS, PHONE_SUBJECT, phonePost } from '@/app/board/shapes'
import { SharePost } from '@/app/board/share-post'
import { closeThreadSearch, THREAD_SEARCH_OPENER, ThreadSearchBox, useThreadSearch } from '@/app/board/thread-search'
import type { Author, Board, Post, PostFile } from '@/contracts/model'
import { usePhoneBack } from '@/infra/back-trail'
import { isRemoved, useRemoved } from '@/infra/removed-pictures'
import { pictureSrc } from '@/infra/chat-video'
import { isCovered, uncover, useCoveredPictures } from '@/infra/covered-pictures'
import { pictureKey, videoKey } from '@/infra/media-gallery'
import { Badge } from '@/shared-components/Badge'
import { LineActions } from '@/shared-components/ChatLine'
import { ACTIONS_HIDDEN, ACTIONS_SHOWN, useLongPress } from '@/shared-components/ChatLineParts'
import { Face } from '@/shared-components/Face'
import { MediaBox } from '@/shared-components/MediaBox'
import { useOpenMedia } from '@/shared-components/media-context'
import { OAuthMark } from '@/shared-components/OAuthMark'
import { PhoneBar } from '@/shared-components/PhoneBar'
import { PhoneSearchButton, PhoneSearchRow } from '@/shared-components/PhoneSearch'
import { ProfileLink } from '@/shared-components/ProfileLink'
import { signPieces } from '@/shared-components/direction-marks'
import { cn } from '@/utils/cn'

const FIGURE = [112, 92] as const
const TALL = "relative after:absolute after:inset-x-0 after:-bottom-2 after:-top-1.5 after:content-['']"
const NAME = 'inline-flex h-[30px] min-w-11 items-center gap-1 font-code text-[11px] font-semibold text-primaryBlue'

export function PhoneThreadBar({ board, place, children }: { board: Board | null; place: string; children?: ReactNode }) {
  const back = usePhoneBack()
  const { searching, open } = useThreadSearch(place)
  return (
    <PhoneBar
      back={back}
      name={board && `/${board.slug}/`}
      color={board ? boardColor(board.hue) : undefined}
      search={
        board && searching ? (
          <PhoneSearchRow id="thread-search-close" onClose={closeThreadSearch}>
            <ThreadSearchBox place={place} />
          </PhoneSearchRow>
        ) : undefined
      }
    >
      {children}
      <PhoneSearchButton id={THREAD_SEARCH_OPENER} disabled={!board} onClick={open} />
    </PhoneBar>
  )
}

export function PhoneThreadHead({ subject }: { subject: string }) {
  return (
    <h1 id="thread-title" className={cn(PHONE_SUBJECT, '[overflow-wrap:anywhere]')}>
      {signPieces(subject)}
    </h1>
  )
}

function Poster({ author }: { author?: Author }) {
  if (!author) return <span className="font-code text-[10.5px] font-semibold text-increase">anonymous</span>
  const face = <Face name={author.name} version={author.avatar} className="h-5 w-5 shrink-0 rounded-avatar text-[9px]" />
  const person = { name: author.name, verified: author.verified, oauth_verified: author.oauth_verified, avatar: author.avatar, groups: author.groups, has_page: author.has_page }
  return (
    <>
      {author.verified ? (
        <ProfileLink person={person} className={cn(NAME, TALL, 'rounded-control focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue')}>
          {face}
          <span className="max-w-[140px] truncate">{author.name}</span>
        </ProfileLink>
      ) : (
        <span className={NAME}>
          {face}
          <span className="max-w-[140px] truncate">{author.name}</span>
        </span>
      )}
      {author.oauth_verified && <OAuthMark size={12} />}
      {author.groups.map((group) => (
        <Badge key={group.name} group={group} card size="sm" />
      ))}
    </>
  )
}

function FileName({ file }: { file: PostFile }) {
  const clip = useRemoved(file.src)
  const poster = useRemoved(file.poster)
  const removed = clip || poster
  return <span className={cn('mt-[3px] block truncate font-code text-[9.5px] leading-3 text-textTertiary', removed && 'h-3')}>{!removed && signPieces(file.name)}</span>
}

function Figure({ post }: { post: Post }) {
  const open = useOpenMedia()
  useCoveredPictures()
  const entry = rowOf(post)[0]
  if (!entry || entry.kind === 'voice') return null
  const image = entry.kind === 'image' ? entry.image : null
  const file = entry.kind === 'file' ? entry.file : null
  const key = image ? pictureKey(image.id) : file?.videoId ? videoKey(file.videoId) : null
  const src = image ? image.src : file?.poster
  const covered = isCovered(src)
  return (
    <span className="float-left mb-1 mr-2.5 mt-0.5 block w-28 overflow-hidden">
      <button
        type="button"
        id={`p${post.id}-media`}
        aria-label={covered ? `show nsfw ${image ? 'picture' : 'video'}` : image ? 'open image' : 'open video'}
        disabled={key === null}
        onClick={() => {
          if (covered) uncover(src)
          else if (key) open?.(key)
        }}
        className="relative block h-[92px] w-28 overflow-hidden rounded-card border border-secondaryStroke bg-backgroundTertiary focus-visible:border-primaryBlue focus-visible:outline-none"
      >
        {image ? <MediaBox src={pictureSrc(image.id)} box={FIGURE} shape={image.aspect} fit="cover" className="h-full w-full" /> : <LeadThumb src={file?.poster ?? (file && isRemoved(file.src) ? file.src : null)} video mark="md" />}
      </button>
      {file && <FileName file={file} />}
    </span>
  )
}

export const PhonePost = memo(function PhonePost({
  post,
  mine,
  asked,
  lit,
  onReply,
  onAsk,
  onJump,
  onQuote,
  onHideCard,
  known
}: {
  post: Post
  mine: boolean
  asked: boolean
  lit: boolean
  onReply: (post: Post) => void
  onAsk: (id: number) => Promise<void>
  onJump: (id: number) => void
  onQuote: (id: number) => void
  onHideCard?: (post: Post) => void
  known: ReadonlyMap<number, Post>
}) {
  const { ref, handlers, open: pressed } = useLongPress<HTMLElement>()
  const count = rowOf(post).length
  const single = count === 1 && viewable(post) === 1
  const reply = post.reply && !quoteIdsOf(post.text).includes(post.reply.id) ? post.reply : null
  return (
    <article
      id={`p${post.id}`}
      data-post={post.id}
      data-lit={lit || undefined}
      ref={ref}
      {...handlers}
      className={cn(
        PHONE_POST_WORDS,
        'group/line relative flow-root text-textPrimary [-webkit-touch-callout:none] [overflow-wrap:anywhere] [@media(hover:none)]:select-none',
        phonePost(post.op),
        !post.op && (lit || pressed) && 'bg-backgroundTertiary',
        !post.op && lit && 'border-primaryBlue'
      )}
    >
      <span
        data-line-actions
        className={cn(
          'absolute right-2 z-10 flex items-center overflow-hidden rounded-control border border-primaryStroke bg-backgroundSecondary',
          post.op ? 'top-0' : '-top-3.5',
          pressed ? ACTIONS_SHOWN : ACTIONS_HIDDEN
        )}
      >
        <LineActions
          onReply={() => onReply(post)}
          extra={<SharePost post={post} phone />}
          text={post.text}
          menu={
            mine
              ? []
              : [
                  {
                    key: 'friend',
                    label: asked ? 'request sent' : 'add friend',
                    disabled: asked,
                    flash: asked ? undefined : 'request sent',
                    onPick: () => onAsk(post.id)
                  }
                ]
          }
        />
      </span>
      <header className={cn(PHONE_POST_HEAD, 'whitespace-nowrap')}>
        <span className="flex min-w-0 items-center gap-1.5">
          <Poster author={post.author} />
        </span>
        <Ago at={post.at} short className="shrink-0 font-code text-[10.5px] text-textTertiary" />
        <button
          type="button"
          aria-label={`quote no.${post.id}`}
          onClick={() => onQuote(post.id)}
          className={cn('select-inherit', TALL, 'ml-auto h-[30px] min-w-16 shrink-0 rounded-control text-right font-code text-[10.5px] text-textSecondary hover:text-primaryBlue focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue')}
        >
          {`no.${post.id}`}
        </button>
      </header>
      {single && <Figure post={post} />}
      {count > 0 && !single && (
        <div className="mb-2 mt-1">
          <PostAttachments post={post} />
        </div>
      )}
      {reply && (
        <button
          type="button"
          aria-label={`go to no.${reply.id}`}
          onClick={() => onJump(reply.id)}
          className="select-inherit relative block h-6 min-w-11 rounded-control text-left font-code text-xs text-primaryBlue after:absolute after:-inset-y-2.5 after:inset-x-0 after:content-[''] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
        >
          {`>>${reply.id}`}
        </button>
      )}
      {post.text && (
        <div className="[&>p+p]:mt-[0.5lh]">
          <PostText text={post.text} known={known} onJump={onJump} />
        </div>
      )}
      <PostEmbeds text={post.text} still={post.still} card={post.card} links={post.links} onHide={onHideCard && (() => onHideCard(post))} />
    </article>
  )
})
