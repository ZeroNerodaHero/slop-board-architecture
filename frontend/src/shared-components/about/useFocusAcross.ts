import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { AboutBarSlots } from './AboutBar';

const OVER = 'dialog[open], [data-modal-layer], [role=menu]';
export const TYPING = 'input, textarea, select, [contenteditable]:not([contenteditable=false])';

type Had = { el: Element; spot: string | null };

function drawn(el: Element | null): boolean {
  return el !== null && el !== document.body && el.getClientRects().length > 0;
}

function buttonOf(id: string): HTMLElement | null {
  const el = id ? document.getElementById(id) : null;
  return el instanceof HTMLButtonElement && !el.disabled && !el.closest(OVER) && drawn(el) ? el : null;
}

function spotOf(el: Element): string {
  const id = el.closest<HTMLElement>('[data-block]')?.dataset.block;
  if (id !== undefined) return `[data-block="${CSS.escape(id)}"] > [role=button]`;
  const cell = el.closest<HTMLElement>('[data-cell]')?.dataset.cell;
  return cell === undefined ? '' : `[data-cell="${cell}"]`;
}

function hadFocus(places: (HTMLElement | null)[]): Had | null {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  if (el.closest(OVER)) return el.matches(TYPING) ? { el, spot: null } : null;
  return { el, spot: places.some((place) => place?.contains(el)) ? spotOf(el) : null };
}

export function useFocusAcross(bar: AboutBarSlots | null, scaled: boolean, frame: HTMLElement | null, instead: (spot: string) => HTMLElement | null) {
  const opener = useRef('');
  const byHand = useRef(false);
  const placed = useRef<Element | null>(null);
  const stays = useRef(false);
  const done = useRef(0);
  const owed = useRef<string | null>(null);
  const typed = useRef(false);
  const start = bar?.start ?? null;
  const end = bar?.end ?? null;
  const compact = bar?.compact ?? false;
  const [from, setFrom] = useState({ start, end, compact, scaled, nth: 0, over: 0, had: null as Had | null });
  if (from.start !== start || from.compact !== compact || from.scaled !== scaled) {
    const nth = from.nth + 1;
    const over = from.start !== null && (from.start.querySelector(OVER) ?? document.querySelector(OVER)) !== null;
    setFrom({ start, end, compact, scaled, nth, over: over ? nth : from.over, had: hadFocus([frame, from.start, from.end]) });
  }
  const crossed = () => done.current < (stays.current ? from.nth : from.over);
  useLayoutEffect(() => {
    if (!from.had) return;
    const { el, spot } = from.had;
    const gone = !el.isConnected;
    typed.current = gone && el.matches(TYPING);
    owed.current = gone && !typed.current ? spot : null;
  }, [from]);
  useEffect(() => {
    const note = (e: Event) => {
      if (e.type !== 'keydown' && !(e.target instanceof Element && e.target.closest(OVER))) {
        owed.current = null;
        typed.current = false;
      }
      if (e.type === 'focusin' && e.target === placed.current) return;
      stays.current = false;
      const el = e.target instanceof Element ? e.target.closest('button, [role=button]') : null;
      if (el && !el.closest(OVER)) opener.current = el.id;
    };
    const hand = () => {
      byHand.current = true;
    };
    const key = (e: Event) => {
      byHand.current = false;
      note(e);
    };
    const on = { focusin: note, click: note, pointerdown: hand, keydown: key };
    for (const [what, run] of Object.entries(on)) document.addEventListener(what, run, true);
    return () => {
      for (const [what, run] of Object.entries(on)) document.removeEventListener(what, run, true);
    };
  }, []);
  useEffect(() => {
    if (!crossed() || !start?.isConnected || !bar?.end?.isConnected || document.querySelector(OVER)) return;
    done.current = from.nth;
    const at = document.activeElement;
    if (typed.current || (drawn(at) && at !== placed.current)) return;
    const to = buttonOf(opener.current) ?? (drawn(at) ? null : instead(owed.current ?? ''));
    if (to) {
      const how: FocusOptions & { focusVisible?: boolean } = { preventScroll: true, ...(byHand.current && { focusVisible: false }) };
      placed.current = to;
      to.focus(how);
    }
    stays.current = true;
  });
  const land = (el: HTMLElement | null) => {
    if (stays.current) placed.current = el;
    el?.focus({ preventScroll: true });
  };
  const give = useRef(() => {});
  useLayoutEffect(() => {
    give.current = () => {
      const taken = document.activeElement !== document.body || document.querySelector(OVER) !== null;
      if (owed.current !== null && !taken && !crossed()) land(instead(owed.current));
    };
  });
  useEffect(() => {
    const soon = requestAnimationFrame(() => give.current());
    return () => cancelAnimationFrame(soon);
  }, [from]);
  return { land, give };
}
