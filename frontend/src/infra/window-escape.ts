import { shouldIgnore } from '@/infra/save-shortcut';

export const openModals = (): HTMLDialogElement[] => [...document.querySelectorAll<HTMLDialogElement>('dialog:modal')];

export function passEscape(under: readonly HTMLDialogElement[]): () => void {
  if (under.length === 0) return () => undefined;
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented || shouldIgnore(e)) return;
    const open = openModals();
    const top = open.filter((modal) => modal.contains(document.activeElement)).at(-1) ?? open.at(-1);
    if (!top || !open.every((modal) => under.includes(modal))) return;
    e.preventDefault();
    setTimeout(() => {
      if (top.open && top.dispatchEvent(new Event('cancel', { cancelable: true }))) top.close();
    });
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
