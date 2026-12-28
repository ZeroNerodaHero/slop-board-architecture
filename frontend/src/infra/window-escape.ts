import { shouldIgnore } from '@/infra/save-shortcut';

export const openModals = (): HTMLDialogElement[] => [...document.querySelectorAll<HTMLDialogElement>('dialog:modal')];

function onEscape(takes: (open: HTMLDialogElement[], e: KeyboardEvent) => boolean): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented || shouldIgnore(e)) return;
    const open = openModals();
    const top = open.filter((modal) => modal.contains(document.activeElement)).at(-1) ?? open.at(-1);
    if (!top || !takes(open, e)) return;
    e.preventDefault();
    setTimeout(() => {
      if (top.open && top.dispatchEvent(new Event('cancel', { cancelable: true }))) top.close();
    });
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}

export function installOneEscape(): void {
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || !e.repeat || shouldIgnore(e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    { capture: true }
  );
}

export function passEscape(under: readonly HTMLDialogElement[]): () => void {
  if (under.length === 0) return () => undefined;
  return onEscape((open) => open.every((modal) => under.includes(modal)));
}

export function holdEscape(refusing: HTMLDialogElement): () => void {
  return onEscape((open, e) => {
    if (!open.includes(refusing)) return false;
    if (e.repeat) e.preventDefault();
    return !e.repeat;
  });
}
