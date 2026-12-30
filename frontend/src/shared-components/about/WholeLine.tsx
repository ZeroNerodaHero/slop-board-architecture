import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { TIP_CARD } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

const INSET = 5;
const APART = 8;
const STEP = 24;
const isCut = (el: Element) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight + 4;

export function WholeLine({ id, text, up = false, before, className, children }: { id: string; text: string; up?: boolean; before?: HTMLElement | null; className?: string; children: ReactNode }) {
  const line = useRef<HTMLSpanElement>(null);
  const card = useRef<HTMLSpanElement>(null);
  const touched = useRef(false);
  const [opened, setOpened] = useState('');
  if (opened !== '' && opened !== text) setOpened('');
  const open = text !== '' && opened === text;

  useEffect(() => {
    if (!open) return;
    const close = () => setOpened('');
    const away = (e: PointerEvent) => {
      if (!(e.target instanceof Node && line.current?.contains(e.target))) close();
    };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  useLayoutEffect(() => {
    const el = card.current;
    const cut = line.current?.querySelector<HTMLElement>('[role=status]');
    if (!open || !el || !cut) return;
    const from = cut.getBoundingClientRect();
    const right = Math.min(from.right + INSET, before ? before.getBoundingClientRect().left - APART : Infinity);
    let left = from.left - INSET;
    el.style.width = `${right - left}px`;
    while (!up && left - STEP >= APART && from.top - INSET + el.offsetHeight > window.innerHeight - APART) {
      left -= STEP;
      el.style.width = `${right - left}px`;
    }
    const at = el.getBoundingClientRect();
    const top = up ? from.bottom + INSET - at.height : from.top - INSET;
    el.style.translate = `${left - at.left}px ${top - at.top}px`;
    if (!before) return;
    cut.style.opacity = '0';
    return () => {
      cut.style.opacity = '';
    };
  }, [open, up, before]);

  return (
    <span
      ref={line}
      onPointerDown={(e) => {
        touched.current = e.pointerType === 'touch';
      }}
      onClick={(e) => {
        if (open) setOpened('');
        else if (touched.current && [...e.currentTarget.querySelectorAll('*')].some(isCut)) setOpened(text);
      }}
      className={className}
    >
      {children}
      {open && (
        <span
          ref={card}
          id={id}
          aria-hidden
          className={cn('absolute z-10 whitespace-normal [overflow-wrap:anywhere]', TIP_CARD, 'p-[4px] font-code text-[11px] font-normal leading-[18px] text-decrease')}
        >
          {text}
        </span>
      )}
    </span>
  );
}
