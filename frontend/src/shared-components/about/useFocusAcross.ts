import { useEffect, useRef, useState } from 'react';

import type { AboutBarSlots } from './AboutBar';

const OVER = 'dialog[open], [data-modal-layer], [role=menu]';

function drawn(el: Element | null): boolean {
  return el !== null && el !== document.body && el.getClientRects().length > 0;
}

function buttonOf(id: string): HTMLElement | null {
  const el = id ? document.getElementById(id) : null;
  return el instanceof HTMLButtonElement && !el.disabled && !el.closest(OVER) && drawn(el) ? el : null;
}

export function useFocusAcross(bar: AboutBarSlots | null, scaled: boolean, instead: () => HTMLElement | null) {
  const opener = useRef('');
  const byHand = useRef(false);
  const placed = useRef<Element | null>(null);
  const stays = useRef(false);
  const done = useRef(0);
  const start = bar?.start ?? null;
  const compact = bar?.compact ?? false;
  const [from, setFrom] = useState({ start, compact, scaled, nth: 0, over: 0 });
  if (from.start !== start || from.compact !== compact || from.scaled !== scaled) {
    const nth = from.nth + 1;
    const over = from.start !== null && (from.start.querySelector(OVER) ?? document.querySelector(OVER)) !== null;
    setFrom({ start, compact, scaled, nth, over: over ? nth : from.over });
  }
  const crossed = () => done.current < (stays.current ? from.nth : from.over);
  useEffect(() => {
    const note = (e: Event) => {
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
    if (drawn(at) && at !== placed.current) return;
    const to = buttonOf(opener.current) ?? (drawn(at) ? null : instead());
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
  return { crossed, land };
}
