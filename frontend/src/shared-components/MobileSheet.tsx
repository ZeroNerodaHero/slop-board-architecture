import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';

import { sheetMoved } from '@/infra/double-press';
import { MOBILE_QUERY, useIsMobile } from '@/infra/mobile';
import { EASE_OUT } from '@/infra/motion';
import { type Low, nextSheet, sheetComes, type SheetPlace } from '@/infra/sheet-back';
import { cn } from '@/utils/cn';

export const SHEET_SNAP = 0.3;
export const SHEET_FLICK = 0.5;
export const SHEET_MS = 200;

const GRIP = 'touch-none select-none [-webkit-touch-callout:none]';

export const MODAL_BODY =
  'flex flex-col items-center justify-center gap-4 text-center [&>:is(input,textarea,ul,ol,form,fieldset,label,table)]:self-stretch [&>:is(ul,ol,form,fieldset,label,table)]:text-left';

export const SHEET_DIALOG = cn(
  'max-md:mx-0 max-md:rounded-t-panel max-md:mb-[max(0px,calc(var(--kbh,0px)-var(--vvt,0px)))] max-md:mt-auto max-md:w-full max-md:max-w-none max-md:max-h-[min(90dvh,calc(var(--vvh,100dvh)-24px))] max-md:overflow-y-auto max-md:overscroll-contain',
  'max-md:border-x-0 max-md:border-b-0 max-md:pt-0 max-md:pb-[calc(1.25rem+env(safe-area-inset-bottom))] max-md:[html[data-keyboard]_&]:pb-5'
);

export const SHEET_PINNED = 'max-md:px-4 max-md:pb-[max(16px,env(safe-area-inset-bottom))]';

export const SHEET_ACTIONS = 'flex shrink-0 flex-col gap-2';

export const PAGE_DIALOG = 'max-md:m-0 max-md:mt-[var(--vvt,0px)] max-md:h-[var(--vvh,100dvh)] max-md:max-h-none max-md:w-full max-md:max-w-none max-md:border-0';

export const SHEET_CLOSE = 'max-md:h-11 max-md:w-11';

export const SHEET_TALL = cn(
  'max-md:h-[min(60dvh,calc(var(--vvh,100dvh)-env(safe-area-inset-top)))] max-md:max-h-[min(92dvh,calc(var(--vvh,100dvh)-env(safe-area-inset-top)))]',
  'max-md:data-[sheet-size=tall]:h-[min(92dvh,calc(var(--vvh,100dvh)-env(safe-area-inset-top)))]'
);

interface Held {
  id: number;
  y: number;
  lastY: number;
  lastT: number;
  speed: number;
  sheet: HTMLElement;
  from: number;
  low: number;
  high: number;
  wasTall: boolean;
}

function sizeAt(sheet: HTMLElement, tall: boolean): number {
  if (tall) sheet.dataset.sheetSize = 'tall';
  else delete sheet.dataset.sheetSize;
  return sheet.getBoundingClientRect().height;
}

interface SheetGrabProps {
  onDismiss: () => void;
  onLetGo?: () => void;
  tall?: boolean;
  busy?: boolean;
  className?: string;
}

