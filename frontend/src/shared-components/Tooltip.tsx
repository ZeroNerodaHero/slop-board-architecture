import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { shouldIgnore } from '@/infra/save-shortcut';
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
const TIP_DELAY_MS = 400;
const TIP_SKIP_MS = 300;
const CARD_LINGER_MS = 250;
const warm = { until: 0 };
const typed = { last: false };
const lone: { hide: (() => void) | null } = { hide: null };

if (typeof document !== 'undefined') {
  document.addEventListener(
    'keydown',
    (e) => {
      if (!e.metaKey && !e.ctrlKey && !e.altKey) typed.last = true;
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
  alone?: boolean;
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

function hostOf(wrapper: HTMLElement): HTMLElement {
  return wrapper.closest<HTMLElement>('dialog:modal, [popover]:popover-open') ?? document.body;
}

export function Tooltip({ content, at: asked, id, className, hideOnPress = false, open = false, beside = false, sides, alone = false, children }: TooltipProps) {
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

  const hold = () => {
    if (wait.current) clearTimeout(wait.current);
    wait.current = null;
  };

  const later = (show: () => void) => {
    hold();
    if (performance.now() < warm.until) {
      setPassing(true);
      show();
      return;
    }
    wait.current = setTimeout(() => {
      wait.current = null;
      setPassing(false);
      show();
    }, TIP_DELAY_MS);
  };

  const linger = () => {
    hold();
    warm.until = performance.now() + TIP_SKIP_MS;
    wait.current = setTimeout(() => {
      wait.current = null;
      setHover(false);
    }, CARD_LINGER_MS);
  };

  useEffect(
    () => () => {
      if (wait.current) clearTimeout(wait.current);
    },
    []
  );

  useLayoutEffect(() => {
    if (open && wrapper.current) setHost(hostOf(wrapper.current));
  }, [open]);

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
      setHover(false);
      setFocus(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !shouldIgnore(e)) hide();
    };
    lone.hide?.();
    lone.hide = hide;
    document.addEventListener('keydown', onKey, true);
    return () => {
      if (lone.hide === hide) lone.hide = null;
      document.removeEventListener('keydown', onKey, true);
    };
  }, [shown, alone]);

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
    const el = tip.current;
    if (!drawn || !el) return;
    const place = () => {
      const box = wrapper.current && around(wrapper.current);
      if (!box) return;
      const h = el.offsetHeight;
      const vw = document.documentElement.clientWidth;
      const vh = document.documentElement.clientHeight;
      if (beside && asked === undefined) {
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
      const midX = sides ? box.left : (box.left + box.right - w) / 2;
      const midY = sides ? box.top : (box.top + box.bottom - h) / 2;
      const spot = (side: TooltipAt): [number, number] =>
        side === 'top'
          ? [midX, box.top - GAP - h]
          : side === 'bottom'
            ? [midX, box.bottom + GAP]
            : side === 'left'
              ? [box.left - GAP - w, midY]
              : [box.right + GAP, midY];
      const room = (side: TooltipAt) => {
        const [x, y] = spot(side);
        return side === 'top' || side === 'bottom' ? y >= EDGE && y + h <= vh - EDGE : x >= EDGE && x + w <= vw - EDGE;
      };
      const tried = sides ?? [at, OPPOSITE[at]];
      const [x, y] = spot(tried.find(room) ?? tried[0] ?? at);
      const clip = sides ? wrapper.current?.closest('[data-tip-clip]')?.getBoundingClientRect() : null;
      el.style.visibility = clip && (box.bottom <= clip.top + 1 || box.top >= clip.bottom - 1) ? 'hidden' : '';
      const top = Math.max(EDGE, Math.min(y, vh - h - EDGE));
      const left = clip && top < clip.top && y >= clip.top && x < clip.right ? clip.right + GAP : x;
      el.style.left = `${Math.max(EDGE, Math.min(left, vw - w - EDGE))}px`;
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
    };
  }, [drawn, at, asked, host, beside, sides]);

  return (
    <>
      <span
        ref={wrapper}
        className="contents"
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
          if (beside && shown) {
            linger();
            return;
          }
          if (shown) warm.until = performance.now() + TIP_SKIP_MS;
          setHover(false);
        }}
        onFocus={(e) => {
          setHost(hostOf(e.currentTarget));
          setAnchor(e.currentTarget);
          if (typed.last && e.target instanceof Element && e.target.matches(':focus-visible')) later(() => setFocus(true));
          else setFocus(false);
        }}
        onBlur={() => {
          hold();
          setFocus(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            hold();
            setHover(false);
            setFocus(false);
          }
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
            role="tooltip"
            onPointerEnter={beside ? hold : undefined}
            onPointerLeave={beside ? linger : undefined}
            className={cn(TIP, beside && 'pointer-events-auto', sides && passing && 'motion-safe:transition-none', className)}
          >
            {body}
          </span>,
          host
        )}
    </>
  );
}
