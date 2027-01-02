import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';

import { fire, isMacLike, type Save, type SaveContext } from '@/infra/save-shortcut';

export const PRESS_MS = 120;
const DIALOG = 'dialog:modal';
const LAYER = `${DIALOG}, [aria-modal="true"]`;

type SaveShortcut = {
  dirty: boolean;
  save: Save;
  idle?: () => void;
  busy?: boolean;
  enabled?: boolean;
  press?: boolean;
  root?: RefObject<HTMLElement | null>;
  onError?: (err: unknown) => void;
};

type Entry = { anchor: RefObject<HTMLElement | null>; options: { current: SaveShortcut }; running: boolean };

type Live = SaveContext<Element> & { entry: Entry };

const entries = new Set<Entry>();
let installed = false;

export const MAC = typeof navigator !== 'undefined' && isMacLike(navigator);

function shown(el: Element): boolean {
  return el.isConnected && el.getClientRects().length > 0;
}

function topLayer(): Element | null {
  const layers = [...document.querySelectorAll(LAYER)].filter(shown);
  const inDialogs = layers.filter((layer) => layer.closest(DIALOG));
  const open = inDialogs.length > 0 ? inDialogs : layers;
  if (open.length === 0) return null;
  const active = document.activeElement;
  const holding = active ? open.filter((layer) => layer.contains(active)) : [];
  const pool = holding.length > 0 ? holding : open;
  const inner = pool.filter((layer) => !pool.some((other) => other !== layer && layer.contains(other)));
  return inner[inner.length - 1] ?? null;
}

function disabledOf(el: Element): boolean {
  return (el instanceof HTMLButtonElement && el.disabled) || el.getAttribute('aria-disabled') === 'true';
}

function contexts(): Live[] {
  const list: Live[] = [];
  for (const entry of entries) {
    const { dirty, busy = false, enabled = true, root, save, idle } = entry.options.current;
    const anchor = entry.anchor.current ?? root?.current ?? null;
    if (!anchor || !enabled || !shown(anchor)) continue;
    list.push({
      entry,
      anchor,
      root: root?.current ?? anchor.closest('form') ?? anchor.parentElement ?? anchor,
      dirty,
      busy: busy || entry.running || anchor.getAttribute('aria-busy') === 'true',
      disabled: disabledOf(anchor),
      save: () => save(),
      idle
    });
  }
  return list;
}

function press(el: Element) {
  el.setAttribute('data-pressed', '');
  window.setTimeout(() => el.removeAttribute('data-pressed'), PRESS_MS);
}

function onKeyDown(e: KeyboardEvent) {
  const { preventDefault, saving } = fire(e, MAC, contexts(), topLayer(), document.activeElement);
  if (preventDefault) e.preventDefault();
  for (const { context, done } of saving) {
    const { entry, anchor } = context;
    const { press: pressed = true, onError } = entry.options.current;
    if (pressed && entry.anchor.current === anchor) press(anchor);
    entry.running = true;
    void done
      .catch((err: unknown) => onError?.(err))
      .finally(() => {
        entry.running = false;
      });
  }
}

export function installSaveShortcut() {
  if (installed) return;
  installed = true;
  window.addEventListener('keydown', onKeyDown, true);
}

export function useSaveShortcut<T extends HTMLElement = HTMLButtonElement>(options: SaveShortcut): RefObject<T | null> {
  const anchor = useRef<T | null>(null);
  const latest = useRef(options);
  const enabled = options.enabled ?? true;

  useLayoutEffect(() => {
    latest.current = options;
  });

  useEffect(() => {
    if (!enabled) return;
    const entry: Entry = { anchor, options: latest, running: false };
    entries.add(entry);
    return () => {
      entries.delete(entry);
    };
  }, [enabled]);

  return anchor;
}
