import { shouldIgnore } from '@/infra/save-shortcut';

export const openModals = (): HTMLDialogElement[] => [...document.querySelectorAll<HTMLDialogElement>('dialog:modal')];

type Takes = (open: HTMLDialogElement[], e: KeyboardEvent) => boolean;

const drawnOnTop = () => document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2)?.closest<HTMLDialogElement>('dialog:modal');

const frontOf = (open: HTMLDialogElement[]): HTMLDialogElement | undefined =>
  open.length < 2 ? open[0] : (open.filter((modal) => modal.contains(document.activeElement)).at(-1) ?? drawnOnTop() ?? open.at(-1));

const closesTop =
  (takes: Takes) =>
  (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || e.defaultPrevented || shouldIgnore(e)) return;
    const open = openModals();
    const top = open.length > 0 && takes(open, e) && frontOf(open);
    if (!top) return;
    e.preventDefault();
    setTimeout(() => {
      if (top.open && top.dispatchEvent(new Event('cancel', { cancelable: true }))) top.close();
    });
  };

function onEscape(takes: Takes): () => void {
  const onKey = closesTop(takes);
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}

const clearsSearch = ({ target }: KeyboardEvent): boolean => {
  const { type, value } = (target ?? {}) as Partial<HTMLInputElement>;
  return type === 'search' && value !== '';
};

const closesOneOfMany = closesTop((open, e) => open.length > 1 && !clearsSearch(e));

export function installOneEscape(): void {
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || shouldIgnore(e)) return;
      if (!e.repeat) {
        window.removeEventListener('keydown', closesOneOfMany);
        window.addEventListener('keydown', closesOneOfMany);
        setTimeout(() => window.removeEventListener('keydown', closesOneOfMany));
        return;
      }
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
