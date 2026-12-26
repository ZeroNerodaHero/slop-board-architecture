import { type KeyboardEvent, type ReactNode, type RefObject, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

import { shouldIgnore } from '@/infra/save-shortcut';
import { focusIsLoose } from '@/shared-components/useLooseEscape';
import { cn } from '@/utils/cn';

import { popAt } from './pop-place';

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), [tabindex="0"]';

export function popFocusables(id: string): HTMLElement[] {
  return [...(document.getElementById(id)?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
}

function place(el: HTMLElement | null, anchorId: string, align: 'center' | 'end') {
  const a = document.getElementById(anchorId)?.getBoundingClientRect();
  if (!el || !a) return;
  const view = document.documentElement;
  const vv = window.visualViewport;
  const top = vv ? Math.max(0, vv.offsetTop) : 0;
  const bottom = vv ? Math.min(view.clientHeight, vv.offsetTop + vv.height) : view.clientHeight;
  const at = popAt(a, el.offsetWidth, el.offsetHeight, { left: 0, top, right: view.clientWidth, bottom }, align);
  el.style.left = `${at.left}px`;
  el.style.top = `${at.top}px`;
  el.dataset.side = at.above ? 'top' : 'bottom';
}

export function ColorPop({
  id,
  label,
  anchorId,
  keep,
  onClose,
  align = 'center',
  className,
  children
}: {
  id: string;
  label: string;
  anchorId: string;
  keep: RefObject<HTMLElement | null>;
  onClose: (back: boolean) => void;
  align?: 'center' | 'end';
  className?: string;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);

  useLayoutEffect(() => {
    close.current = onClose;
    place(panel.current, anchorId, align);
  });

  useLayoutEffect(() => {
    const follow = () => place(panel.current, anchorId, align);
    const grew = new ResizeObserver(follow);
    if (panel.current) grew.observe(panel.current);
    const at = document.getElementById(anchorId);
    if (at) grew.observe(at);
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    window.visualViewport?.addEventListener('resize', follow);
    window.visualViewport?.addEventListener('scroll', follow);
    const outside = (e: PointerEvent) => {
      if (!(e.target instanceof Node)) return;
      if (panel.current?.contains(e.target) || keep.current?.contains(e.target)) return;
      close.current(false);
    };
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || shouldIgnore(e) || !focusIsLoose()) return;
      e.preventDefault();
      e.stopPropagation();
      close.current(true);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      grew.disconnect();
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
      window.visualViewport?.removeEventListener('resize', follow);
      window.visualViewport?.removeEventListener('scroll', follow);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, [anchorId, keep, align]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && !shouldIgnore(e.nativeEvent)) {
      e.preventDefault();
      e.stopPropagation();
      onClose(true);
      return;
    }
    if (e.key !== 'Tab') return;
    e.stopPropagation();
    const all = popFocusables(id);
    const edge = e.shiftKey ? all[0] : all[all.length - 1];
    if (edge && document.activeElement !== edge) return;
    e.preventDefault();
    document.getElementById(anchorId)?.focus();
  };

  return createPortal(
    <div
      ref={panel}
      id={id}
      role="dialog"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn(
        'fixed left-0 top-0 z-[70] w-[min(16.5rem,calc(100vw-16px))] rounded-panel border border-primaryStroke bg-backgroundSecondary p-2 max-md:w-[calc(100vw-16px)] max-md:p-3',
        className
      )}
    >
      {children}
    </div>,
    document.body
  );
}
