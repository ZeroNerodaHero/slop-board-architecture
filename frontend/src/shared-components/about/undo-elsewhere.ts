import { type RefObject, useEffect } from 'react';

function tell(el: HTMLElement, inputType: string) {
  const active = document.activeElement;
  const picked = active instanceof HTMLInputElement ? ([active.selectionStart, active.selectionEnd] as const) : null;
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType }));
  if (!(active instanceof HTMLElement)) return;
  if (document.activeElement !== active) active.focus({ preventScroll: true });
  if (active instanceof HTMLInputElement && picked) active.setSelectionRange(...picked);
}

export function useUndoElsewhere(ref: RefObject<HTMLElement | null>, on: boolean, changed: (el: HTMLElement) => boolean) {
  useEffect(() => {
    if (!on) return;
    const hear = (e: Event) => {
      const el = ref.current;
      if (!el || !e.isTrusted || !(e instanceof InputEvent) || !e.inputType.startsWith('history')) return;
      if (e.target instanceof Node && !el.contains(e.target) && changed(el)) tell(el, e.inputType);
    };
    document.addEventListener('input', hear);
    return () => document.removeEventListener('input', hear);
  });
}
