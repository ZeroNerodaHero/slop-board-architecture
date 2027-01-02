import { RiAddLine, RiDeleteBinLine, RiFileTextLine } from '@remixicon/react'
import { useAtomValue } from 'jotai'
import { useSyncExternalStore } from 'react'

import { Ago } from '@/app/board/clock'
import { type DraftMedia, mediaWords, type SavedDraft } from '@/app/board/drafts'
import { plainPost } from '@/app/board/post-format'
import { readPostAs, shownOf, subscribePostAs } from '@/app/board/post-as'
import { meAtom } from '@/infra/atoms/auth-atoms'
import { Button } from '@/shared-components/Button'
import { ConfirmDialog } from '@/shared-components/ConfirmDialog'
import { Tooltip } from '@/shared-components/Tooltip'
import { signPieces } from '@/shared-components/direction-marks'
import { cn } from '@/utils/cn'

const LABEL = 'flex h-5 items-center justify-between font-code text-[11px] text-textTertiary'
const CHIP = 'shrink-0 rounded-control border border-secondaryStroke bg-background px-1.5 py-px font-code text-[11px] font-normal leading-[normal]'

export const TRASH = 'h-[30px] w-[30px] shrink-0 p-0 text-textSecondary max-md:h-11 max-md:w-11'

function headOf(draft: SavedDraft): string {
  if (draft.mode === 'reply') return draft.title || 'thread'
  return draft.subject.trim()
}

function Thumb({ media }: { media: readonly DraftMedia[] }) {
  const first = media.find((item) => item.thumb) ?? media[0]
  return (
    <span className="relative flex h-[52px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-card border border-secondaryStroke bg-background text-textTertiary max-md:h-[46px] max-md:w-[60px]">
      {first?.thumb ? (
        <img src={first.thumb} alt="" className={cn('h-full w-full object-cover', !first.id && 'opacity-40')} />
      ) : first ? (
        <span className="truncate px-1 font-code text-[10px]">{first.kind}</span>
      ) : (
        <RiFileTextLine aria-hidden size={16} />
      )}
      {media.length > 1 && (
        <span className="absolute bottom-0 right-0 bg-background/85 px-1 font-code text-[10px] leading-[normal] text-textPrimary">{`+${media.length - 1}`}</span>
      )}
    </span>
  )
}

function DraftRow({
  draft,
  picked,
  open,
  onPick,
  onResume,
  onDelete
}: {
  draft: SavedDraft
  picked: boolean
  open: boolean
  onPick: () => void
  onResume: () => void
  onDelete: () => void
}) {
  const head = headOf(draft)
  return (
    <li
      data-draft={draft.id}
      className={cn(
        'flex items-center gap-3 rounded-card border-b border-l-[3px] border-b-primaryStroke border-l-transparent pr-4 hover:bg-backgroundTertiary max-md:pr-2',
        picked && 'border-l-primaryBlue bg-backgroundTertiary'
      )}
    >
      <button
        type="button"
        aria-pressed={picked}
        onClick={onPick}
        onDoubleClick={onResume}
        className="select-inherit flex min-w-0 flex-1 items-center gap-3.5 rounded-card py-2.5 pl-3.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue max-md:gap-2.5 max-md:pl-2"
      >
        <Thumb media={draft.media} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-2 whitespace-nowrap">
            <span className="shrink-0 font-code text-xs text-primaryBlue">{`/${draft.boardTitle}/`}</span>
            {draft.mode === 'reply' && <span className={cn(CHIP, 'text-textSecondary')}>reply</span>}
            <span className={cn('min-w-0 truncate', head ? 'font-semibold' : 'text-textTertiary')}>{head || 'untitled'}</span>
            {open && <span className={cn(CHIP, 'text-textSecondary')}>open</span>}
          </span>
          <span className="mt-0.5 truncate text-xs text-textSecondary">{signPieces(plainPost(draft.text)) || ' '}</span>
          <span className="mt-0.5 font-code text-[11px] text-textTertiary">
            <Ago at={draft.at} />
            {` · ${mediaWords(draft.media)}`}
          </span>
        </span>
      </button>
      <Tooltip content="delete draft">
        <Button size="sm" data-icon14="" aria-label="delete draft" onClick={onDelete} className={TRASH}>
          <RiDeleteBinLine aria-hidden size={14} />
        </Button>
      </Tooltip>
    </li>
  )
}

