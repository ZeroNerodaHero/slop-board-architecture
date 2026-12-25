import { RiAddLine } from '@remixicon/react'

import { Button } from '@/shared-components/Button'
import { Tooltip } from '@/shared-components/Tooltip'
import { cn } from '@/utils/cn'

export function NewThreadButton({ dropping = false, disabled, className, onClick }: { dropping?: boolean; disabled?: boolean; className: string; onClick: () => void }) {
  return (
    <Tooltip content={dropping ? 'drop file' : 'new thread'} open={dropping} hideOnPress>
      <Button
        id="board-new-thread"
        variant="primary"
        size="sm"
        aria-label="new thread"
        disabled={disabled}
        onClick={onClick}
        className={cn('shrink-0 px-0 py-0', className, dropping && 'border-2 border-textPrimary bg-primaryBlueHover')}
      >
        <RiAddLine aria-hidden size={20} />
      </Button>
    </Tooltip>
  )
}