export function SheetGrab({ onDismiss, onLetGo, tall = false, busy = false, className }: SheetGrabProps) {
  const held = useRef<Held | null>(null);
  const timer = useRef(0);
  const settle = useRef(0);
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      window.clearTimeout(settle.current);
    },
    []
  );

  function down(e: ReactPointerEvent<HTMLDivElement>) {
    const sheet = e.currentTarget.closest<HTMLElement>('[data-sheet]');
    if (busy || e.button !== 0 || held.current || !sheet) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    window.clearTimeout(settle.current);
    sheet.style.animation = 'none';
    sheet.style.transition = 'none';
    if (tall) sheet.style.height = '';
    const from = sheet.getBoundingClientRect().height;
    const wasTall = sheet.dataset.sheetSize === 'tall';
    let low = from;
    let high = from;
    if (tall) {
      low = sizeAt(sheet, false);
      high = Math.max(low, sizeAt(sheet, true));
      sizeAt(sheet, wasTall);
      sheet.style.height = `${from}px`;
    }
    held.current = { id: e.pointerId, y: e.clientY, lastY: e.clientY, lastT: e.timeStamp, speed: 0, sheet, from, low, high, wasTall };
  }
  function move(e: ReactPointerEvent<HTMLDivElement>) {
    const h = held.current;
    if (!h || e.pointerId !== h.id) return;
    const dt = e.timeStamp - h.lastT;
    if (dt > 0) h.speed = (e.clientY - h.lastY) / dt;
    h.lastY = e.clientY;
    h.lastT = e.timeStamp;
    const want = h.from - (e.clientY - h.y);
    if (tall) h.sheet.style.height = `${Math.min(h.high, Math.max(h.low, want))}px`;
    h.sheet.style.transform = `translateY(${Math.max(0, (tall ? h.low : h.from) - want)}px)`;
  }
  function up(e: ReactPointerEvent<HTMLDivElement>, cancelled = busy) {
    const h = held.current;
    if (!h || e.pointerId !== h.id) return;
    held.current = null;
    const want = h.from - (e.clientY - h.y);
    const pulled = Math.max(0, (tall ? h.low : h.from) - want);
    const flicked = h.speed > SHEET_FLICK && (!tall || (pulled > 0 && !h.wasTall));
    const gone = !cancelled && (flicked || pulled > (tall ? h.low : h.sheet.getBoundingClientRect().height) * SHEET_SNAP);
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    h.sheet.style.transition = still ? 'none' : `transform ${SHEET_MS}ms ${EASE_OUT}, height ${SHEET_MS}ms ${EASE_OUT}`;
    h.sheet.style.transform = gone ? 'translateY(100%)' : '';
    if (gone) {
      onLetGo?.();
      timer.current = window.setTimeout(onDismiss, still ? 0 : SHEET_MS);
      return;
    }
    if (!tall) return;
    const now = Math.min(h.high, Math.max(h.low, want));
    const toTall = cancelled ? h.wasTall : h.speed < -SHEET_FLICK ? true : h.speed > SHEET_FLICK ? false : now > (h.low + h.high) / 2;
    if (toTall) h.sheet.dataset.sheetSize = 'tall';
    else delete h.sheet.dataset.sheetSize;
    h.sheet.style.height = `${toTall ? h.high : h.low}px`;
    const sheet = h.sheet;
    settle.current = window.setTimeout(() => {
      sheet.style.height = '';
    }, still ? 0 : SHEET_MS);
  }

  return (
    <div
      aria-hidden
      data-sheet-grab=""
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={(e) => up(e)}
      onPointerCancel={(e) => up(e, true)}
      className={cn('flex shrink-0 cursor-grab justify-center pb-3 pt-2 md:hidden', GRIP, className)}
    >
      <span className="h-1 w-10 rounded-control bg-primaryStroke" />
    </div>
  );
}

export function useSheetPlace(open: boolean): RefObject<SheetPlace> {
  const mobile = useIsMobile();
  const place = useRef<SheetPlace>({ nth: 0, turned: false });
  useLayoutEffect(() => {
    if (open) place.current = { nth: nextSheet(), turned: false };
  }, [open]);
  useLayoutEffect(() => {
    if (open && !mobile) place.current.turned = true;
  }, [open, mobile]);
  return place;
}

export const UNDER_SHEETS: RefObject<SheetPlace> = { current: { nth: 0, turned: false } };

export function useSheetBack(dismiss: () => void | false, up = true, low: Low = false, held?: RefObject<SheetPlace>, throughTurns = false) {
  const mobile = useIsMobile();
  const [begun, setBegun] = useState(false);
  const stays = throughTurns && (mobile || begun);
  if (stays && !begun) setBegun(true);
  const latest = useRef(dismiss);
  useLayoutEffect(() => {
    latest.current = dismiss;
  });
  const own = useSheetPlace(up);
  const place = held ?? own;
  const make = useCallback(() => ({ dismiss: () => latest.current(), low, ...place.current }), [low, place]);
  const sheet = useRef<ReturnType<typeof sheetComes> | null>(null);
  const holds = useRef(false);
  useLayoutEffect(() => {
    if (!up || !mobile) return;
    sheetMoved();
    return sheetMoved;
  }, [up, mobile]);
  useLayoutEffect(() => {
    if (holds.current || !up || !mobile || !window.matchMedia(MOBILE_QUERY).matches) return;
    const mine = sheetComes(make);
    sheet.current = mine;
    return mine.drop;
  }, [up, mobile, make]);
  useEffect(() => {
    if (!up || !(stays || (mobile && window.matchMedia(MOBILE_QUERY).matches))) return;
    const letGo = (sheet.current ?? sheetComes(make)).hold();
    sheet.current = null;
    holds.current = true;
    return () => {
      holds.current = false;
      letGo(!window.matchMedia(MOBILE_QUERY).matches);
    };
  }, [up, mobile, stays, make]);
}

export function focusOnOpen(dialog: HTMLDialogElement, selector: string) {
  if (!window.matchMedia(MOBILE_QUERY).matches) {
    dialog.querySelector<HTMLElement>(selector)?.focus();
    return;
  }
  const at = document.activeElement;
  if (at instanceof HTMLElement && dialog.contains(at)) at.blur();
}
