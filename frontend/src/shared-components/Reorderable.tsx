import { RiDraggable } from '@remixicon/react';
import { type DragEvent, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type Ref, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';

import { type Landing, type Lift, landRows, liftRow, rowsOf, slideReordered, stillMotion } from '@/infra/lift-row';
import { nearestTo } from '@/infra/media-row';
import { shouldIgnore } from '@/infra/save-shortcut';
import { Tooltip } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

export function movedTo<K>(order: readonly K[], key: K, to: number): K[] {
  const from = order.indexOf(key);
  if (from < 0) return [...order];
  const at = Math.max(0, Math.min(order.length - 1, to));
  if (at === from) return [...order];
  const next = order.filter((item) => item !== key);
  next.splice(at, 0, key);
  return next;
}

function settle<K>(draft: readonly K[], keys: readonly K[]): K[] {
  return [...draft.filter((key) => keys.includes(key)), ...keys.filter((key) => !draft.includes(key))];
}

interface Box {
  start: number;
  end: number;
  x: number;
  y: number;
}

export const HOLD_SLOP_PX = 8;
export const DRAG_SLOP_PX = 4;
export const GRIP_HOLD_MS = 300;
export const TILE_HELD = 'z-[1] cursor-grabbing outline outline-1 outline-textPrimary';
const GLIDE_MS = 160;
const EDGE_PX = 36;
const EDGE_STEP = 5;

const sameOrder = <K,>(a: readonly K[], b: readonly K[]) => a.length === b.length && a.every((key, i) => key === b[i]);

type Say = (text: string) => void;

function Spoken({ ref }: { ref: Ref<Say> }) {
  const [message, setMessage] = useState('');
  useImperativeHandle(ref, () => setMessage, []);
  return (
    <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">
      {message}
    </span>
  );
}

const within = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

function swallowClick() {
  const off = new AbortController();
  const listen = { capture: true, signal: off.signal };
  window.addEventListener(
    'click',
    (e) => {
      if (e.detail === 0) return;
      e.preventDefault();
      e.stopPropagation();
      off.abort();
    },
    listen
  );
  window.addEventListener('pointerdown', () => off.abort(), listen);
}

interface Wait<K> {
  key: K;
  pointerId: number;
  x: number;
  y: number;
  timer: ReturnType<typeof setTimeout> | null;
  off: AbortController;
}

interface Grab<K> {
  key: K;
  start: K[];
  now: K[];
  pointerId: number | null;
  x: number;
  y: number;
  toX: number;
  toY: number;
  left: number;
  top: number;
  spot: Spot;
  boxes: Map<K, Box>;
}

interface Spot {
  x: number;
  y: number;
}

export interface ReorderOptions<K extends string> {
  keys: readonly K[];
  name: (key: K) => string;
  onMove: (key: K, to: number) => void;
  live?: boolean;
  keyedByIndex?: boolean;
  onPickUp?: (key: K) => void;
  hold?: number;
  axis?: 'x' | 'y' | 'wrap';
  glide?: boolean;
  lift?: boolean;
}

export function useReorder<K extends string>({ keys, name, onMove, live = false, keyedByIndex = false, onPickUp, hold = 0, axis = 'y', glide = false, lift = false }: ReorderOptions<K>) {
  const [draft, setDraft] = useState<K[] | null>(null);
  const [held, setHeld] = useState<K | null>(null);
  const [byPointer, setByPointer] = useState(false);
  const say = useRef<Say | null>(null);
  const listEl = useRef<HTMLElement | null>(null);
  const handles = useRef(new Map<K, HTMLButtonElement>());
  const grab = useRef<Grab<K> | null>(null);
  const wait = useRef<Wait<K> | null>(null);
  const refocus = useRef<{ key: K; at: number } | null>(null);
  const before = useRef<Map<K, Spot> | null>(null);
  const lifted = useRef<Lift | null>(null);
  const landing = useRef<Landing | null>(null);
  const drawn = useRef<readonly K[] | null>(null);
  const latest = useRef({ keys, name, onMove, live, keyedByIndex, onPickUp });
  useLayoutEffect(() => {
    latest.current = { keys, name, onMove, live, keyedByIndex, onPickUp };
  });

  const order = draft ? settle(draft, keys) : [...keys];

  useLayoutEffect(() => {
    const r = refocus.current;
    if (!r) return;
    refocus.current = null;
    const key = latest.current.keyedByIndex && !grab.current ? order[r.at] : r.key;
    if (key !== undefined) handles.current.get(key)?.focus();
  });

  const scrolled = (g: Grab<K>) => ({ x: g.toX - g.x + (listEl.current?.scrollLeft ?? 0) - g.left, y: g.toY - g.y + (listEl.current?.scrollTop ?? 0) - g.top });

  const carry = (g: Grab<K>) => {
    const rows = glide && listEl.current ? rowsOf(listEl.current) : [];
    const row = rows.find((one) => one.dataset.reorderItem === g.key);
    if (!row) return;
    const by = scrolled(g);
    const lefts = rows.map((one) => one.offsetLeft);
    const tops = rows.map((one) => one.offsetTop);
    const x = within(g.spot.x + by.x, Math.min(...lefts), Math.max(...rows.map((one) => one.offsetLeft + one.offsetWidth)) - row.offsetWidth);
    const y = axis === 'wrap' ? within(g.spot.y + by.y, Math.min(...tops), Math.max(...tops)) : row.offsetTop;
    row.style.translate = `${x - row.offsetLeft}px ${y - row.offsetTop}px`;
  };

  const noteSpots = () => {
    if (!glide || !listEl.current) return;
    before.current = new Map(
      rowsOf(listEl.current).map((row) => {
        const [x = 0, y = 0] = row.style.translate.split(' ').map((part) => parseFloat(part) || 0);
        return [row.dataset.reorderItem as K, { x: row.offsetLeft + x, y: row.offsetTop + y }];
      })
    );
  };

  useLayoutEffect(() => {
    if (!glide || !listEl.current) return;
    const g = grab.current;
    const was = before.current;
    before.current = null;
    if (was && !stillMotion())
      for (const row of rowsOf(listEl.current)) {
        const key = row.dataset.reorderItem as K;
        const from = was.get(key);
        if (!from || (g && g.pointerId !== null && g.key === key)) continue;
        const x = from.x - row.offsetLeft;
        const y = from.y - row.offsetTop;
        if (x || y) row.animate([{ translate: `${x}px ${y}px` }, { translate: '0px 0px' }], { duration: GLIDE_MS, easing: 'ease-out' });
      }
    if (g && g.pointerId !== null) carry(g);
  });

  const place = (key: K, list: readonly K[]) => `${latest.current.name(key)}, position ${list.indexOf(key) + 1} of ${list.length}`;

  const step = (g: Grab<K>, next: K[]) => {
    if (next.every((key, i) => key === g.now[i])) return;
    g.now = next;
    noteSpots();
    setDraft(next);
    say.current?.(place(g.key, next));
    if (latest.current.live) latest.current.onMove(g.key, next.indexOf(g.key));
  };

  const finish = (keep: boolean) => {
    const g = grab.current;
    if (!g) return;
    grab.current = null;
    const back = !!lifted.current && !(keep && sameOrder(g.start, latest.current.keys));
    if (lifted.current) {
      landing.current = lifted.current.stop(back ? 'back' : 'keep');
      lifted.current = null;
      drawn.current = order;
    }
    noteSpots();
    if (glide && listEl.current) for (const row of rowsOf(listEl.current)) row.style.translate = '';
    setHeld(null);
    setByPointer(false);
    setDraft(null);
    const { keys: now, onMove: move } = latest.current;
    const end = back ? [...now] : settle(keep ? g.now : g.start, now);
    const to = end.indexOf(g.key);
    if (back && to < 0) return say.current?.('move cancelled');
    if (to >= 0 && now.indexOf(g.key) !== to) move(g.key, to);
    if (g.pointerId === null) refocus.current = { key: g.key, at: to };
    say.current?.(keep && !back ? `dropped ${place(g.key, end)}` : `move cancelled. ${place(g.key, end)}`);
  };
  const finishRef = useRef(finish);
  useLayoutEffect(() => {
    finishRef.current = finish;
  });

  useEffect(() => {
    if (!byPointer) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || shouldIgnore(e)) return;
      e.preventDefault();
      e.stopPropagation();
      finishRef.current(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [byPointer]);

  const stopWait = () => {
    if (wait.current?.timer) clearTimeout(wait.current.timer);
    wait.current?.off.abort();
    wait.current = null;
  };
  const stopWaitRef = useRef(stopWait);
  useLayoutEffect(() => {
    stopWaitRef.current = stopWait;
  });
  useEffect(() => () => stopWaitRef.current(), []);

  useLayoutEffect(() => {
    const el = listEl.current;
    if (!lift || !el) return;
    const g = grab.current;
    if (g && lifted.current && !sameOrder(g.start, keys)) return finishRef.current(false);
    const land = landing.current;
    const was = drawn.current;
    landing.current = null;
    if (was && !g) drawn.current = order;
    if (land) landRows(el, land);
    else if (was && !g && !sameOrder(was, order) && was.length === order.length && was.every((key) => order.includes(key))) slideReordered(el, was);
  });
  useLayoutEffect(
    () => () => {
      if (!lifted.current) return;
      lifted.current.stop('gone');
      lifted.current = null;
      grab.current = null;
    },
    []
  );

  const pickUp = (key: K, pointer: { id: number; x: number; y: number; spot: Spot; boxes: Map<K, Box> } | null) => {
    const { x, y, spot, boxes } = pointer ?? { x: 0, y: 0, spot: { x: 0, y: 0 }, boxes: new Map<K, Box>() };
    grab.current = { key, start: order, now: order, pointerId: pointer?.id ?? null, x, y, toX: x, toY: y, left: listEl.current?.scrollLeft ?? 0, top: listEl.current?.scrollTop ?? 0, spot, boxes };
    if (!pointer) drawn.current = null;
    setHeld(key);
    setByPointer(!!pointer);
    say.current?.(`picked up ${place(key, order)}`);
    latest.current.onPickUp?.(key);
  };

  const beginLift = (key: K, pointerId: number, y: number) => {
    const el = listEl.current;
    if (!el || grab.current) return;
    const onPlace = (to: number) => {
      const g = grab.current;
      if (!g) return;
      g.now = movedTo(g.start, key, to);
      say.current?.(place(key, g.now));
    };
    lifted.current = liftRow({ list: el, key, pointerId, y, onPlace, onEnd: (keep) => finishRef.current(keep) });
    if (lifted.current) pickUp(key, { id: pointerId, x: 0, y, spot: { x: 0, y: 0 }, boxes: new Map() });
  };

  const begin = (key: K, pointerId: number, x: number, y: number) => {
    if (lift) return beginLift(key, pointerId, y);
    const el = listEl.current;
    if (!el || grab.current) return;
    const boxes = new Map<K, Box>();
    const spot = { x: 0, y: 0 };
    for (const row of rowsOf(el)) {
      if (row.dataset.reorderItem === key) Object.assign(spot, { x: row.offsetLeft, y: row.offsetTop });
      const r = row.getBoundingClientRect();
      boxes.set(row.dataset.reorderItem as K, {
        ...(axis === 'y' ? { start: r.top, end: r.bottom } : { start: r.left, end: r.right }),
        x: (r.left + r.right) / 2,
        y: (r.top + r.bottom) / 2
      });
    }
    if (!boxes.has(key)) return;
    try {
      el.setPointerCapture(pointerId);
    } catch {
      return;
    }
    swallowClick();
    pickUp(key, { id: pointerId, x, y, spot, boxes });
  };

  const follow = (g: Grab<K>) => {
    const own = g.boxes.get(g.key);
    if (!own) return;
    const by = scrolled(g);
    if (axis === 'wrap') {
      const near = [...g.boxes.keys()][nearestTo([...g.boxes.values()], own.x + by.x, own.y + by.y)] ?? g.key;
      step(g, movedTo(g.start, g.key, g.start.indexOf(near)));
    } else {
      const mid = (own.start + own.end) / 2 + (axis === 'x' ? by.x : by.y);
      const from = g.start.indexOf(g.key);
      let to = from;
      g.start.forEach((key, i) => {
        const box = g.boxes.get(key);
        if (!box || i === from) return;
        if (i < from && mid < box.end) to -= 1;
        if (i > from && mid > box.start) to += 1;
      });
      step(g, movedTo(g.start, g.key, to));
    }
    carry(g);
  };

  const hands = useRef({ begin, follow });
  useLayoutEffect(() => {
    hands.current = { begin, follow };
  });

  useEffect(() => {
    if (!byPointer || axis !== 'x') return;
    let frame = 0;
    const nudge = () => {
      frame = requestAnimationFrame(nudge);
      const g = grab.current;
      const el = listEl.current;
      if (!g || !el) return;
      const { left, right } = el.getBoundingClientRect();
      const by = g.toX < Math.min(g.x, left + EDGE_PX) ? -EDGE_STEP : g.toX > Math.max(g.x, right - EDGE_PX) ? EDGE_STEP : 0;
      if (!by) return;
      const was = el.scrollLeft;
      el.scrollLeft = was + by;
      if (el.scrollLeft !== was) hands.current.follow(g);
    };
    frame = requestAnimationFrame(nudge);
    return () => cancelAnimationFrame(frame);
  }, [byPointer, axis]);

  const startWait = (key: K, e: PointerEvent<HTMLElement>, ms: number | null) => {
    stopWait();
    const { pointerId, clientX: x, clientY: y } = e;
    const off = new AbortController();
    const listen = { capture: true, signal: off.signal };
    const lift = () => {
      stopWait();
      hands.current.begin(key, pointerId, x, y);
    };
    wait.current = { key, pointerId, x, y, timer: ms === null ? null : setTimeout(lift, ms), off };
    window.addEventListener(
      'pointermove',
      (to) => {
        const far = Math.hypot(to.clientX - x, to.clientY - y);
        if (to.pointerId !== pointerId || far <= (ms === null ? DRAG_SLOP_PX : HOLD_SLOP_PX)) return;
        if (ms === null) lift();
        else stopWait();
      },
      listen
    );
    const end = (to: globalThis.PointerEvent) => {
      if (to.pointerId === pointerId) stopWait();
    };
    window.addEventListener('pointerup', end, listen);
    window.addEventListener('pointercancel', end, listen);
  };

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>, key: K) => {
    if (e.button !== 0 || grab.current || !listEl.current) return;
    if (hold > 0 && e.pointerType === 'touch') {
      startWait(key, e, hold);
      return;
    }
    if (lift && !e.isPrimary) return;
    e.preventDefault();
    begin(key, e.pointerId, e.clientX, e.clientY);
  };

  const onGripDown = (e: PointerEvent<HTMLElement>, key: K) => {
    if (e.button !== 0 || e.ctrlKey || grab.current || wait.current?.pointerId === e.pointerId || !listEl.current) return;
    startWait(key, e, e.pointerType === 'mouse' ? null : hold || GRIP_HOLD_MS);
  };

  const onPointerMove = (e: PointerEvent<HTMLElement>) => {
    const g = grab.current;
    if (!g || lifted.current || e.pointerId !== g.pointerId) return;
    g.toX = e.clientX;
    g.toY = e.clientY;
    follow(g);
  };

  const onPointerEnd = (e: PointerEvent<HTMLElement>) => {
    const g = grab.current;
    if (!g || lifted.current || e.pointerId !== g.pointerId) return;
    finish(true);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, key: K) => {
    const g = grab.current;
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (!g) pickUp(key, null);
      else if (g.pointerId === null && g.key === key) finish(true);
      return;
    }
    if (!g || g.pointerId !== null || g.key !== key) return;
    const [back, ahead] = axis !== 'y' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    if (e.key === back || e.key === ahead) {
      e.preventDefault();
      const to = g.now.indexOf(key) + (e.key === back ? -1 : 1);
      if (to < 0 || to >= g.now.length) return;
      refocus.current = { key, at: to };
      step(g, movedTo(g.now, key, to));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      finish(false);
    }
  };

  const onBlur = (e: FocusEvent<HTMLButtonElement>, key: K) => {
    const g = grab.current;
    if (refocus.current || !g || g.pointerId !== null || g.key !== key || e.relatedTarget === e.currentTarget) return;
    finish(true);
  };

  const [onTouch] = useState(() => (e: TouchEvent) => {
    if (grab.current && grab.current.pointerId !== null && e.cancelable) e.preventDefault();
  });
  const setList = useCallback(
    (el: HTMLElement | null) => {
      listEl.current?.removeEventListener('touchmove', onTouch);
      listEl.current = el;
      el?.addEventListener('touchmove', onTouch, { passive: false });
    },
    [onTouch]
  );

  return {
    order,
    held,
    list: {
      ref: setList,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
      onLostPointerCapture: (e: PointerEvent<HTMLElement>) => {
        if (e.target === e.currentTarget) onPointerEnd(e);
      }
    },
    item: (key: K) => ({ 'data-reorder-item': key }),
    grip: (key: K) =>
      keys.length > 1
        ? {
            onPointerDown: (e: PointerEvent<HTMLElement>) => onGripDown(e, key),
            onDragStart: (e: DragEvent<HTMLElement>) => e.preventDefault(),
            onContextMenu: (e: MouseEvent<HTMLElement>) => {
              if (grab.current) e.preventDefault();
            }
          }
        : {},
    handle: (key: K) => ({
      label: name(key),
      held: held === key,
      hold: hold > 0,
      axis: axis === 'y' ? ('y' as const) : ('x' as const),
      handleRef: (el: HTMLButtonElement | null) => {
        if (el) handles.current.set(key, el);
        else handles.current.delete(key);
      },
      onPointerDown: (e: PointerEvent<HTMLButtonElement>) => onPointerDown(e, key),
      onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => onKeyDown(e, key),
      onBlur: (e: FocusEvent<HTMLButtonElement>) => onBlur(e, key)
    }),
    status: <Spoken ref={say} />
  };
}

