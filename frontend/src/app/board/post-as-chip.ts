import { COMPOSER_SLOT, FIELD_BUTTON, IN_PILL } from '@/shared-components/input'
import { cn } from '@/utils/cn'

const SIZES = {
  reply: {
    box: cn(COMPOSER_SLOT, IN_PILL, FIELD_BUTTON, 'py-0 max-md:after:inset-x-0 bubble:max-md:after:inset-x-0'),
    fit: 'w-auto max-w-28 max-md:max-w-[104px]',
    wide: 'w-28 max-md:w-[104px]'
  },
  thread: { box: 'h-[30px] py-0', fit: 'w-auto max-w-36', wide: 'w-36' }
}

export type ChipSize = keyof typeof SIZES

export type ChipState = 'anon' | 'account' | 'off'

const PILL_CHIP =
  'shrink-0 justify-start gap-1.5 border-transparent bg-backgroundTertiary pl-1.5 pr-2.5 text-xs font-normal hover:border-secondaryStroke hover:bg-backgroundTertiary disabled:cursor-default disabled:opacity-100 disabled:hover:border-transparent disabled:hover:bg-backgroundTertiary bubble:border-transparent bubble:bg-backgroundTertiary bubble:hover:border-secondaryStroke'

const STATES: Record<ChipState, string> = {
  anon: 'text-textSecondary hover:text-textPrimary',
  account: 'text-textPrimary hover:text-textPrimary',
  off: 'text-textTertiary hover:text-textTertiary'
}

export function chipClassName(size: ChipSize, state: ChipState, wide: boolean): string {
  return cn(SIZES[size].box, wide ? SIZES[size].wide : SIZES[size].fit, PILL_CHIP, STATES[state])
}
