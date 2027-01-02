import { type KeyboardEvent, type PointerEvent, type ToggleEvent, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { hueColor } from './board-kit';
import { cn } from './cn';

const HUES = 'linear-gradient(90deg, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000)';
const KNOB = 'pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-control border-2 border-white outline outline-1 outline-black/60';
const PRESETS = [0, 25, 45, 142, 189, 217, 271, 330];
const GAP = 4;
const EDGE = 4;
const SAME_PRESS = 50;

const wrap = (h: number) => ((Math.round(h) % 360) + 360) % 360;

function spot(e: PointerEvent<HTMLDivElement>): number {
  const r = e.currentTarget.getBoundingClientRect();
  return Math.min(359, Math.max(0, Math.round(((e.clientX - r.left) / r.width) * 360)));
}

export function HuePick({ id, value, text, bad, className, onChange }: { id: string; value: number; text: string; bad: boolean; className?: string; onChange: (raw: string) => void }) {
  const pop = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const popId = useId();
  const shutAt = useRef(-Infinity);
  const [host, setHost] = useState<Element | null>(null);
  const put = (h: number) => onChange(String(wrap(h)));

  useLayoutEffect(() => setHost(button.current?.closest('dialog') ?? document.body), []);

  const place = (e: ToggleEvent<HTMLDivElement>) => {
    const el = pop.current;
    const anchor = button.current;
    if (e.newState !== 'open' || !el || !anchor) return;
    const a = anchor.getBoundingClientRect();
    const t = el.getBoundingClientRect();
    const left = Math.min(Math.max(EDGE, a.right - t.width), window.innerWidth - t.width - EDGE);
    const below = a.bottom + GAP;
    const top = below + t.height <= window.innerHeight - EDGE ? below : Math.max(EDGE, a.top - t.height - GAP);
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  };

  const keys = (e: KeyboardEvent) => {
    const by = e.shiftKey ? 10 : 1;
    const d: Record<string, number> = {
      ArrowLeft: -by,
      ArrowDown: -by,
      ArrowRight: by,
      ArrowUp: by
    };
    if (!(e.key in d)) return;
    e.preventDefault();
    put(Math.min(359, Math.max(0, value + d[e.key])));
  };

  return (
    <>
      <button
        ref={button}
        id={id}
        type="button"
        popoverTarget={popId}
        onClick={(e) => {
          if (performance.now() - shutAt.current < SAME_PRESS) e.preventDefault();
        }}
        aria-label={`color, hue ${value}`}
        className={cn('flex items-center gap-2 focus-visible:outline focus-visible:outline-1 focus-visible:outline-primaryBlue', className)}
      >
        <span className={cn('font-code text-xs', bad ? 'text-decrease' : 'text-textTertiary')}>{text}</span>
        <span aria-hidden className="h-[18px] w-[18px] shrink-0 border border-textPrimary/15" style={{ backgroundColor: hueColor(value) }} />
      </button>
      {host && createPortal(
        <div
          ref={pop}
          id={popId}
          popover="auto"
          role="group"
          aria-label="board color"
          onBeforeToggle={(e) => {
            if (e.newState === 'closed') shutAt.current = performance.now();
          }}
          onToggle={place}
          className="tip fixed w-60 flex-col gap-1.5 rounded-card border border-primaryStroke bg-background p-2 [&:popover-open]:flex"
        >
          <div
            id={`${id}-bar`}
            role="slider"
            tabIndex={0}
            aria-label="hue"
            aria-valuemin={0}
            aria-valuemax={359}
            aria-valuenow={value}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              e.currentTarget.focus();
              put(spot(e));
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) put(spot(e));
            }}
            onKeyDown={keys}
            style={{ backgroundImage: HUES }}
            className="relative h-3 w-full cursor-pointer touch-none rounded-control focus:outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-primaryBlue"
          >
            <span
              className={KNOB}
              style={{
                left: `${(value / 360) * 100}%`,
                top: '50%',
                backgroundColor: `hsl(${value} 100% 50%)`
              }}
            />
          </div>
          <div id={`${id}-presets`} role="group" aria-label="presets" className="grid grid-cols-8 gap-1.5">
            {PRESETS.map((h) => (
              <button
                key={h}
                type="button"
                aria-label={`hue ${h}`}
                aria-pressed={value === h}
                data-preset={h}
                onClick={() => put(h)}
                style={{ backgroundColor: hueColor(h) }}
                className={cn(
                  'box-border aspect-square w-full rounded-control transition-transform duration-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-primaryBlue active:scale-[0.97] motion-reduce:active:scale-100',
                  value === h ? 'border-2 border-textPrimary' : 'border border-primaryStroke'
                )}
              />
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <span aria-hidden className="size-6 shrink-0 rounded-control border border-primaryStroke" style={{ backgroundColor: hueColor(value) }} />
            <input
              id={`${id}-number`}
              aria-label="hue"
              aria-invalid={bad || undefined}
              inputMode="numeric"
              maxLength={3}
              value={text}
              onChange={(e) => onChange(e.target.value)}
              className={cn(
                'h-7 min-w-0 flex-1 rounded-control border border-primaryStroke bg-backgroundSecondary px-2 font-code text-xs text-textPrimary',
                bad && 'border-decrease focus:border-decrease'
              )}
            />
            <span className="font-code text-xs text-textTertiary">hue</span>
          </div>
        </div>,
        host
      )}
    </>
  );
}
