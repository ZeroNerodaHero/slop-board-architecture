import { typedIn } from '@/infra/keyboard';
import { shouldIgnore } from '@/infra/save-shortcut';

export const REST_MS = 1000;
const LOOK_MS = 60;
const HELD = { capture: true };
const IN_PAGE = { childList: true, subtree: true };

export interface Beside {
  front: () => void;
  close: () => void;
  again?: () => void;
  untilRest?: boolean;
}

let composedIn: EventTarget | null = null;
if (typeof window !== 'undefined') {
  window.addEventListener('compositionstart', (e) => (composedIn = e.target), HELD);
  window.addEventListener('compositionend', () => (composedIn = null), HELD);
}
const composing = () => composedIn !== null && composedIn === document.activeElement;

const isEscape = (e: KeyboardEvent) => e.key === 'Escape' && !shouldIgnore(e);

interface Shown {
  gone?: () => boolean;
  turn?: () => void;
}

const shown: Shown[] = [];
const uncoveredAt = new WeakMap<Element, number>();

export const justUncovered = (at: Element | null): boolean =>
  !!at && (performance.now() - (uncoveredAt.get(at) ?? -Infinity) < REST_MS || justUncovered(at.parentElement));

function comesUp(notice: Shown): () => void {
  shown.push(notice);
  return () => {
    const at = shown.indexOf(notice);
    if (at < 0) return;
    shown.splice(at, 1);
    if (at === shown.length) shown.at(-1)?.turn?.();
  };
}

interface Left {
  dialog: HTMLDialogElement;
  field: HTMLElement;
}

const left = new Set<Left>();

export const givesBackTo = (around: Element | null): boolean => [...left].some(({ dialog, field }) => dialog.isConnected && around?.contains(field) === true);

function caretOf(field: HTMLElement): () => void {
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
    const { selectionStart, selectionEnd, selectionDirection } = field;
    return () => {
      if (selectionStart !== null) field.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? undefined);
    };
  }
  const { anchorNode, anchorOffset = 0, focusNode, focusOffset = 0 } = window.getSelection() ?? {};
  const holds = (node: Node | null | undefined, offset: number): node is Node =>
    !!node && field.contains(node) && offset <= (node.nodeType === Node.TEXT_NODE ? (node.nodeValue ?? '').length : node.childNodes.length);
  return () => {
    if (holds(anchorNode, anchorOffset) && holds(focusNode, focusOffset)) window.getSelection()?.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
  };
}

function givesBack(dialog: HTMLDialogElement): () => void {
  const field = typingBeside(dialog);
  if (!field) return () => undefined;
  const mine = { dialog, field };
  const putCaret = caretOf(field);
  left.add(mine);
  return () => {
    left.delete(mine);
    const at = document.activeElement;
    if (!field.isConnected || (at && at !== document.body && at !== field)) return;
    if (at !== field) field.focus({ preventScroll: true });
    putCaret();
  };
}

export function takesFront(dialog: HTMLDialogElement, staysUncovered = false): void {
  const mine: Shown = { gone: () => !dialog.open || !dialog.isConnected };
  const goes = comesUp(mine);
  const giveBack = givesBack(dialog);
  const gone = new AbortController();
  if (staysUncovered) {
    const heard = { capture: true, signal: gone.signal };
    const onClose = (e: Event) => {
      if (e.target !== dialog) uncoveredAt.set(dialog, performance.now());
    };
    const onKey = (e: KeyboardEvent) => {
      const at = document.activeElement;
      if (!isEscape(e) || shown.at(-1) !== mine || !justUncovered(dialog) || (at !== document.body && !dialog.contains(at))) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('close', onClose, heard);
    window.addEventListener('keydown', onKey, heard);
  }
  dialog.addEventListener(
    'close',
    () => {
      gone.abort();
      giveBack();
      goes();
    },
    { once: true }
  );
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

export function standBeside(room: HTMLElement, { front, close, again, untilRest = false }: Beside): () => void {
  const host = untilRest ? noticeHost() : room.parentElement;
  const elsewhere = () => host !== noticeHost();
  const underAnother = () => untilRest && elsewhere() && noticeHost() !== document.body;
  let typedAt = performance.now();
  let late: ReturnType<typeof setTimeout> | undefined;
  let rest: ReturnType<typeof setTimeout> | undefined;
  let touching = false;
  let uncovered = false;
  const gone = new AbortController();
  const { signal } = gone;
  const over = () => shown.slice(shown.indexOf(mine) + 1).filter((notice) => !notice.gone?.());
  const inFront = () => over().length === 0;
  const look = () => {
    const back = uncovered && inFront();
    uncovered = false;
    if (typingBeside(room) ? !untilRest && !over().some((notice) => notice.gone) && elsewhere() : inFront()) front();
    else if (back) again?.();
  };
  const lookSoon = () => {
    clearTimeout(late);
    late = setTimeout(look, LOOK_MS);
  };
  const restSoon = () => {
    clearTimeout(rest);
    rest = setTimeout(() => {
      rest = setTimeout(() => (touching || composing() || !inFront() ? restSoon() : front()), LOOK_MS);
    }, REST_MS - LOOK_MS);
  };
  const onPointer = (e: PointerEvent) => {
    if (e.pointerType !== 'touch') front();
  };
  const onLift = (e: Event) => {
    touching = (e as TouchEvent).touches.length > 0;
    if (touching) return;
    clearTimeout(late);
    late = setTimeout(front, LOOK_MS);
  };
  const onTouch = (e: TouchEvent) => {
    touching = true;
    for (const lift of ['touchend', 'touchcancel']) e.target?.addEventListener(lift, onLift, { passive: true, signal });
  };
  const mine: Shown = {
    turn: () => {
      uncovered = true;
      typedAt = performance.now();
      uncoveredAt.set(room, typedAt);
      lookSoon();
      if (untilRest) restSoon();
    }
  };
  const onKey = (e: KeyboardEvent) => {
    if (!inFront()) {
      typedAt = performance.now();
      return;
    }
    if (!typingBeside(room)) {
      if (untilRest && isEscape(e) && justUncovered(room)) {
        e.preventDefault();
        e.stopPropagation();
      }
      return front();
    }
    if (!isEscape(e) || underAnother()) {
      typedAt = performance.now();
      if (untilRest) restSoon();
      return;
    }
    const heard = e.defaultPrevented;
    e.preventDefault();
    e.stopPropagation();
    if (heard) return;
    if (untilRest ? justUncovered(room) : performance.now() - typedAt < REST_MS) front();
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
  const leave = comesUp(mine);
  window.addEventListener('keydown', onKey, HELD);
  document.addEventListener('focusin', lookSoon);
  document.addEventListener('focusout', lookSoon);
  if (untilRest) {
    document.addEventListener('input', restSoon, { capture: true, signal });
    document.addEventListener('focusin', restSoon, { signal });
    room.addEventListener('pointerdown', onPointer, { capture: true, signal });
    room.addEventListener('mousedown', front, { capture: true, signal });
    room.addEventListener('touchstart', onTouch, { passive: true, signal });
    restSoon();
  } else room.addEventListener('mousedown', keepFocus);
  changes.observe(document, IN_PAGE);
  return () => {
    leave();
    clearTimeout(late);
    clearTimeout(rest);
    gone.abort();
    changes.disconnect();
    window.removeEventListener('keydown', onKey, HELD);
    document.removeEventListener('focusin', lookSoon);
    document.removeEventListener('focusout', lookSoon);
    room.removeEventListener('mousedown', keepFocus);
    room.removeAttribute('popover');
    room.removeAttribute('data-sheet-open');
  };
}
