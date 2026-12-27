import { type RefObject, useEffect, useRef } from 'react';

import { shouldIgnore } from '@/infra/save-shortcut';
import { CLOSES, DRAWERS, type StackId, stackOrder, stackZ } from '@/infra/window-stack';

const HELD = { capture: true };
const OVER = 'dialog:modal, [data-drawer-open], [data-sheet-open], [data-emote-sheet]';
const PLACES = '#notifications, #notifications-panel, #friend-chat, #about-block-modal, #about-preview-modal, #about-preview, #about-more, #about-canvas [data-block]';

const TYPED = 'input, textarea, select, [contenteditable]';

const modalOpen = (): boolean => !!document.querySelector('dialog:modal');

export const focusIsLoose = (): boolean => !document.activeElement || document.activeElement === document.body;

export const behindBox = (el: Element): boolean => {
  const box = document.querySelector('#about-block-modal, #about-preview-modal');
  return !!box && !box.contains(el);
};

export const windowOpen = (): boolean => !!document.querySelector('#friend-chat, #notifications-panel, #about-block-modal, #about-preview-modal');

const drawerDrawn = (): boolean => !!document.querySelector('[data-drawer-open]');

export const closesFirst = (id: StackId): boolean => {
  const order = stackOrder();
  return order.slice(order.indexOf(id) + 1).some((other) => CLOSES.includes(other) || (DRAWERS.includes(other) && drawerDrawn()));
};

export const pageIsCovered = (): boolean => windowOpen() || drawerDrawn() || !!document.querySelector('dialog:modal');

const isFront = (id: StackId): boolean => stackOrder().filter((other) => !DRAWERS.includes(other)).at(-1) === id;

const isUnder = (el: HTMLElement, id: StackId): boolean => el.style.zIndex !== '' && Number(el.style.zIndex) < stackZ(id);

const coveredBy = (id: StackId): boolean => [...document.querySelectorAll<HTMLElement>(OVER)].some((el) => !isUnder(el, id));

const focusIsBehind = (el: HTMLElement | null): boolean => {
  const at = document.activeElement?.closest(PLACES);
  return !!at && !!el && !at.contains(el);
};

export function hearEscape(held: () => boolean, onEscape: (e: KeyboardEvent) => void): () => void {
  let mine = false;
  const look = () => {
    mine = !held();
  };
  const onKey = (e: KeyboardEvent) => {
    if (mine && e.key === 'Escape' && !shouldIgnore(e)) onEscape(e);
  };
  window.addEventListener('keydown', look, HELD);
  window.addEventListener('keydown', onKey);
  return () => {
    window.removeEventListener('keydown', look, HELD);
    window.removeEventListener('keydown', onKey);
  };
}

export function useLooseEscape(ref: RefObject<HTMLElement | null>, id: StackId, onClose: () => void, held?: () => boolean) {
  const close = useRef(onClose);
  const holds = useRef(held);
  useEffect(() => {
    close.current = onClose;
    holds.current = held;
  });
  useEffect(() => {
    let mine = false;
    let under = false;
    let back: Element | null = null;
    const press = () => {
      under = modalOpen();
    };
    const focused = (e: FocusEvent) => {
      const [el, now] = [ref.current, e.target as Element];
      const closed = under;
      under = modalOpen();
      if (under || now === back) return;
      back = closed && el && !el.contains(now) && !now.matches(TYPED) ? now : null;
    };
    const look = () => {
      under = modalOpen();
      const given = !!back && back === document.activeElement && !back.matches('[aria-expanded="true"]');
      mine = (given || focusIsLoose() || focusIsBehind(ref.current)) && isFront(id) && !coveredBy(id) && !ref.current?.querySelector('[aria-expanded="true"]') && !holds.current?.();
    };
    const onKey = (e: KeyboardEvent) => {
      if (!mine || e.key !== 'Escape' || e.defaultPrevented || shouldIgnore(e)) return;
      e.preventDefault();
      close.current();
    };
    window.addEventListener('keydown', look, HELD);
    window.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', press, HELD);
    document.addEventListener('focusin', focused);
    return () => {
      window.removeEventListener('keydown', look, HELD);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', press, HELD);
      document.removeEventListener('focusin', focused);
    };
  }, [ref, id]);
}
