export const QUIET: FocusOptions & { focusVisible: boolean } = { preventScroll: true, focusVisible: false };

export const FOCUSABLE =
  ['a[href]', 'button:not(:disabled)', 'input:not(:disabled)', 'select:not(:disabled)', 'textarea:not(:disabled)', '[contenteditable="true"]', '[tabindex]']
    .map((s) => `${s}:not([tabindex="-1"])`)
    .join(', ');

export function tabWrap<T>(all: readonly T[], at: T | null, inside: boolean, back: boolean): T | null {
  const first = all[0];
  const last = all[all.length - 1];
  if (first === undefined || last === undefined) return null;
  if (!inside) return back ? last : first;
  if (back) return at === first || at === null || !all.includes(at) ? last : null;
  return at === last ? first : null;
}

export function shouldRestore(at: unknown, body: unknown, inside: boolean): boolean {
  return inside || at === null || at === body;
}
