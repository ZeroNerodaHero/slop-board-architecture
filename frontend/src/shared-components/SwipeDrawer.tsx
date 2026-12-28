import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

import { afterSlide } from '@/infra/after-slide';
import { drawDrawer, drawerOpens } from '@/infra/drawers';
import { FOCUSABLE, shouldRestore, tabWrap } from '@/infra/focus-trap';
import { EASE_OUT_CLASS } from '@/infra/motion';
import { shouldIgnore } from '@/infra/save-shortcut';
import { type StackId, subscribeStack } from '@/infra/window-stack';
import { useSheetBack } from '@/shared-components/MobileSheet';
import { closesFirst } from '@/shared-components/useLooseEscape';
import { useStackLayer } from '@/shared-components/useStackedWindow';
import { cn } from '@/utils/cn';

export type DrawerSide = 'left' | 'right';

const LOCK_PX = 10;
const SNAP = 0.4;
const FLICK = 0.5;
const DIM = 0.6;
const SLIDE = `duration-200 ${EASE_OUT_CLASS} motion-reduce:transition-none`;

interface SwipeDrawerProps {
  side: DrawerSide;
  open: boolean;
  stack: StackId;
  covered?: boolean;
  strip?: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  id?: string;
  className?: string;
  children: (shown: boolean) => ReactNode;
}

export function SwipeDrawer({ side, open, stack, covered: sheetUp = false, strip = false, onOpenChange, label, id, className, children }: SwipeDrawerProps) {
  const root = useRef<HTMLDivElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [sliding, setSliding] = useState(false);
  const change = useRef(onOpenChange);
  const isOpen = useRef(open);
  useLayoutEffect(() => {
    change.current = onOpenChange;
    isOpen.current = open;
  });

  const isCovered = useCallback(() => closesFirst(stack), [stack]);
  const covered = useSyncExternalStore(subscribeStack, isCovered, () => false) && sheetUp;
  useSheetBack(() => change.current(false), open, stack);
  useStackLayer(root, stack, open);

  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setSliding(true);
    else setDrag(null);
  }
  useEffect(() => {
    if (open || !sliding || !panel.current) return;
    return afterSlide(panel.current, () => setSliding(false));
  }, [open, sliding]);

  useEffect(() => {
    if (!open) return;
    if (root.current) drawerOpens(root.current);
    const before = document.activeElement;
    if (!closesFirst(stack)) panel.current?.focus({ preventScroll: true });
    const box = panel.current;
    const under = strip ? document.getElementById('page') : null;
    if (under) under.inert = true;
    let held = false;
    const look = () => {
      held = closesFirst(stack) || !!document.querySelector('dialog:modal');
    };
    const onKey = (e: KeyboardEvent) => {
      if (held) return;
      if (e.key === 'Escape' && !e.defaultPrevented && !shouldIgnore(e)) change.current(false);
      if (e.key !== 'Tab' || e.defaultPrevented || !box) return;
      const at = document.activeElement;
      if (at instanceof HTMLElement && at !== document.body && !box.contains(at)) return;
      const all = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
      const to = tabWrap(all, at instanceof HTMLElement ? at : null, box.contains(at), e.shiftKey);
      if (!to && all.length > 0) return;
      e.preventDefault();
      (to ?? box).focus({ preventScroll: true });
    };
    window.addEventListener('keydown', look, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', look, true);
      window.removeEventListener('keydown', onKey);
      if (under) under.inert = false;
      const at = document.activeElement;
      if (before instanceof HTMLElement && before.isConnected && shouldRestore(at, document.body, !!box?.contains(at))) before.focus({ preventScroll: true });
    };
  }, [open, strip, stack]);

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
      if (!isOpen.current || e.touches.length !== 1 || !touch) return;
      start = { x: touch.clientX, y: touch.clientY, width: panel.current?.offsetWidth || window.innerWidth * 0.9 };
      across = false;
      at = 1;
      lastX = touch.clientX;
      lastT = e.timeStamp;
      speed = 0;
    }

    function move(e: TouchEvent) {
      const touch = e.touches[0];
      if (!isOpen.current) start = null;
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
      if (!isOpen.current) start = null;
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
  useLayoutEffect(() => {
    if (shown && root.current) return drawDrawer(root.current);
  }, [shown]);

  const fraction = drag ?? (open ? 1 : 0);
  const offset = (side === 'left' ? fraction - 1 : 1 - fraction) * 100;

  return createPortal(
    <div
      ref={root}
      data-drawer={side}
      data-drawer-open={open || undefined}
      data-covers={strip && shown ? '' : undefined}
      className={cn('fixed inset-0 z-50 overflow-hidden max-md:bottom-auto max-md:top-[var(--vvt,0px)] max-md:h-[var(--vvh,100dvh)]', !shown && 'pointer-events-none invisible')}
    >
      <div
        aria-hidden
        onClick={() => onOpenChange(false)}
        data-drawer-shade={strip ? '' : undefined}
        className={cn('absolute inset-0 touch-none', strip && 'bg-black/35', drag === null && cn(strip ? 'transition-opacity' : 'transition-colors', SLIDE))}
        style={strip ? { opacity: fraction } : { backgroundColor: `rgb(0 0 0 / ${fraction * DIM})` }}
      />
      <div
        ref={panel}
        id={id}
        role="dialog"
        aria-modal={open && !covered}
        aria-label={label}
        tabIndex={-1}
        inert={!open || covered}
        className={cn(
          'absolute inset-y-0 flex flex-col bg-background pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] text-base text-textPrimary outline-none',
          strip ? 'w-[calc(100%-max(32px,12vw))]' : 'w-[90%]',
          side === 'left'
            ? 'left-0 border-r border-primaryStroke pl-[env(safe-area-inset-left)]'
            : 'right-0 border-l border-primaryStroke pr-[env(safe-area-inset-right)]',
          drag === null && cn('transition-transform', SLIDE),
          className
        )}
        style={{ transform: `translateX(${offset}%)` }}
      >
        {children(shown)}
      </div>
    </div>,
    document.body
  );
}
