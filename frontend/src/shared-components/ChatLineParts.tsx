import { type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from 'react';

export const ACTIONS_HIDDEN =
  'pointer-events-none opacity-0 transition-opacity duration-150 focus-within:pointer-events-auto focus-within:opacity-100 group-hover/line:pointer-events-auto group-hover/line:opacity-100 [@media(hover:hover)]:[:has([data-mention]:hover)_&]:!pointer-events-none [@media(hover:hover)]:[:has([data-mention]:hover)_&]:!opacity-0';
export const ACTIONS_SHOWN = 'pointer-events-auto opacity-100';
const LONG_PRESS_MS = 450;
const PRESS_SLOP_PX = 10;
const GHOST_CLICK_MS = 600;

let closeOpenBar: (() => void) | null = null;

export function useLongPress<T extends HTMLElement = HTMLParagraphElement>() {
  const [open, setOpen] = useState(false);
  const line = useRef<T | null>(null);
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const opened = useRef(0);
  const holding = useRef(false);
  const cancel = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      const at = e.target;
      if (at instanceof Element && (line.current?.contains(at) || at.closest('[data-line-menu]'))) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [open]);
  useEffect(() => cancel, []);
  return {
    open,
    close: () => setOpen(false),
    ref: line,
    handlers: {
      onPointerDown: (e: ReactPointerEvent<T>) => {
        if (e.pointerType !== 'touch') return;
        cancel();
        holding.current = false;
        const { clientX: x, clientY: y } = e;
        press.current = {
          x,
          y,
          timer: setTimeout(() => {
            press.current = null;
            opened.current = Date.now();
            holding.current = true;
            closeOpenBar?.();
            closeOpenBar = () => setOpen(false);
            setOpen(true);
          }, LONG_PRESS_MS)
        };
      },
      onPointerMove: (e: ReactPointerEvent<T>) => {
        const p = press.current;
        if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > PRESS_SLOP_PX) cancel();
      },
      onPointerUp: () => {
        if (holding.current) opened.current = Date.now();
        holding.current = false;
        cancel();
      },
      onClickCapture: (e: ReactMouseEvent<T>) => {
        if (Date.now() - opened.current > GHOST_CLICK_MS) return;
        opened.current = 0;
        e.preventDefault();
        e.stopPropagation();
      },
      onPointerCancel: cancel,
      onContextMenu: (e: ReactMouseEvent<T>) => {
        if (open || press.current) e.preventDefault();
      }
    }
  };
}
