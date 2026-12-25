import { RiAddLine, RiSubtractLine } from '@remixicon/react';
import type { KeyboardEvent } from 'react';

import { canLess, canMore, clampStep, stepTo } from '@/shared-components/about/step';
import { useGroupDisabled } from '@/shared-components/group-disabled';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

const STEP =
  'slim:relative slim:after:absolute slim:after:inset-x-0 slim:after:-inset-y-[5px] flex w-7 shrink-0 items-center justify-center rounded-control text-textSecondary outline-none transition-colors hover:text-textPrimary focus-visible:text-primaryBlue active:scale-[0.97] disabled:hover:text-textSecondary max-md:w-10';

export function Stepper({
  id,
  word,
  value,
  max,
  onChange,
  min = 1,
  step = 1,
  disabled = false,
  show,
  keys,
  className
}: {
  id: string;
  word: string;
  value: number;
  max: number;
  onChange: (n: number) => void;
  min?: number;
  step?: number;
  disabled?: boolean;
  show?: (n: number) => string;
  keys?: [string, string];
  className?: string;
}) {
  const grouped = useGroupDisabled();
  const set = (n: number) => onChange(clampStep(n, max, min));
  const onKeyDown = (e: KeyboardEvent<HTMLSpanElement>) => {
    if (disabled) return;
    const next = stepTo(e.key, value, max, min, step);
    if (next === null) return;
    e.preventDefault();
    if (next !== value) onChange(next);
  };
  const shown = show?.(value);
  const stepButton = cn(STEP, !grouped && 'disabled:opacity-40', disabled && 'cursor-not-allowed active:scale-100');
  return (
    <div className={cn('flex h-7 shrink-0 items-stretch rounded-control border border-primaryStroke bg-backgroundSecondary max-md:h-10 slim:h-9', className)}>
      <Tooltip content={keys ? `less ${word} ${keys[0]}` : `less ${word}`}>
        <button
          id={`${id}-less`}
          type="button"
          aria-label={`less ${word}`}
          disabled={disabled || !canLess(value, min)}
          onClick={() => set(value - step)}
          className={stepButton}
        >
          <RiSubtractLine size={14} aria-hidden />
        </button>
      </Tooltip>
      <span
        id={id}
        role="spinbutton"
        tabIndex={disabled ? -1 : 0}
        aria-label={word}
        aria-valuenow={value}
        aria-valuetext={shown}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-disabled={disabled || undefined}
        onKeyDown={onKeyDown}
        className={cn(
          'flex min-w-6 flex-1 items-center justify-center text-sm tabular-nums text-textPrimary outline-none focus-visible:text-primaryBlue',
          disabled && 'cursor-not-allowed'
        )}
      >
        {shown ?? value}
      </span>
      <Tooltip content={keys ? `more ${word} ${keys[1]}` : `more ${word}`}>
        <button
          id={`${id}-more`}
          type="button"
          aria-label={`more ${word}`}
          disabled={disabled || !canMore(value, max)}
          onClick={() => set(value + step)}
          className={stepButton}
        >
          <RiAddLine size={14} aria-hidden />
        </button>
      </Tooltip>
    </div>
  );
}
