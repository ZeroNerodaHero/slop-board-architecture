import type { RemixiconComponentType } from '@remixicon/react';
import { useRef } from 'react';

import { EASE_MOVE } from '@/infra/motion';
import { SLIM_TAP } from '@/shared-components/input';
import { useFlip } from '@/shared-components/useFlip';
import { cn } from '@/utils/cn';

interface LabeledSwitchProps {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  on: { text: string; Icon: RemixiconComponentType };
  off: { text: string; Icon: RemixiconComponentType };
  className?: string;
  disabled?: boolean;
}

export function LabeledSwitch({ id, checked, onChange, label, on, off, className, disabled }: LabeledSwitchProps) {
  const Icon = checked ? on.Icon : off.Icon;
  const knob = useRef<HTMLSpanElement>(null);
  useFlip(knob, checked, { ms: 150, easing: EASE_MOVE });
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-[34px] shrink-0 items-center rounded-control border text-[13px] font-semibold leading-none transition-[background-color,border-color,transform] duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue active:scale-[0.97] disabled:opacity-40 disabled:active:scale-100 motion-reduce:transition-none motion-reduce:active:scale-100 max-md:h-10 slim:h-9',
        SLIM_TAP,
        checked ? 'border-textPrimary bg-textPrimary pl-3 pr-[37px] max-md:pr-[43px] slim:pr-[calc(1.75rem+11px)]' : 'border-secondaryStroke bg-background pl-[37px] pr-3 max-md:pl-[43px] slim:pl-[calc(1.75rem+11px)]',
        className
      )}
    >
      <span
        ref={knob}
        aria-hidden
        className={cn(
          'absolute top-[3px] flex h-[26px] w-[26px] items-center justify-center rounded-control max-md:h-8 max-md:w-8 slim:h-7 slim:w-7',
          checked ? 'left-[calc(100%-29px)] bg-background text-textPrimary max-md:left-[calc(100%-35px)] slim:left-[calc(100%-1.75rem-3px)]' : 'left-[3px] bg-increase text-white'
        )}
      >
        <Icon size={16} />
      </span>
      <span aria-hidden className="grid leading-none">
        <span className="invisible col-start-1 row-start-1">{on.text}</span>
        <span className="invisible col-start-1 row-start-1">{off.text}</span>
        <span className={cn('col-start-1 row-start-1', checked ? 'justify-self-end text-background' : 'justify-self-start text-textPrimary')}>
          {checked ? on.text : off.text}
        </span>
      </span>
    </button>
  );
}
