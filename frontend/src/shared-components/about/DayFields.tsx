import { type AboutBlock, DAY_INPUT_MAX, dayInput, dayNotes, WEEKDAYS, withDay } from '@/infra/about-blocks';
import { INPUT } from '@/shared-components/input';
import { cn } from '@/utils/cn';

import { useWeekdays } from './BlockView';

const FIELD = cn(
  INPUT.replace('rounded-control', 'rounded-r-control'),
  'h-9 min-w-0 flex-1 border-l-0 px-2.5 font-code text-sm font-semibold transition-colors duration-200 placeholder:font-sans placeholder:font-normal placeholder:text-textTertiary placeholder:opacity-60 max-md:min-h-9'
);
const TAG = 'flex w-7 shrink-0 items-center justify-center rounded-l-control font-code text-xs font-bold tabular-nums transition-colors duration-200';
const TAG_TONE = 'bg-backgroundTertiary text-textTertiary';
const TAG_EDGE = 'cursor-text border border-r-0 border-primaryStroke group-focus-within:border-primaryBlue';

function DayField({ id, word, value, dim, onChange }: { id: string; word: string; value: string; dim: boolean; onChange: (v: string) => void }) {
  return (
    <div className={cn('group flex h-9 min-w-0 shrink-0 transition-opacity', dim && 'opacity-40')}>
      <label htmlFor={id} aria-hidden className={cn(TAG, TAG_TONE, TAG_EDGE)}>
        {word}
      </label>
      <input
        id={id}
        aria-label={`${word} description`}
        value={value}
        maxLength={DAY_INPUT_MAX}
        placeholder="description"
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
        className={FIELD}
      />
    </div>
  );
}

export function DayFields({ b, name, onPatch }: { b: AboutBlock; name: string; onPatch: (part: Partial<AboutBlock>) => void }) {
  const on = useWeekdays(name);
  const notes = dayNotes(b);
  return (
    <div id="about-set-days" role="group" aria-label="day descriptions" className="flex min-h-24 flex-col gap-1.5 overflow-y-auto overscroll-contain">
      {WEEKDAYS.map((word, i) => (
        <DayField
          key={word}
          id={`about-day-desc-${word}`}
          word={word}
          value={dayInput(notes[i] ?? '')}
          dim={!on[i]}
          onChange={(v) => onPatch({ days: withDay(b, i, v) })}
        />
      ))}
    </div>
  );
}
