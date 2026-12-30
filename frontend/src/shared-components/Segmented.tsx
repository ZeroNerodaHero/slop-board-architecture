import { type KeyboardEvent, type ReactNode, useRef } from 'react';

import { useGroupDisabled } from '@/shared-components/group-disabled';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
  id?: string;
  tip?: string;
  aria?: string;
  letter?: string;
}

const KEYS: Record<string, (i: number, n: number) => number> = {
  ArrowLeft: (i, n) => (i - 1 + n) % n,
  ArrowUp: (i, n) => (i - 1 + n) % n,
  ArrowRight: (i, n) => (i + 1) % n,
  ArrowDown: (i, n) => (i + 1) % n,
  Home: () => 0,
  End: (_, n) => n - 1
};

export function Segmented<T extends string>({
  id,
  label,
  options,
  value,
  onChange,
  className,
  disabled = false,
  labeled = false,
  open,
  onPress,
  reach = false
}: {
  id: string;
  label: string;
  options: readonly SegmentedOption<T>[];
  value: T | null;
  onChange: (value: T) => void;
  className?: string;
  disabled?: boolean;
  labeled?: boolean;
  open?: T | null;
  onPress?: (value: T) => void;
  reach?: boolean;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const grouped = useGroupDisabled();
  const index = options.findIndex((o) => o.value === value);
  const none = index < 0;
  const icons = options.some((o) => o.icon);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const move = KEYS[e.key];
    if (!move || disabled) return;
    e.preventDefault();
    const next = move(none ? (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? -1 : 0) : index, options.length);
    const option = options[next];
    if (!option) return;
    onChange(option.value);
    refs.current[next]?.focus();
  };
  return (
    <div
      id={id}
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn(
        'relative inline-grid h-7 auto-cols-fr grid-flow-col rounded-control border border-primaryStroke bg-backgroundSecondary text-xs font-semibold',
        icons && 'max-md:h-10',
        'slim:h-9',
        disabled && !grouped && 'opacity-50',
        className
      )}
    >
      {!none && (
        <span
          aria-hidden
          className="absolute inset-y-0 left-0 rounded-control border border-secondaryStroke bg-backgroundTertiary transition-transform duration-150 ease-out motion-reduce:transition-none"
          style={{ width: `${100 / options.length}%`, transform: `translateX(${index * 100}%)` }}
        />
      )}
      {options.map((o, i) => {
        const on = i === index;
        const iconOnly = Boolean(o.icon) && !labeled;
        const tip = o.tip ?? (iconOnly ? o.label : undefined);
        const button = (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            id={o.id ?? `${id}-${o.value}`}
            type="button"
            role="radio"
            aria-checked={on}
            aria-expanded={open === undefined ? undefined : open === o.value}
            aria-label={o.aria ?? (iconOnly || o.letter ? o.label : undefined)}
            disabled={disabled}
            tabIndex={on || (none && i === 0) ? 0 : -1}
            onClick={() => (onPress ? onPress(o.value) : onChange(o.value))}
            className={cn(
              'slim:px-2 slim:after:absolute slim:after:inset-x-0 slim:after:-inset-y-1.5',
              'relative rounded-control border border-transparent px-2.5 outline-none transition-colors duration-100 focus-visible:border-primaryBlue',
              iconOnly && 'flex w-7 items-center justify-center px-0 max-md:w-10',
              labeled && o.icon && 'flex min-w-0 items-center justify-center gap-1.5 px-2',
              on ? 'text-textPrimary' : cn('text-textSecondary', !disabled && 'hover:text-textPrimary'),
              disabled && 'cursor-not-allowed',
              reach && "max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-2.5 max-md:after:content-['']"
            )}
          >
            {labeled && o.icon ? (
              <>
                {o.icon}
                <span className="truncate">{o.label}</span>
              </>
            ) : o.letter ? (
              <>
                <span className="[[data-letters]_&]:hidden">{o.label}</span>
                <span className="hidden [[data-letters]_&]:inline">{o.letter}</span>
              </>
            ) : (
              (o.icon ?? o.label)
            )}
          </button>
        );
        return tip ? (
          <Tooltip key={o.value} content={tip}>
            {button}
          </Tooltip>
        ) : (
          button
        );
      })}
    </div>
  );
}
