import { type ButtonHTMLAttributes, type ReactNode } from 'react';

import { cn } from '@/utils/cn';

export const CHIP =
  'flex h-8 items-center rounded-control border border-white/10 bg-black/70 text-sm font-semibold text-white backdrop-blur-sm transition-colors duration-150';
export const CHIP_BUTTON = cn(CHIP, 'hover:border-primaryBlue hover:bg-black/90 hover:text-primaryBlue');
const TIP =
  'pointer-events-none absolute whitespace-nowrap rounded-card border border-white/10 bg-black/90 px-2 py-1 text-xs font-semibold text-white opacity-0 transition-opacity duration-150 group-hover/control:opacity-100 group-hover/control:delay-300 group-focus-visible/control:opacity-100 group-focus-visible/control:delay-0';
const TIP_AT = {
  'above-left': 'bottom-full left-0 mb-2',
  'above-right': 'bottom-full right-0 mb-2',
  'below-left': 'left-0 top-full mt-2',
  'below-right': 'right-0 top-full mt-2'
} as const;

type TipAt = keyof typeof TIP_AT;

export function ControlTip({ at, children }: { at: TipAt; children: ReactNode }) {
  return (
    <span role="tooltip" className={cn(TIP, TIP_AT[at])}>
      {children}
    </span>
  );
}

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  label: string;
  tipAt?: keyof typeof TIP_AT;
  active?: boolean;
  tone?: 'glass' | 'page';
}

export function IconButton({ label, tipAt = 'above-right', active = false, tone = 'glass', className, children, ...props }: IconButtonProps) {
  if (tone === 'page') {
    return (
      <button
        type="button"
        aria-label={label}
        aria-pressed={active || undefined}
        className={cn(
          'flex h-8 w-8 shrink-0 items-center justify-center rounded-control border border-primaryStroke bg-backgroundSecondary text-textPrimary transition-colors duration-150 hover:border-primaryBlue hover:text-primaryBlue focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue disabled:cursor-default disabled:opacity-50 max-md:min-h-11 max-md:min-w-11 [&_svg]:h-[18px] [&_svg]:w-[18px]',
          active && 'border-primaryBlue text-primaryBlue',
          className
        )}
        {...props}
      >
        {children}
      </button>
    );
  }
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active || undefined}
      className={cn(
        CHIP_BUTTON,
        'group/control relative w-8 justify-center disabled:cursor-default disabled:opacity-50 disabled:hover:border-white/10 disabled:hover:bg-black/70 disabled:hover:text-white',
        active && 'border-primaryBlue text-primaryBlue',
        className
      )}
      {...props}
    >
      {children}
      <span role="tooltip" className={cn(TIP, TIP_AT[tipAt])}>
        {label}
      </span>
    </button>
  );
}
