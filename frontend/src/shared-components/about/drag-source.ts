import { useEffect, useRef } from 'react';

import { spotIn } from './text-room';

type Source = { field: HTMLElement; pick: () => void; over?: Range };

const isField = (el: unknown) => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;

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

export function takeFrom({ field, pick }: Source) {
  if (!field.isConnected) return;
  field.focus({ preventScroll: true });
  pick();
  document.execCommand('delete');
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
