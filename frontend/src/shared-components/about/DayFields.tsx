import { type AboutBlock, DAY_INPUT_MAX, dayInput, dayNotes, WEEKDAYS, withDay } from '@/infra/about-blocks';
import { PrefixField } from '@/shared-components/PrefixField';
import { cn } from '@/utils/cn';

import { useWeekdays } from './BlockView';

export function DayFields({ b, name, onPatch }: { b: AboutBlock; name: string; onPatch: (part: Partial<AboutBlock>) => void }) {
  const on = useWeekdays(name);
  const notes = dayNotes(b);
  return (
    <div id="about-set-days" role="group" aria-label="day descriptions" className="flex min-h-24 flex-col gap-1.5 overflow-y-auto overscroll-contain">
      {WEEKDAYS.map((word, i) => (
        <div key={word} className={cn('shrink-0 transition-opacity', !on[i] && 'opacity-40')}>
          <PrefixField
            id={`about-day-desc-${word}`}
            prefix={word}
            aria-label={`${word} description`}
            value={dayInput(notes[i] ?? '')}
            maxLength={DAY_INPUT_MAX}
            placeholder="description"
            autoComplete="off"
            onChange={(e) => onPatch({ days: withDay(b, i, e.target.value) })}
            className="text-sm"
          />
        </div>
      ))}
    </div>
  );
}
