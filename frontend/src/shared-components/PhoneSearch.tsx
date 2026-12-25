import { RiArrowLeftSLine, RiSearchLine } from '@remixicon/react'
import type { KeyboardEvent, ReactNode } from 'react'

import { shouldIgnore } from '@/infra/save-shortcut'
import { Button } from '@/shared-components/Button'
import { BAR_BUTTON } from '@/shared-components/PhoneBar'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

export function PhoneSearchButton({ id, disabled, onClick, className }: { id: string; disabled?: boolean; onClick: () => void; className?: string }) {
  return (
    <Tooltip content="search" hideOnPress>
      <Button id={id} size="sm" aria-label="search" disabled={disabled} onClick={onClick} className={cn(BAR_BUTTON, className)}>
        <RiSearchLine aria-hidden size={18} />
      </Button>
    </Tooltip>
  )
}

export function PhoneSearchRow({ id, onClose, children }: { id: string; onClose: () => void; children: ReactNode }) {
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (shouldIgnore(e.nativeEvent)) return
    if (e.key === 'Escape') onClose()
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.target.blur()
  }
  return (
    <div role="search" onKeyDown={onKeyDown} className="relative flex h-full min-w-0 flex-1 items-center pb-[5px] pr-1">
      <button
        id={id}
        type="button"
        aria-label="close search"
        onClick={onClose}
        className="flex size-11 shrink-0 items-center rounded-control pl-2 text-textTertiary active:bg-backgroundSecondary focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue"
      >
        <RiArrowLeftSLine aria-hidden size={20} />
      </button>
      {children}
    </div>
  )
}
