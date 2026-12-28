import { typedIn } from '@/infra/keyboard';
import { typingBeside } from '@/infra/notice-focus';
import { shouldIgnore } from '@/infra/save-shortcut';

export type Late = 'cursor' | 'typing';
type Act = 'typed' | 'sent' | 'pressed';

const HELD = { capture: true };
const FIELD = 'input, textarea, [contenteditable="true"]';
const PRESSED = 'button, a, label, input, select, summary, [role="button"], [role="menuitem"], [role="option"], [role="tab"]';
const ANSWERED = 'form, dialog, [role="dialog"]';
const SENDS = new Set(['Enter', 'Escape']);
const HALF_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn']);

let last: Act | null = null;

if (typeof window !== 'undefined') {
  window.addEventListener(
    'keydown',
    (e) => {
      if (shouldIgnore(e) || HALF_KEYS.has(e.key)) return;
      if (!typedIn(e.target as Element | null)) last = 'pressed';
      else last = (SENDS.has(e.key) && !e.shiftKey) || ((e.metaKey || e.ctrlKey) && e.code === 'KeyS') ? 'sent' : 'typed';
    },
    HELD
  );
  window.addEventListener(
    'input',
    (e) => {
      if (typedIn(e.target as Element | null)) last = 'typed';
    },
    HELD
  );
  window.addEventListener(
    'pointerdown',
    (e) => {
      const at = e.target instanceof Element ? e.target : null;
      if (typedIn(at?.closest(FIELD) ?? null)) last = 'typed';
      else if (at?.closest(PRESSED)) last = 'pressed';
    },
    HELD
  );
}

export function comesBeside(anchor: Element | null, late: Late): boolean {
  const field = typingBeside(null);
  if (!field) return false;
  if (late === 'typing') return last === 'typed';
  return last === null || last === 'typed' || !field.closest(ANSWERED)?.contains(anchor);
}

export const typesElsewhere = (own: Element | null): boolean => typingBeside(own) !== null && (last === 'typed' || last === 'sent');
