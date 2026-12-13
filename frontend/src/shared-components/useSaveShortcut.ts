import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';

import { decide, isMacLike, type SaveContext } from '@/infra/save-shortcut';

export const PRESS_MS = 120;
const LAYER = 'dialog:modal, [aria-modal="true"]';

type SaveShortcut = {
  dirty: boolean;
  busy?: boolean;
  enabled?: boolean;
  root?: RefObject<HTMLElement | null>;
};

type Entry = { button: RefObject<HTMLElement | null>; options: { current: SaveShortcut } };

const entries = new Set<Entry>();
let installed = false;

export const MAC = typeof navigator !== 'undefined' && isMacLike(navigator);

function shown(el: Element): boolean {
  return el.isConnected && el.getClientRects().length > 0;
}

function topLayer(): Element | null {
  const open = [...document.querySelectorAll(LAYER)].filter(shown);
  if (open.length === 0) return null;
  const active = document.activeElement;
  const holding = active ? open.filter((layer) => layer.contains(active)) : [];
  const pool = holding.length > 0 ? holding : open;
  const inner = pool.filter((layer) => !pool.some((other) => other !== layer && layer.contains(other)));
  return inner[inner.length - 1] ?? null;
}

function disabledOf(el: HTMLElement): boolean {
  return (el instanceof HTMLButtonElement && el.disabled) || el.getAttribute('aria-disabled') === 'true';
}

function contexts(): SaveContext<Element>[] {
  const list: SaveContext<Element>[] = [];
  for (const entry of entries) {
    const button = entry.button.current;
    const { dirty, busy = false, enabled = true, root } = entry.options.current;
    if (!button || !enabled || !shown(button)) continue;
    list.push({
      button,
      root: root?.current ?? button.closest('form') ?? button.parentElement ?? button,
      dirty,
      busy: busy || button.getAttribute('aria-busy') === 'true',
      disabled: disabledOf(button)
    });
  }
  return list;
}

function press(button: HTMLElement) {
  button.setAttribute('data-pressed', '');
  window.setTimeout(() => button.removeAttribute('data-pressed'), PRESS_MS);
  button.click();
}

function onKeyDown(e: KeyboardEvent) {
  const { preventDefault, run } = decide(e, MAC, contexts(), topLayer(), document.activeElement);
  if (preventDefault) e.preventDefault();
  for (const context of run) if (context.button instanceof HTMLElement) press(context.button);
}

export function installSaveShortcut() {
  if (installed) return;
  installed = true;
  window.addEventListener('keydown', onKeyDown, true);
}

export function useSaveShortcut<T extends HTMLElement = HTMLButtonElement>(options: SaveShortcut): RefObject<T | null> {
  const button = useRef<T | null>(null);
  const latest = useRef(options);
  const enabled = options.enabled ?? true;

  useLayoutEffect(() => {
    latest.current = options;
  });

  useEffect(() => {
    if (!enabled) return;
    const entry: Entry = { button, options: latest };
    entries.add(entry);
    return () => {
      entries.delete(entry);
    };
  }, [enabled]);

  return button;
}