export interface DragHandleProps {
  id?: string;
  label: string;
  held: boolean;
  hold?: boolean;
  axis?: 'x' | 'y';
  handleRef: (el: HTMLButtonElement | null) => void;
  onPointerDown: (e: PointerEvent<HTMLButtonElement>) => void;
  onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => void;
  onBlur: (e: FocusEvent<HTMLButtonElement>) => void;
  className?: string;
}

const noMenu = (e: MouseEvent<HTMLButtonElement>) => e.preventDefault();

export function DragHandle({ id, label, held, hold = false, axis = 'y', handleRef, onPointerDown, onKeyDown, onBlur, className }: DragHandleProps) {
  return (
    <Tooltip content={held ? null : 'drag to move'}>
      <button
        id={id}
        ref={handleRef}
        type="button"
        aria-label={`move ${label}`}
        aria-roledescription="drag handle"
        aria-pressed={held || undefined}
        aria-keyshortcuts={axis === 'x' ? 'Space ArrowLeft ArrowRight Escape' : 'Space ArrowUp ArrowDown Escape'}
        onPointerDown={onPointerDown}
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        onContextMenu={hold ? noMenu : undefined}
        className={cn(
          'flex shrink-0 select-none items-center justify-center rounded-control border border-transparent p-0.5 text-textTertiary transition-colors duration-150 hover:text-textPrimary focus-visible:border-primaryBlue focus-visible:outline-none',
          'slim:relative slim:after:absolute slim:after:-inset-x-1.5 slim:after:-inset-y-[11px]',
          hold ? 'touch-manipulation [-webkit-touch-callout:none]' : 'touch-none',
          held ? 'cursor-grabbing border-primaryBlue text-primaryBlue' : 'cursor-grab active:cursor-grabbing',
          className
        )}
      >
        <RiDraggable aria-hidden size={16} />
      </button>
    </Tooltip>
  );
}
