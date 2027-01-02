import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';

import { watchAim } from '@/infra/aim';
import { keepUnderDrawers } from '@/infra/drawers';
import { KNOWS_POPOVER } from '@/infra/popover';
import { isMacLike, shouldIgnore } from '@/infra/save-shortcut';
import { CARD_SIDE_ATTR, placeCard } from '@/shared-components/group-card';
import { cn } from '@/utils/cn';

export type TooltipAt = 'top' | 'bottom' | 'left' | 'right';

export const TIP_GAP = 8;
export const TIP_EDGE = 4;
const GAP = TIP_GAP;
const EDGE = TIP_EDGE;
const OPPOSITE: Record<TooltipAt, TooltipAt> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
export const TIP_CARD = 'overflow-hidden rounded-card border border-primaryStroke bg-backgroundSecondary px-2 py-1 text-xs font-semibold text-textPrimary';
const TIP = `pointer-events-none fixed left-0 top-0 z-[70] whitespace-nowrap motion-safe:transition-opacity motion-safe:duration-150 motion-safe:[@starting-style]:opacity-0 ${TIP_CARD}`;
const HOSTS = KNOWS_POPOVER ? 'dialog:modal, [popover]:popover-open' : 'dialog:modal';
const TIP_DELAY_MS = 400;
const TIP_SKIP_MS = 300;
const CARD_LINGER_MS = 250;
const AIM_MS = 60;
const warm = { until: 0 };
const typed = { last: false };
const MAC = typeof navigator !== 'undefined' && isMacLike(navigator);
const plain = (e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey'>) => !e.metaKey && !e.ctrlKey && (!e.altKey || (MAC && e.key === 'Tab'));
const lone: { hide: (() => void) | null; aiming: (() => boolean) | null } = { hide: null, aiming: null };

if (typeof document !== 'undefined') {
  document.addEventListener(
    'keydown',
    (e) => {
      if (plain(e)) typed.last = true;
    },
    true
  );
  document.addEventListener(
    'pointerdown',
    () => {
      typed.last = false;
    },
    true
  );
}

interface TooltipProps {
  content: ReactNode | ((anchor: HTMLElement) => ReactNode);
  at?: TooltipAt;
  id?: string;
  className?: string;
  hideOnPress?: boolean;
  open?: boolean;
  beside?: boolean;
  sides?: TooltipAt[];
  inside?: boolean;
  alone?: boolean;
  quiet?: boolean;
  reach?: string;
  onHide?: () => void;
  children: ReactNode;
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function around(wrapper: HTMLElement): Box | null {
  let box: Box | null = null;
  for (const el of wrapper.children) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    box = box
      ? { left: Math.min(box.left, r.left), top: Math.min(box.top, r.top), right: Math.max(box.right, r.right), bottom: Math.max(box.bottom, r.bottom) }
      : { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  }
  return box;
}

function spotInside(wrapper: HTMLElement, tip: HTMLElement, row: Box): [number, number] {
  const rect = (what: string) => wrapper.querySelector(what)?.getBoundingClientRect() ?? row;
  const name = rect('[data-tip-name]');
  const signs = rect('[data-tip-over]');
  const right = row.right - EDGE;
  const from = name.right + GAP;
  const sized = (room: number, thin: boolean) => {
    tip.style.maxWidth = `${Math.max(0, room)}px`;
    tip.style.paddingBlock = thin ? '0' : '';
    const { width, height } = tip.getBoundingClientRect();
    return { width, height, fits: height <= row.bottom - row.top && tip.scrollWidth <= tip.clientWidth };
  };
  const inRow = (line: Box, height: number) => Math.max(row.top, Math.min((line.top + line.bottom - height) / 2, row.bottom - height));
  const whole = sized(right - row.left - EDGE, false);
  if (whole.fits && from + whole.width <= right) return [from, inRow(name, whole.height)];
  const beside = sized(right - from, true);
  if (beside.fits) return [from, inRow(row, beside.height)];
  const { width, height } = sized(right - row.left - EDGE, true);
  const under = signs.top >= name.bottom - 1 ? Math.max(name.bottom, inRow(signs, height)) : inRow(signs, height);
  return [right - width, Math.max(row.top, Math.min(under, row.bottom - height))];
}

const LINES = { maxWidth: '', width: 'max-content', whiteSpace: 'normal', overflowWrap: 'anywhere' };

function oneLine(tip: HTMLElement) {
  for (const key of Object.keys(LINES) as (keyof typeof LINES)[]) tip.style[key] = '';
  tip.style.paddingInline = '';
}

function keepOff(tip: HTMLElement, room: number) {
  const over = tip.getBoundingClientRect().width - room;
  if (over <= 0) return false;
  const padding = parseFloat(getComputedStyle(tip).paddingLeft);
  tip.style.maxWidth = `${Math.max(0, room)}px`;
  tip.style.paddingInline = `${Math.max(EDGE, padding - over / 2 - 0.1)}px`;
  return true;
}

function keepInWindow(tip: HTMLElement, vw: number) {
  oneLine(tip);
  const { whiteSpace, width, maxWidth } = getComputedStyle(tip);
  const most = vw - 2 * EDGE;
  if (whiteSpace === 'nowrap') {
    if (EDGE + parseFloat(width) > vw) Object.assign(tip.style, LINES, { maxWidth: `${most}px` });
    return false;
  }
  if (!(parseFloat(maxWidth) <= most)) tip.style.maxWidth = `${most}px`;
  return true;
}

function hostOf(wrapper: HTMLElement): HTMLElement {
  return wrapper.closest<HTMLElement>(HOSTS) ?? document.body;
}

const behindDialog = (el: HTMLElement | null) => {
  const dialog = document.querySelector('dialog:modal');
  return !!dialog && !dialog.contains(el);
};

export function Tooltip({ content, at: asked, id, className, hideOnPress = false, open = false, beside = false, sides, inside = false, alone = false, quiet = false, reach, onHide, children }: TooltipProps) {
  const at = asked ?? 'top';
  const wrapper = useRef<HTMLSpanElement | null>(null);
  const tip = useRef<HTMLSpanElement | null>(null);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [passing, setPassing] = useState(false);
  const press = useRef<'idle' | 'down' | 'after'>('idle');
  const [pressed, setPressed] = useState<'idle' | 'down' | 'after'>('idle');
  const shown = !!content && (open || ((hover || focus) && pressed === 'idle'));
  const body = !shown || !host ? null : typeof content === 'function' ? anchor && content(anchor) : content;
  const drawn = !!body;
  const wait = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backing = useRef(false);
  const hidden = useRef(onHide);
  const stays = beside || reach !== undefined;

  const hold = () => {
    if (wait.current) clearTimeout(wait.current);
    wait.current = null;
  };

  const after = (ms: number, run: () => void) => {
    wait.current = setTimeout(() => {
      if (lone.aiming?.()) {
        after(AIM_MS, run);
        return;
      }
      wait.current = null;
      run();
    }, ms);
  };

  const later = (show: () => void) => {
    hold();
    const quick = performance.now() < warm.until || lone.aiming !== null;
    const run = () => {
      setPassing(quick);
      show();
    };
    if (quick && lone.aiming === null) run();
    else after(quick ? AIM_MS : TIP_DELAY_MS, run);
  };

  const linger = () => {
    hold();
    warm.until = performance.now() + TIP_SKIP_MS;
    after(CARD_LINGER_MS, () => setHover(false));
  };

  const back = () => {
    const from = wrapper.current?.querySelector<HTMLElement>('a, button');
    if (!from) return;
    backing.current = true;
    from.focus({ preventScroll: true });
    backing.current = false;
  };

  const inTip = (at: EventTarget | null) => at instanceof Node && !!tip.current?.contains(at);

  const enter = (e: ReactKeyboardEvent<HTMLElement>) => {
    const from = e.currentTarget;
    flushSync(() => {
      setHost(hostOf(from));
      setAnchor(from);
      setFocus(true);
    });
    const to = tip.current?.querySelector<HTMLElement>('button');
    if (!to) return;
    e.preventDefault();
    hold();
    to.focus({ preventScroll: true });
  };

  useEffect(
    () => () => {
      if (wait.current) clearTimeout(wait.current);
    },
    []
  );

  useLayoutEffect(() => {
    if (!open || !wrapper.current) return;
    setHost(hostOf(wrapper.current));
    setAnchor(wrapper.current);
  }, [open]);

  useEffect(() => {
    hidden.current = onHide;
  }, [onHide]);

  useEffect(() => {
    if (!shown) return;
    return () => {
      warm.until = performance.now() + TIP_SKIP_MS;
    };
  }, [shown]);

  useLayoutEffect(() => {
    if (!shown || !alone) return;
    const hide = () => {
      hold();
      if (inTip(document.activeElement)) back();
      setHover(false);
      setFocus(false);
      hidden.current?.();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !shouldIgnore(e) && !(reach !== undefined && behindDialog(tip.current))) hide();
    };
    lone.hide?.();
    lone.hide = hide;
    const aim = reach === undefined ? null : watchAim(() => tip.current);
    lone.aiming = aim && aim.aiming;
    document.addEventListener('keydown', onKey, true);
    return () => {
      aim?.stop();
      if (lone.hide === hide) {
        lone.hide = null;
        lone.aiming = null;
      }
      document.removeEventListener('keydown', onKey, true);
    };
  }, [shown, alone, reach]);

  useEffect(() => {
    press.current = pressed;
    if (pressed === 'idle') return;
    const release = () => {
      press.current = 'after';
      setPressed('after');
    };
    const away = (e: PointerEvent) => {
      if (e.target instanceof Node && wrapper.current?.contains(e.target)) return;
      press.current = 'idle';
      setPressed('idle');
    };
    if (pressed === 'down') {
      window.addEventListener('pointerup', release, true);
      window.addEventListener('pointercancel', release, true);
    } else {
      window.addEventListener('pointermove', away, true);
    }
    return () => {
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('pointermove', away, true);
    };
  }, [pressed]);

  useLayoutEffect(() => {
    if (drawn && host === document.body && tip.current && wrapper.current) return keepUnderDrawers(tip.current, wrapper.current);
  }, [drawn, host]);

  useLayoutEffect(() => {
    const el = tip.current;
    if (!drawn || !el) return;
    const place = () => {
      const box = wrapper.current && around(wrapper.current);
      if (!box) return;
      if (inside && wrapper.current) {
        const [x, y] = spotInside(wrapper.current, el, box);
        el.style.left = `${x}px`;
        el.style.top = `${y}px`;
        return;
      }
      const vw = document.documentElement.clientWidth;
      const vh = document.documentElement.clientHeight;
      const card = beside && asked === undefined;
      const wraps = !card && keepInWindow(el, vw);
      let h = el.offsetHeight;
      if (card) {
        const side = wrapper.current?.closest<HTMLElement>(`[${CARD_SIDE_ATTR}]`) ?? null;
        const line = side && wrapper.current?.closest<HTMLElement>('p');
        const spot = placeCard({
          badge: box,
          row: line && side.contains(line) ? line.getBoundingClientRect() : box,
          panel: side?.getBoundingClientRect() ?? null,
          h,
          vw,
          vh
        });
        el.style.left = `${spot.left}px`;
        el.style.top = `${spot.top}px`;
        return;
      }
      const w = el.offsetWidth;
      const full = wraps ? Math.max(w, el.getBoundingClientRect().width) : w;
      const midX = sides ? box.left : (box.left + box.right - w) / 2;
      const midY = () => (sides ? box.top : (box.top + box.bottom - h) / 2);
      const spot = (side: TooltipAt): [number, number] =>
        side === 'top'
          ? [midX, box.top - GAP - h]
          : side === 'bottom'
            ? [midX, box.bottom + GAP]
            : side === 'left'
              ? [box.left - GAP - w, midY()]
              : [box.right + GAP, midY()];
      const room = (side: TooltipAt) => {
        const [x, y] = spot(side);
        return side === 'top' || side === 'bottom' ? y >= EDGE && y + h <= vh - EDGE : x >= EDGE && x + w <= vw - EDGE;
      };
      const tried = sides ?? [at, OPPOSITE[at]];
      const side = tried.find(room) ?? tried[0] ?? at;
      if (wraps && side === 'left' && keepOff(el, box.left - 2 * EDGE)) h = el.offsetHeight;
      const [x, y] = spot(side);
      const clip = sides ? wrapper.current?.closest('[data-tip-clip]')?.getBoundingClientRect() : null;
      el.style.visibility = clip && (box.bottom <= clip.top + 1 || box.top >= clip.bottom - 1) ? 'hidden' : '';
      const top = Math.max(EDGE, Math.min(y, vh - h - EDGE));
      const left = clip && top < clip.top && y >= clip.top && x < clip.right ? clip.right + GAP : x;
      el.style.left = `${Math.max(EDGE, Math.min(left, vw - full - EDGE))}px`;
      el.style.top = `${top}px`;
    };
    place();
    const grew = new ResizeObserver(place);
    grew.observe(el);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      grew.disconnect();
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      oneLine(el);
      el.style.paddingBlock = '';
    };
  }, [drawn, at, asked, host, beside, sides, inside]);

  return (
    <>
      <span
        ref={wrapper}
        data-shown={drawn ? (alone ? 'alone' : focus ? 'focus' : '') : undefined}
        className={cn('contents', reach !== undefined && 'group/tip')}
        onPointerEnter={(e) => {
          if (e.pointerType === 'touch' || press.current !== 'idle') return;
          setHost(hostOf(e.currentTarget));
          setAnchor(e.currentTarget);
          later(() => setHover(true));
        }}
        onPointerDown={
          hideOnPress
            ? () => {
                press.current = 'down';
                setPressed('down');
                hold();
                setHover(false);
                setFocus(false);
              }
            : undefined
        }
        onPointerLeave={() => {
          hold();
          if (stays && shown) {
            linger();
            return;
          }
          if (shown) warm.until = performance.now() + TIP_SKIP_MS;
          setHover(false);
        }}
        onFocus={(e) => {
          if (backing.current) return;
          setHost(hostOf(e.currentTarget));
          setAnchor(e.currentTarget);
          if (typed.last && e.target instanceof Element && e.target.matches(':focus-visible')) later(() => setFocus(true));
          else setFocus(false);
        }}
        onBlur={(e) => {
          hold();
          if (inTip(e.relatedTarget)) return;
          setFocus(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            hold();
            setHover(false);
            setFocus(false);
          }
          if (reach !== undefined && !e.shiftKey && plain(e) && (e.key === 'ArrowDown' || e.key === 'Tab')) enter(e);
        }}
      >
        {children}
      </span>
      {body &&
        host &&
        createPortal(
          <span
            ref={tip}
            id={id}
            role={reach === undefined ? 'tooltip' : 'group'}
            data-reach={reach === undefined ? undefined : ''}
            aria-label={reach}
            aria-hidden={quiet || undefined}
            onPointerEnter={stays ? hold : undefined}
            onPointerLeave={stays ? linger : undefined}
            onFocus={
              reach === undefined
                ? undefined
                : (e) => {
                    if (e.target.matches(':focus-visible')) setFocus(true);
                  }
            }
            onBlur={
              reach === undefined
                ? undefined
                : (e) => {
                    if (inTip(e.relatedTarget) || wrapper.current?.contains(e.relatedTarget) || !document.hasFocus() || behindDialog(tip.current)) return;
                    setFocus(false);
                  }
            }
            onKeyDown={
              reach === undefined
                ? undefined
                : (e) => {
                    if (e.key !== 'Tab' && e.key !== 'ArrowUp') return;
                    if (e.key === 'ArrowUp' || e.shiftKey) e.preventDefault();
                    back();
                  }
            }
            className={cn(TIP, stays && 'pointer-events-auto', sides && passing && 'motion-safe:transition-none', className)}
          >
            {body}
          </span>,
          host
        )}
    </>
  );
}
