import { memo } from 'react'

import { AttachRow, ChipTile, PreviewPicture, PreviewVideo } from '@/app/board/attach-row'
import type { PreviewTile } from '@/app/board/new-thread'
import { PostEmbeds } from '@/app/board/post-embeds'
import { lineClass, parseLine, renderInline } from '@/app/board/post-format'
import { signPieces } from '@/shared-components/direction-marks'
import { LinkWords } from '@/shared-components/LinkWords'
import { cn } from '@/utils/cn'

const LABEL = 'mb-1 flex h-4 items-center justify-between font-code text-[11px] text-textTertiary'

const INERT = {
  link: (_href: string, label: string, key: string, host: string | null) => (
    <span key={key} className="text-primaryBlue [unicode-bidi:isolate]">
      <LinkWords text={label} host={host} />
    </span>
  )
}

function Line({ line }: { line: string }) {
  if (!line) return <div>{'\u00a0'}</div>
  const parsed = parseLine(line)
  return <div className={lineClass(parsed) || undefined}>{renderInline(parsed.parts, INERT)}</div>
}

export const ThreadPreview = memo(function ThreadPreview({
  boardTitle,
  subject,
  text,
  tiles,
  name,
  onPlay
}: {
  boardTitle: string
  subject: string
  text: string
  tiles: readonly PreviewTile[]
  name: string | null
  onPlay: (key: string) => void
}) {
  const shownSubject = subject.trim()
  return (
    <div id="thread-preview" className="hidden min-w-0 flex-col gap-2 border-l border-primaryStroke bg-background px-4 py-3.5 lg:flex lg:min-h-0">
      <div className={LABEL}>
        <span className="text-textSecondary">preview</span>
        <span className="text-primaryBlue">{`/${boardTitle}/ · op`}</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto rounded-card border border-primaryStroke bg-backgroundSecondary p-3 [scrollbar-gutter:stable] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue">
        <div className="flex items-center gap-2 font-code text-[11px] leading-[normal] text-textTertiary">
          <span className={cn('font-semibold', name ? 'text-primaryBlue' : 'text-increase')}>{name ?? 'anonymous'}</span>
          <span>just now</span>
          <span className="rounded-control border border-secondaryStroke px-1 text-textSecondary">op</span>
        </div>
        <div className={cn('break-words text-[15px] leading-[1.3]', shownSubject ? 'font-semibold' : 'font-normal text-textTertiary')}>
          {signPieces(shownSubject || 'subject')}
        </div>
        {tiles.length > 0 && (
          <AttachRow id="thread-preview-media" size="preview">
            {tiles.map((tile) =>
              tile.kind === 'image' ? (
                <PreviewPicture key={tile.key} src={tile.url} nsfw={tile.nsfw} />
              ) : tile.kind === 'video' ? (
                <PreviewVideo key={tile.key} shot={tile.shot} nsfw={tile.nsfw} onPlay={() => onPlay(tile.key)} />
              ) : (
                <ChipTile key={tile.key} kind={tile.chip} name={tile.name} meta={tile.meta} />
              )
            )}
          </AttachRow>
        )}
        <div className="flow-root break-words text-[13px] leading-[1.55] text-textPrimary/90">
          {text.trim() ? text.trim().split('\n').map((line, i) => <Line key={i} line={line} />) : <span className="text-textTertiary">post goes here</span>}
          <PostEmbeds text={text} />
        </div>
      </div>
    </div>
  )
})
