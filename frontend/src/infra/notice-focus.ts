import { typedIn } from '@/infra/keyboard';
import { shouldIgnore } from '@/infra/save-shortcut';

export const REST_MS = 1000;
const LOOK_MS = 60;
const HELD = { capture: true };
const IN_PAGE = { childList: true, subtree: true };

export interface Beside {
  front: () => void;
  close: () => void;
}

export function typingBeside(notice: Element | null): HTMLElement | null {
  const at = document.activeElement;
  return typedIn(at) && !notice?.contains(at) ? at : null;
}

export function isTypingKey(e: KeyboardEvent, notice: string): boolean {
  const at = e.target as Element | null;
  return typedIn(at) && !at.closest(`#${CSS.escape(notice)}`) && (e.key !== 'Escape' || shouldIgnore(e));
}

export const canStandBeside = (room: HTMLElement | null): room is HTMLElement => typeof room?.showPopover === 'function' && typingBeside(room) !== null;

export const noticeHost = (): Element => typingBeside(null)?.closest('dialog:modal') ?? document.body;

export function standBeside(room: HTMLElement, { front, close }: Beside): () => void {
  let typedAt = performance.now();
  let late: ReturnType<typeof setTimeout> | undefined;
  const look = () => {
    if (!typingBeside(room) || room.parentElement !== noticeHost()) front();
  };
  const lookSoon = () => {
    clearTimeout(late);
    late = setTimeout(look, LOOK_MS);
  };
  const onKey = (e: KeyboardEvent) => {
    if (!typingBeside(room)) return front();
    if (e.key !== 'Escape' || shouldIgnore(e)) {
      typedAt = performance.now();
      return;
    }
    const heard = e.defaultPrevented;
    e.preventDefault();
    e.stopPropagation();
    if (heard) return;
    if (performance.now() - typedAt < REST_MS) front();
    else close();
  };
  const keepFocus = (e: MouseEvent) => {
    if (!typedIn(e.target as Element)) e.preventDefault();
  };
  const changes = new MutationObserver(() => {
    if (!typingBeside(room)) lookSoon();
  });

  room.setAttribute('data-sheet-open', '');
  room.setAttribute('popover', 'manual');
  room.showPopover();
  window.addEventListener('keydown', onKey, HELD);
  document.addEventListener('focusin', lookSoon);
  document.addEventListener('focusout', lookSoon);
  room.addEventListener('mousedown', keepFocus);
  changes.observe(document, IN_PAGE);
  return () => {
    clearTimeout(late);
    changes.disconnect();
    window.removeEventListener('keydown', onKey, HELD);
    document.removeEventListener('focusin', lookSoon);
    document.removeEventListener('focusout', lookSoon);
    room.removeEventListener('mousedown', keepFocus);
    room.removeAttribute('popover');
    room.removeAttribute('data-sheet-open');
  };
}
