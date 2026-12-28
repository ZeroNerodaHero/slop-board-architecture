import { type RefObject, useCallback, useEffect, useRef } from 'react';

import { shouldIgnore } from '@/infra/save-shortcut';
import { CLOSES, DRAWERS, type StackId, stackOrder, stackZ } from '@/infra/window-stack';

const HELD = { capture: true };
const OVER = 'dialog:modal, [data-drawer-open], [data-sheet-open], [data-emote-sheet]';
const PLACES = '#notifications, #notifications-panel, #friend-chat, #about-block-modal, #about-preview-modal, #about-preview, #about-more, #about-canvas [data-block]';

const TYPED = 'input, textarea, select, [contenteditable]';
const OPENED = '[aria-expanded="true"]';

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

const stays = (id: StackId): boolean => DRAWERS.includes(id) || (id === 'voice' && !document.querySelector('#voice-sheet'));

const isFront = (id: StackId): boolean => stackOrder().filter((other) => !stays(other)).at(-1) === id;

const isUnder = (el: HTMLElement, id: StackId): boolean => el.style.zIndex !== '' && Number(el.style.zIndex) < stackZ(id);

const coveredBy = (id: StackId): boolean => [...document.querySelectorAll<HTMLElement>(OVER)].some((el) => !isUnder(el, id));

const focusIsBehind = (el: HTMLElement | null): boolean => {
  const at = document.activeElement?.closest(PLACES);
  return !!at && !!el && !at.contains(el);
};

const isGiven = (back: Element | null): boolean => !!back && back === document.activeElement && !back.matches(OPENED);

export function hearEscape(held: () => boolean, onEscape: () => void): () => void {
  let mine = false;
  const look = () => {
    mine = !held();
  };
  const onKey = (e: KeyboardEvent) => {
    if (mine && e.key === 'Escape' && !e.defaultPrevented && !shouldIgnore(e)) onEscape();
  };
  window.addEventListener('keydown', look, HELD);
  window.addEventListener('keydown', onKey);
  return () => {
    window.removeEventListener('keydown', look, HELD);
    window.removeEventListener('keydown', onKey);
  };
}

export function useLooseEscape(ref: RefObject<HTMLElement | null>, id: StackId, onClose: () => void, held?: () => boolean): () => boolean {
  const close = useRef(onClose);
  const holds = useRef(held);
  const back = useRef<Element | null>(null);
  useEffect(() => {
    close.current = onClose;
    holds.current = held;
  });
  useEffect(() => {
    let mine = false;
    let modal = false;
    let opener: Element | null = null;
    const follow = (now: Element | null) => {
      const shut = !!opener && !opener.matches(OPENED);
      const closed = (modal && !modalOpen()) || (shut && !!opener?.isConnected);
      modal = modalOpen();
      if (now?.matches(OPENED)) opener = now;
      else if (shut || !opener?.isConnected) opener = null;
      if (modal || now === back.current || (now && now === opener)) return;
      back.current = closed && now && now !== document.body && !now.matches(TYPED) ? now : null;
    };
    const press = () => follow(document.activeElement);
    const focused = (e: FocusEvent) => follow(e.target as Element);
    const look = () => {
      const [el, now] = [ref.current, document.activeElement];
      follow(now);
      const free = !!el && !el.contains(now) && isGiven(back.current);
      mine = (free || focusIsLoose() || focusIsBehind(el)) && isFront(id) && !coveredBy(id) && !el?.querySelector(OPENED) && !holds.current?.();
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
  return useCallback(() => isGiven(back.current), []);
}
