import { cn } from '@/lib/cn'
import { Tooltip } from '@/components/Tooltip'

export type Presence = 'online' | 'offline' | 'dnd' | 'streaming'

const WORD: Record<Presence, string> = {
  online: 'online',
  offline: 'offline',
  dnd: 'do not disturb',
  streaming: 'streaming'
}

export function PresenceSquare({ status, className, labelled = false }: { status: Presence; className?: string; labelled?: boolean }) {
  const streaming = status === 'streaming'
  const square = (
    <span
      role={labelled ? 'img' : undefined}
      aria-label={labelled ? WORD[status] : undefined}
      aria-hidden={labelled ? undefined : true}
      data-presence={status}
      className={cn(
        'absolute -bottom-0.5 -right-0.5 h-3 w-3 border-2',
        status === 'online' && 'bg-increase',
        status === 'offline' && 'bg-textTertiary',
        status === 'dnd' && 'bg-caution',
        streaming && 'bg-[linear-gradient(to_bottom_right,rgb(var(--increase))_50%,rgb(var(--primary-color))_50%)]',
        className
      )}
    />
  )
  if (!labelled) return square
  return <Tooltip content={WORD[status]}>{square}</Tooltip>
}
