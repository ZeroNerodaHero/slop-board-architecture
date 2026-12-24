import { memo } from 'react'

import { Ago } from '@/app/board/clock'
import { rowOf } from '@/app/board/attach-order'
import { PostAttachments, viewable } from '@/app/board/attach-row'
import { boardColor } from '@/app/board/data'
import { LeadThumb } from '@/app/board/lead-thumb'
import { quoteIdsOf } from '@/app/board/post-format'
import { PostText } from '@/app/board/quotes'
import type { Author, Board, Post, ThreadCard } from '@/contracts/model'
import { usePhoneBack } from '@/infra/back-trail'
import { pictureSrc } from '@/infra/chat-video'
import { pictureKey, videoKey } from '@/infra/media-gallery'
import { Badge } from '@/shared-components/Badge'
import { LineActions } from '@/shared-components/ChatLine'
import { ACTIONS_HIDDEN, ACTIONS_SHOWN, useLongPress } from '@/shared-components/ChatLineParts'
import { Face } from '@/shared-components/Face'
import { MediaBox } from '@/shared-components/MediaBox'
import { useOpenMedia } from '@/shared-components/media-context'
import { OAuthMark } from '@/shared-components/OAuthMark'
import { PhoneBar, PhoneBoardLink } from '@/shared-components/PhoneBar'
import { ProfileLink } from '@/shared-components/ProfileLink'
import { cn } from '@/utils/cn'
import { shortCount } from '@/utils/count'

const TALL = "relative after:absolute after:inset-x-0 after:-bottom-2 after:-top-1.5 after:content-['']"
const NAME = 'inline-flex h-[30px] min-w-11 items-center gap-1 font-code text-[11px] font-semibold text-primaryBlue'

export function PhoneThreadBar({ board, slug, card }: { board: Board | null; slug: string; card: ThreadCard | null }) {
  const back = usePhoneBack()
  const home = `/board/${slug}`
  return (
    <PhoneBar back={back}>
      {board && <PhoneBoardLink to={home} name={`/${board.slug}/`} color={boardColor(board.hue)} onClick={back.to === home ? back.onClick : undefined} />}
      {card && (
        <span id="phone-thread-meta" className="ml-auto shrink-0 font-code text-[10.5px] tabular-nums text-textTertiary">
          {`${shortCount(card.replies)} re`}
          <span className="max-[359px]:hidden">{` · ${shortCount(card.views)} ${card.views === 1 ? 'view' : 'views'}`}</span>
        </span>
      )}
    </PhoneBar>
  )
}

export function PhoneThreadHead({ subject }: { subject: string }) {
  return (
    <h1 id="thread-title" className="pb-2 pt-2.5 text-[19px] font-bold leading-[1.15] tracking-[-0.02em] [overflow-wrap:anywhere]">
      {subject}
    </h1>
  )
}

function Poster({ author }: { author?: Author }) {
  if (!author) return <span className="font-code text-[10.5px] font-semibold text-increase">anonymous</span>
  const face = <Face name={author.name} version={author.avatar} className="h-4 w-4 shrink-0 rounded-avatar text-[8px]" />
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

function Figure({ post, at, total }: { post: Post; at: number; total: number }) {
  const open = useOpenMedia()
  const entry = rowOf(post)[0]
  if (!entry || entry.kind === 'voice') return null
  const image = entry.kind === 'image' ? entry.image : null
  const file = entry.kind === 'file' ? entry.file : null
  const key = image ? pictureKey(image.id) : file?.videoId ? videoKey(file.videoId) : null
  return (
    <span className="float-left mb-1 mr-2.5 mt-0.5 block w-28 overflow-hidden">
      <button
        type="button"
        id={`p${post.id}-media`}
        aria-label={`open ${image ? 'image' : 'video'} ${at + 1} of ${total}`}
        disabled={key === null}
        onClick={() => {
          if (key) open?.(key)
        }}
        className="relative block h-[92px] w-28 overflow-hidden rounded-card border border-secondaryStroke bg-backgroundTertiary focus-visible:border-primaryBlue focus-visible:outline-none"
      >
        {image ? <MediaBox src={pictureSrc(image.id)} fit="cover" className="h-full w-full" /> : <LeadThumb src={file?.poster ?? null} video mark="md" />}
      </button>
      {file && <span className="mt-[3px] block truncate font-code text-[9.5px] leading-3 text-textTertiary">{file.name}</span>}
    </span>
  )
}

export const PhonePost = memo(function PhonePost({
  post,
  mine,
  asked,
  lit,
  start,
  total,
  onReply,
  onAsk,
  onJump,
  onQuote,
  known
}: {
  post: Post
  mine: boolean
  asked: boolean
  lit: boolean
  start: number
  total: number
  onReply: (post: Post) => void
  onAsk: (id: number) => Promise<void>
  onJump: (id: number) => void
  onQuote: (id: number) => void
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
        'group/line relative flow-root text-[13.5px] leading-[1.45] text-textPrimary [-webkit-touch-callout:none] [overflow-wrap:anywhere] [@media(hover:none)]:select-none',
        post.op ? 'pb-1.5' : 'mt-1.5 rounded-card border border-primaryStroke bg-backgroundSecondary px-2 pb-[9px]',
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
      <header className="flex h-[30px] items-center gap-1.5 whitespace-nowrap">
        <span className="flex min-w-0 items-center gap-1.5">
          <Poster author={post.author} />
        </span>
        <Ago at={post.at} short className="shrink-0 font-code text-[10.5px] text-textTertiary" />
        <button
          type="button"
          aria-label={`quote no.${post.id}`}
          onClick={() => onQuote(post.id)}
          className={cn(TALL, 'ml-auto h-[30px] min-w-16 shrink-0 rounded-control text-right font-code text-[10.5px] text-textSecondary hover:text-primaryBlue focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue')}
        >
          {`no.${post.id}`}
        </button>
      </header>
      {single && <Figure post={post} at={start} total={total} />}
      {count > 0 && !single && (
        <div className="mb-2 mt-1">
          <PostAttachments post={post} at={start} total={total} />
        </div>
      )}
      {reply && (
        <button
          type="button"
          aria-label={`go to no.${reply.id}`}
          onClick={() => onJump(reply.id)}
          className="relative block h-6 min-w-11 rounded-control text-left font-code text-xs text-primaryBlue after:absolute after:-inset-y-2.5 after:inset-x-0 after:content-[''] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
        >
          {`>>${reply.id}`}
        </button>
      )}
      {post.text && (
        <div className="[&>p+p]:mt-[0.5lh]">
          <PostText text={post.text} known={known} onJump={onJump} />
        </div>
      )}
    </article>
  )
})
