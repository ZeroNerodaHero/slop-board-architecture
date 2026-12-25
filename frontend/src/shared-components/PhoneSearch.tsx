import { RiArrowLeftSLine, RiSearchLine } from '@remixicon/react'
import { type KeyboardEvent, type ReactNode, useContext } from 'react'

import { shouldIgnore } from '@/infra/save-shortcut'
import { Button } from '@/shared-components/Button'
import { BAR_BUTTON } from '@/shared-components/PhoneBar'
import { BUTTON_ICON, FIELD_ICON, SearchTurnContext } from '@/shared-components/search-turn'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

const GLASS = 'pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2'

export function PhoneSearchButton({ id, disabled, onClick, className }: { id: string; disabled?: boolean; onClick: () => void; className?: string }) {
  const { turning } = useContext(SearchTurnContext)
  return (
    <Tooltip content="search" hideOnPress>
      <Button id={id} data-search-opener="" size="sm" aria-label="search" disabled={disabled} onClick={onClick} className={cn(BAR_BUTTON, className, turning && 'opacity-0')}>
        <RiSearchLine aria-hidden size={BUTTON_ICON} />
      </Button>
    </Tooltip>
  )
}

export function PhoneSearchRow({ id, onClose, children }: { id: string; onClose: () => void; children: ReactNode }) {
  const { on, turning } = useContext(SearchTurnContext)
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (shouldIgnore(e.nativeEvent)) return
    if (e.key === 'Escape') onClose()
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.target.blur()
  }
  return (
    <div role="search" inert={!on} onKeyDown={onKeyDown} className="relative flex h-full min-w-0 flex-1 items-center pb-[5px] pr-1">
      <button
        id={id}
        data-search-comes=""
        type="button"
        aria-label="close search"
        onClick={onClose}
        className="flex size-11 shrink-0 items-center rounded-control pl-2 text-textTertiary active:bg-backgroundSecondary focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primaryBlue"
      >
        <RiArrowLeftSLine aria-hidden size={20} />
      </button>
      <div className="relative flex min-w-0 flex-1">
        {turning && <span aria-hidden data-search-ring="" className={cn('absolute inset-0', on ? 'bg-primaryBlue' : 'bg-primaryStroke')} />}
        {turning && <span aria-hidden data-search-fill="" className="absolute inset-0 bg-backgroundSecondary" />}
        <div data-search-field="" className="flex min-w-0 flex-1">
          {children}
        </div>
        {turning && (
          <>
            <span aria-hidden data-search-icon-field="" className={cn(GLASS, 'text-textTertiary')}>
              <RiSearchLine size={FIELD_ICON} />
            </span>
            <span aria-hidden data-search-icon-button="" className={cn(GLASS, 'text-textPrimary')}>
              <RiSearchLine size={FIELD_ICON} />
            </span>
          </>
        )}
      </div>
    </div>
  )
}