function DraftPreview({ draft }: { draft: SavedDraft | null }) {
  const me = useAtomValue(meAtom)
  const stored = useSyncExternalStore(subscribePostAs, () => (draft ? readPostAs(draft.board) : false), () => false)
  const name = shownOf(me, stored)
  const head = draft ? headOf(draft) : ''
  return (
    <div id="draft-preview" className="flex min-w-0 flex-col gap-1 border-primaryStroke px-4 py-3.5 max-lg:border-t lg:min-h-0 lg:border-l">
      <div className={LABEL}>
        <span className="text-textSecondary">preview</span>
        {draft && <span className="text-primaryBlue">{`/${draft.boardTitle}/ · ${draft.mode === 'reply' ? 'reply' : 'op'}`}</span>}
      </div>
      <div className="flex min-h-[160px] flex-col gap-2 overflow-y-auto rounded-card border border-primaryStroke bg-background p-3.5 [scrollbar-gutter:stable] lg:min-h-0 lg:flex-1">
        {draft ? (
          <>
            <div className="flex items-center gap-2 font-code text-xs leading-[normal] text-textTertiary">
              <span className={name ? 'text-primaryBlue' : 'text-increase'}>{name ?? 'anonymous'}</span>
              <Ago at={draft.at} />
              <span className={cn(CHIP, 'text-caution')}>draft</span>
            </div>
            <div className={cn('break-words text-[15px] leading-[1.3]', head ? 'font-semibold' : 'text-textTertiary')}>{head || 'untitled'}</div>
            {draft.text.trim() && <p className="whitespace-pre-wrap break-words text-[13px] leading-normal text-textSecondary">{signPieces(draft.text.trim())}</p>}
            {draft.media.length > 0 && (
              <div className="mt-1 flex flex-col gap-2">
                {draft.media.map((item) => (
                  <figure key={item.key} className="relative m-0 flex h-[208px] shrink-0 items-center justify-center overflow-hidden rounded-card border border-secondaryStroke bg-backgroundTertiary max-md:h-[180px]">
                    {item.thumb ? (
                      <img src={item.thumb} alt="" className={cn('h-full w-full object-cover', !item.id && 'opacity-40')} />
                    ) : (
                      <span className="font-code text-xs text-textTertiary">{item.kind}</span>
                    )}
                    <figcaption className="absolute bottom-0 left-0 flex max-w-full gap-2 bg-background/85 px-2 py-0.5 font-code text-[11px] text-textSecondary">
                      <span className="truncate">{item.name}</span>
                      {item.nsfw && item.id && <span className="shrink-0">nsfw</span>}
                      {!item.id && <span className="shrink-0 text-decrease">re-add</span>}
                    </figcaption>
                  </figure>
                ))}
              </div>
            )}
          </>
        ) : (
          <span className="m-auto font-code text-xs text-textTertiary">pick a draft</span>
        )}
      </div>
    </div>
  )
}

export function DraftsPane({
  drafts,
  picked,
  openId,
  onPick,
  onResume,
  onDelete,
  onBlank
}: {
  drafts: readonly SavedDraft[]
  picked: SavedDraft | null
  openId: string | null
  onPick: (draft: SavedDraft) => void
  onResume: (draft: SavedDraft) => void
  onDelete: (draft: SavedDraft) => void
  onBlank: () => void
}) {
  return (
    <div id="thread-drafts" role="tabpanel" aria-labelledby="thread-tab-drafts" className="min-h-0 overflow-y-auto overscroll-contain lg:grid lg:h-[460px] lg:grid-cols-[minmax(0,1fr)_480px] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden">
      <div className="flex min-w-0 flex-col lg:min-h-0">
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-primaryStroke pl-4 pr-4 font-code text-xs text-textTertiary max-md:h-[52px] max-md:pr-2">
          <span>{`${drafts.length} ${drafts.length === 1 ? 'draft' : 'drafts'}`}</span>
          <Button id="thread-blank" size="sm" onClick={onBlank} className="h-[30px] gap-1.5 py-0 text-xs max-md:h-11">
            <RiAddLine aria-hidden size={14} />
            new blank
          </Button>
        </div>
        {drafts.length > 0 ? (
          <ul id="thread-draft-list" className="lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
            {drafts.map((draft) => (
              <DraftRow
                key={draft.id}
                draft={draft}
                picked={draft.id === picked?.id}
                open={draft.id === openId}
                onPick={() => onPick(draft)}
                onResume={() => onResume(draft)}
                onDelete={() => onDelete(draft)}
              />
            ))}
          </ul>
        ) : (
          <p className="m-auto py-10 font-code text-xs text-textTertiary">no drafts</p>
        )}
      </div>
      <DraftPreview draft={picked} />
    </div>
  )
}

export function KeepDraftDialog({ subject, onKeep, onDiscard, onStay }: { subject: string; onKeep: () => void; onDiscard: () => void; onStay: () => void }) {
  return (
    <ConfirmDialog
      id="thread-keep"
      title="keep as draft?"
      message={subject.trim() || 'untitled'}
      stayOpen
      footer="split"
      no="discard"
      yes="keep draft"
      yesVariant="primary"
      onNoClick={onDiscard}
      opensOn="yes"
      onYes={onKeep}
      onNo={onStay}
    />
  )
}

export function DeleteDraftDialog({ draft, onDelete, onClose }: { draft: SavedDraft; onDelete: () => void; onClose: () => void }) {
  return (
    <ConfirmDialog
      id="draft-delete"
      title="delete draft?"
      message={`/${draft.boardTitle}/ · ${headOf(draft) || 'untitled'}`}
      no="cancel"
      yes="delete"
      onYes={onDelete}
      onNo={onClose}
    />
  )
}
