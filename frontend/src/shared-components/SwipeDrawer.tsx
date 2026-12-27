import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { FOCUSABLE, shouldRestore, tabWrap } from '@/infra/focus-trap';
import { EASE_OUT_CLASS } from '@/infra/motion';
import { shouldIgnore } from '@/infra/save-shortcut';
import { useSheetBack, useSheetPlace } from '@/shared-components/MobileSheet';
import { useStackedWindow } from '@/shared-components/useStackedWindow';
import { cn } from '@/utils/cn';

export type DrawerSide = 'left' | 'right';

const LOCK_PX = 10;
const SNAP = 0.4;
const FLICK = 0.5;
const DIM = 0.6;
const STRIP = 'max(32px, 12vw)';
const SLIDE_MS = 200;
const SLIDE = `duration-200 ${EASE_OUT_CLASS} motion-reduce:transition-none`;

interface SwipeDrawerProps {
  side: DrawerSide;
  open: boolean;
  covered?: boolean;
  stacked?: boolean;
  strip?: boolean;
  backPlace?: (nth: number) => number;
  onOpenChange: (open: boolean) => void;
  label: string;
  id?: string;
  className?: string;
  children: (shown: boolean) => ReactNode;
}

export function SwipeDrawer({ side, open, covered = false, stacked = false, strip = false, backPlace, onOpenChange, label, id, className, children }: SwipeDrawerProps) {
  const root = useRef<HTMLDivElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [sliding, setSliding] = useState(false);
  const change = useRef(onOpenChange);
  useLayoutEffect(() => {
    change.current = onOpenChange;
  });

  const place = useSheetPlace(open, backPlace);
  useSheetBack(() => change.current(false), open, true, place);
  useStackedWindow(root, 'account', stacked);

  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setSliding(true);
  }
  useEffect(() => {
    if (open) return;
    const done = window.setTimeout(() => setSliding(false), SLIDE_MS);
    return () => window.clearTimeout(done);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const before = document.activeElement;
    panel.current?.focus({ preventScroll: true });
    const box = panel.current;
    const under = strip ? document.getElementById('page') : null;
    if (under) under.inert = true;
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('dialog:modal, [data-sheet-open]')) return;
      if (e.key === 'Escape' && !shouldIgnore(e)) change.current(false);
      if (e.key !== 'Tab' || e.defaultPrevented || !box) return;
      const at = document.activeElement;
      if (at instanceof HTMLElement && at !== document.body && !box.contains(at)) return;
      const all = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
      const to = tabWrap(all, at instanceof HTMLElement ? at : null, box.contains(at), e.shiftKey);
      if (!to && all.length > 0) return;
      e.preventDefault();
      (to ?? box).focus({ preventScroll: true });
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (under) under.inert = false;
      const at = document.activeElement;
      if (before instanceof HTMLElement && before.isConnected && shouldRestore(at, document.body, !!box?.contains(at))) before.focus({ preventScroll: true });
    };
  }, [open, strip]);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let start: { x: number; y: number; width: number } | null = null;
    let across = false;
    let at = 1;
    let lastX = 0;
    let lastT = 0;
    let speed = 0;
    const opening = (dx: number) => (side === 'left' ? dx : -dx);

    function begin(e: TouchEvent) {
      start = null;
      const touch = e.touches[0];
      if (e.touches.length !== 1 || !touch) return;
      start = { x: touch.clientX, y: touch.clientY, width: panel.current?.offsetWidth || window.innerWidth * 0.9 };
      across = false;
      at = 1;
      lastX = touch.clientX;
      lastT = e.timeStamp;
      speed = 0;
    }

    function move(e: TouchEvent) {
      const touch = e.touches[0];
      if (!start || !touch) return;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (!across) {
        if (Math.abs(dx) < LOCK_PX && Math.abs(dy) < LOCK_PX) return;
        if (Math.abs(dy) >= Math.abs(dx)) {
          start = null;
          return;
        }
        across = true;
      }
      e.preventDefault();
      at = Math.min(1, Math.max(0, 1 + opening(dx) / start.width));
      const dt = e.timeStamp - lastT;
      if (dt > 0) speed = opening(touch.clientX - lastX) / dt;
      lastX = touch.clientX;
      lastT = e.timeStamp;
      setDrag(at);
    }

    function end() {
      if (!start) return;
      start = null;
      if (!across) return;
      const shut = Math.abs(speed) > FLICK ? speed < 0 : at < 1 - SNAP;
      setDrag(null);
      if (shut) change.current(false);
    }

    function cancel() {
      start = null;
      setDrag(null);
    }

    el.addEventListener('touchstart', begin, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', cancel);
    return () => {
      el.removeEventListener('touchstart', begin);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', cancel);
    };
  }, [side]);

  const shown = open || sliding;
  const fraction = drag ?? (open ? 1 : 0);
  const offset = (side === 'left' ? fraction - 1 : 1 - fraction) * 100;

  return createPortal(
    <div
      ref={root}
      data-drawer={side}
      data-drawer-open={open || undefined}
      data-covers={strip && open ? '' : undefined}
      className={cn('fixed inset-0 z-50 overflow-hidden max-md:bottom-auto max-md:top-[var(--vvt,0px)] max-md:h-[var(--vvh,100dvh)]', !shown && 'invisible', !open && 'pointer-events-none')}
    >
      <div
        aria-hidden
        onClick={() => onOpenChange(false)}
        className={cn('absolute inset-0 touch-none', drag === null && cn('transition-colors', SLIDE))}
        style={{ backgroundColor: `rgb(0 0 0 / ${fraction * (strip ? 0 : DIM)})` }}
      />
      <div
        ref={panel}
        id={id}
        role="dialog"
        aria-modal={open && !covered}
        aria-label={label}
        tabIndex={-1}
        inert={!shown || covered}
        className={cn(
          'absolute inset-y-0 flex flex-col bg-background pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] text-base text-textPrimary outline-none',
          strip ? 'w-[calc(100%-max(32px,12vw))]' : 'w-[90%]',
          side === 'left'
            ? 'left-0 border-r border-primaryStroke pl-[env(safe-area-inset-left)]'
            : 'right-0 border-l border-primaryStroke pr-[env(safe-area-inset-right)]',
          drag === null && cn('transition-transform', SLIDE),
          className
        )}
        style={{ transform: strip ? `translateX(calc(${offset}% + ${offset / 100} * ${STRIP}))` : `translateX(${offset}%)` }}
      >
        {strip && <div aria-hidden data-drawer-strip="" className={cn('pointer-events-none absolute inset-y-0 w-[calc(max(32px,12vw)+1px)] border-primaryStroke bg-[#0a0b0e]', side === 'left' ? 'left-full border-l' : 'right-full border-r')} />}
        {children(shown)}
      </div>
    </div>,
    document.body
  );
}
