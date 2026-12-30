import { type ReactNode, useEffect, useRef, useState } from 'react';

import { Tooltip, type TooltipAt } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

const STAY_MS = 3000;
const SLIP_PX = 10;
const TOUCH_QUERY = '(hover: none) and (pointer: coarse)';
const WORKS = 'button:not(:disabled, [aria-disabled="true"]), a[href]';
const FITS = 'w-max max-w-[calc(100vw-0.5rem)] whitespace-normal';

interface TapReasonProps {
  why: string | null;
  id?: string;
  tip?: string;
  at?: TooltipAt;
  tapAt?: TooltipAt | TooltipAt[] | 'inside';
  named?: boolean;
  className?: string;
  tapClassName?: string;
  children: ReactNode;
}

export function TapReason({ why, id, tip, at, tapAt, named = false, className, tapClassName, children }: TapReasonProps) {
  const control = useRef<HTMLSpanElement | null>(null);
  const down = useRef<{ finger: number; x: number; y: number } | null>(null);
  const [tap, setTap] = useState(0);
  const open = tap > 0 && why !== null;

  useEffect(() => {
    if (!tap) return;
    const hide = () => setTap(0);
    if (why === null) {
      hide();
      return;
    }
    const inside = (target: EventTarget | null) => target instanceof Node && !!control.current?.contains(target);
    const onPress = (e: PointerEvent) => {
      if (!inside(e.target)) hide();
    };
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && e.target.contains(control.current)) hide();
    };
    const timer = setTimeout(hide, STAY_MS);
    const seen = new IntersectionObserver((entries) => {
      if (entries.at(-1)?.isIntersecting === false) hide();
    });
    const shown = control.current?.firstElementChild?.firstElementChild;
    if (shown) seen.observe(shown);
    window.addEventListener('pointerdown', onPress, true);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      clearTimeout(timer);
      seen.disconnect();
      window.removeEventListener('pointerdown', onPress, true);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [tap, why]);

  return (
    <span
      ref={control}
      className="contents"
      onPointerDown={(e) => {
        down.current = e.pointerType === 'touch' && e.isPrimary ? { finger: e.pointerId, x: e.clientX, y: e.clientY } : null;
      }}
      onPointerCancel={() => {
        down.current = null;
      }}
      onPointerUp={(e) => {
        const from = down.current;
        down.current = null;
        if (why === null || from?.finger !== e.pointerId || Math.hypot(e.clientX - from.x, e.clientY - from.y) > SLIP_PX) return;
        const works = e.target instanceof Element ? e.target.closest(WORKS) : null;
        if (works && e.currentTarget.contains(works)) return;
        if (window.matchMedia(TOUCH_QUERY).matches) setTap((n) => n + 1);
      }}
    >
      <Tooltip
        content={open ? why : (tip ?? why)}
        at={open && typeof tapAt === 'string' && tapAt !== 'inside' ? tapAt : at}
        sides={open && Array.isArray(tapAt) ? tapAt : undefined}
        inside={open && tapAt === 'inside'}
        open={open}
        quiet={named && open}
        className={cn(className, open && FITS, open && tapClassName)}
      >
        {children}
      </Tooltip>
      {id && why !== null && (
        <span id={id} hidden>
          {why}
        </span>
      )}
    </span>
  );
}
