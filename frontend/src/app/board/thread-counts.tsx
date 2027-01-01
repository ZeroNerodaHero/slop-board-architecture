import { useTick } from '@/app/board/clock'
import type { Counts } from '@/app/board/last-post'
import { Tooltip } from '@/shared-components/Tooltip'
import { counted, shortCount } from '@/utils/count'
import { agoLine, agoSpoken } from '@/utils/since'

const LINE = 'flex h-8 min-w-[19.2em] shrink-0 items-center justify-end whitespace-pre font-code text-xs tabular-nums text-textTertiary'

function Slash() {
  return <span className="opacity-50"> / </span>
}

export function ThreadCounts({ counts }: { counts: Counts | null }) {
  const now = useTick()
  if (!counts) return <span aria-hidden className={LINE} />
  const when = new Date(counts.at)
  const iso = when.toISOString()
  const { views } = counts
  const spoken = [
    counted(counts.images, 'image', 'images'),
    counted(counts.replies, 'reply', 'replies'),
    ...(views === undefined ? [] : [counted(views, 'view', 'views')]),
    `last post ${agoSpoken(iso, now)}`
  ]
  return (
    <span
      id="thread-counts"
      role="img"
      aria-label={spoken.join(', ')}
      className={LINE}
    >
      {shortCount(counts.images)}i<Slash />
      {shortCount(counts.replies)}r<Slash />
      {views !== undefined && (
        <>
          {shortCount(views)}v<Slash />
        </>
      )}
      <Tooltip content={when.toLocaleString()}>
        <time dateTime={iso}>{agoLine(iso, now)}</time>
      </Tooltip>
    </span>
  )
}
