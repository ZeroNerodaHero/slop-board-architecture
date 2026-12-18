import { type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react';

import { cn } from './cn';

export function buttonClass(className?: string): string {
  return cn(
    'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-control border border-primaryStroke bg-backgroundSecondary text-xs font-semibold text-textSecondary transition-[color,background-color,border-color,transform] duration-100 hover:border-secondaryStroke hover:bg-backgroundTertiary hover:text-textPrimary active:scale-[0.97] motion-reduce:active:scale-100',
    'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primaryBlue',
    className
  );
}

const GAP = 6;
const EDGE = 4;

export function Tooltip({ content, children }: { content: string | null; children: ReactNode }) {
  const id = useId();
  const wrap = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    const el = tip.current;
    const anchor = wrap.current?.firstElementChild;
    if (!el || !anchor) return;
    if (!open || !content) {
      if (el.matches(':popover-open')) el.hidePopover();
      return;
    }
    el.showPopover();
    const a = anchor.getBoundingClientRect();
    const t = el.getBoundingClientRect();
    const left = Math.min(Math.max(EDGE, a.left + a.width / 2 - t.width / 2), window.innerWidth - t.width - EDGE);
    const above = a.top - t.height - GAP;
    const top = above >= EDGE ? above : a.bottom + GAP;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }, [open, content]);

  const show = () => setOpen(true);
  const hide = () => setOpen(false);

  return (
    <span
      ref={wrap}
      className="contents"
      onPointerEnter={(e) => {
        if (e.pointerType !== 'touch') show();
      }}
      onPointerLeave={hide}
      onFocus={(e) => {
        if (e.target instanceof Element && e.target.matches(':focus-visible')) show();
      }}
      onBlur={hide}
      onPointerDown={hide}
      onKeyDown={(e) => {
        if (e.key === 'Escape') hide();
      }}
    >
      {children}
      <span
        ref={tip}
        id={id}
        popover="manual"
        role="tooltip"
        className="tip pointer-events-none fixed whitespace-nowrap rounded-card border border-primaryStroke bg-backgroundSecondary px-2 py-1 text-xs font-semibold text-textPrimary"
      >
        {content}
      </span>
    </span>
  );
}
