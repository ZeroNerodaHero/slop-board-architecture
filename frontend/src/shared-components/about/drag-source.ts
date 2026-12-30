import { useEffect, useRef } from 'react';

import { spotIn } from './text-room';

type Source = { field: HTMLElement; pick: () => void; over?: Range };

const isField = (el: unknown): el is HTMLInputElement | HTMLTextAreaElement => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;

function sourceOf(target: EventTarget | null): Source | null {
  if (isField(target)) {
    const { selectionStart, selectionEnd } = target;
    return { field: target, pick: () => target.setSelectionRange(selectionStart, selectionEnd) };
  }
  const el = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  const field = el?.closest<HTMLElement>('[contenteditable]:not([contenteditable="false"])');
  const at = field && spotIn(field)?.cloneRange();
  if (!field || !at) return null;
  return { field, over: at, pick: () => window.getSelection()?.setBaseAndExtent(at.startContainer, at.startOffset, at.endContainer, at.endOffset) };
}

type Move = { from: HTMLElement; into: HTMLElement; whole: string; rest: string; put: string; last: [string, string]; again: boolean; back: boolean };

let moves: Move[] = [];

const wordsOf = (el: HTMLElement) => (isField(el) ? el.value : (el.textContent ?? ''));
const inBoth = ({ from, into, whole, put }: Move) => wordsOf(from) === whole && wordsOf(into) === put;

function stepOf(move: Move, type: string): 'undo' | 'redo' | null {
  const [from, into] = move.last;
  const both = inBoth(move);
  const wasBoth = from === move.whole && into === move.put;
  const moved = from === move.rest && into === move.put;
  move.last = [wordsOf(move.from), wordsOf(move.into)];
  if (type === 'historyUndo') {
    if (both && moved && !move.again) return 'undo';
    if (wasBoth && !both && !move.again) move.back = move.last[0] === move.whole;
    if (move.last[0] === move.rest && move.last[1] === move.put) move.again = false;
  } else if (type === 'historyRedo') {
    if (both && moved) move.again = true;
    else if (both && from === move.whole) {
      move.back = false;
      return 'redo';
    }
  } else if (both) move.again = true;
  return null;
}

function follow(e: Event) {
  if (!e.isTrusted || !(e instanceof InputEvent)) return;
  const { inputType } = e;
  moves = moves.filter(({ from, into, back }) => from.isConnected && into.isConnected && (!back || inputType.startsWith('history')));
  if (!moves.length) document.removeEventListener('input', follow);
  for (const move of moves) {
    const step = stepOf(move, inputType);
    if (step) setTimeout(() => inBoth(move) && document.execCommand(step));
  }
}

export function takeFrom({ field, pick }: Source, into: HTMLElement) {
  if (!field.isConnected) return;
  const [whole, put] = [wordsOf(field), wordsOf(into)];
  field.focus({ preventScroll: true });
  pick();
  document.execCommand('delete');
  const rest = wordsOf(field);
  if (rest === whole) return;
  moves.push({ from: field, into, whole, rest, put, last: [rest, put], again: false, back: false });
  document.addEventListener('input', follow);
}

export const copies = (e: DragEvent, { field }: Source) =>
  field.dataset.keepsWords !== undefined || e.dataTransfer?.dropEffect === 'copy' || (/Mac/i.test(navigator.platform) ? e.altKey : e.ctrlKey);

export const undoSkips = ({ field }: Source) => field instanceof HTMLInputElement && !/Chrom/i.test(navigator.userAgent);

export function useDragSource(on: boolean) {
  const source = useRef<Source | null>(null);
  useEffect(() => {
    if (!on) return;
    const note = (e: DragEvent) => {
      source.current = e.type === 'dragstart' ? sourceOf(e.target) : null;
    };
    document.addEventListener('dragstart', note);
    document.addEventListener('drop', note);
    document.addEventListener('dragend', note);
    return () => {
      document.removeEventListener('dragstart', note);
      document.removeEventListener('drop', note);
      document.removeEventListener('dragend', note);
    };
  }, [on]);
  return source;
}
