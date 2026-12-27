import { type RefObject, useEffect, useRef } from 'react';

import { shouldIgnore } from '@/infra/save-shortcut';
import { type StackId, stackOrder, stackZ } from '@/infra/window-stack';

const HELD = { capture: true };
const OVER = 'dialog:modal, [data-drawer-open], [data-sheet-open], [data-emote-sheet]';
const CLOSES: readonly StackId[] = ['dm', 'notifications', 'about-block', 'about-preview'];
const PLACES = '#notifications, #notifications-panel, #friend-chat, #about-block-modal, #about-preview-modal, #about-preview, #about-more, #about-canvas [data-block]';

export const focusIsLoose = (): boolean => !document.activeElement || document.activeElement === document.body;

export const behindBox = (el: Element): boolean => {
  const box = document.querySelector('#about-block-modal, #about-preview-modal');
  return !!box && !box.contains(el);
};

export const windowOpen = (): boolean => !!document.querySelector('#friend-chat, #notifications-panel, #about-block-modal, #about-preview-modal');

export const closesFirst = (id: StackId): boolean => {
  const order = stackOrder();
  return order.slice(order.indexOf(id) + 1).some((other) => CLOSES.includes(other));
};

export const closesLast = (id: StackId): boolean => {
  const order = stackOrder();
  return !order.slice(0, order.indexOf(id)).some((other) => CLOSES.includes(other));
};

const isUnder = (el: HTMLElement, id: StackId): boolean =>
  el.matches('[data-drawer-open]') ? stackOrder().includes('dm') : el.style.zIndex !== '' && Number(el.style.zIndex) < stackZ(id);

const coveredBy = (id: StackId): boolean => [...document.querySelectorAll<HTMLElement>(OVER)].some((el) => !isUnder(el, id));

const focusIsBehind = (el: HTMLElement | null): boolean => {
  const at = document.activeElement?.closest(PLACES);
  return !!at && !!el && !at.contains(el);
};

export function useLooseEscape(ref: RefObject<HTMLElement | null>, id: StackId, onClose: () => void, held?: () => boolean) {
  const close = useRef(onClose);
  const holds = useRef(held);
  useEffect(() => {
    close.current = onClose;
    holds.current = held;
  });
  useEffect(() => {
    let mine = false;
    const look = () => {
      mine = (focusIsLoose() || focusIsBehind(ref.current)) && stackOrder().at(-1) === id && !coveredBy(id) && !ref.current?.querySelector('[aria-expanded="true"]') && !holds.current?.();
    };
    const onKey = (e: KeyboardEvent) => {
      if (!mine || e.key !== 'Escape' || e.defaultPrevented || shouldIgnore(e)) return;
      e.preventDefault();
      close.current();
    };
    window.addEventListener('keydown', look, HELD);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', look, HELD);
      window.removeEventListener('keydown', onKey);
    };
  }, [ref, id]);
}
