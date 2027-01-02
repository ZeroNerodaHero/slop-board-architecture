export type SaveKeyEvent = {
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing: boolean;
  keyCode: number;
};

export type PlatformLike = {
  platform?: string;
  userAgent?: string;
  userAgentData?: { platform?: string };
};

export interface Within<T> {
  contains(other: T | null): boolean;
}

export type Save = () => void | Promise<unknown>;

export interface SaveContext<T> {
  anchor: T;
  root: T;
  dirty: boolean;
  busy: boolean;
  disabled: boolean;
  save: Save;
  idle?: () => void;
}

export type SaveDecision<C> = { preventDefault: boolean; run: C[] };

export type Saving<C> = { context: C; done: Promise<unknown> };

const APPLE = /Mac|iPhone|iPad|iPod/;

export function isMacLike(nav: PlatformLike | undefined): boolean {
  if (!nav) return false;
  const named = nav.userAgentData?.platform;
  if (named) return named === 'macOS' || named === 'iOS';
  return APPLE.test(nav.platform ?? '') || APPLE.test(nav.userAgent ?? '');
}

export function saveKeys(mac: boolean): string {
  return mac ? '⌘S' : 'Ctrl S';
}

export function shouldIgnore(e: Pick<SaveKeyEvent, 'isComposing' | 'keyCode'>): boolean {
  return e.isComposing || e.keyCode === 229;
}

export function isSaveCombo(e: SaveKeyEvent, mac: boolean): boolean {
  if (e.key.toLowerCase() !== 's' && e.code !== 'KeyS') return false;
  if (e.altKey || e.shiftKey) return false;
  return mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

function innermost<T extends Within<T>, C extends SaveContext<T>>(held: C[]): C[] {
  return held.filter((c) => !held.some((o) => o !== c && o.root !== c.root && c.root.contains(o.root)));
}

function chosenOf<T extends Within<T>, C extends SaveContext<T>>(e: SaveKeyEvent, mac: boolean, contexts: C[], top: T | null, focus: T | null): C[] | null {
  if (shouldIgnore(e) || !isSaveCombo(e, mac)) return null;
  const eligible = top ? contexts.filter((c) => top.contains(c.anchor)) : contexts;
  const held = focus ? innermost<T, C>(eligible.filter((c) => c.root.contains(focus))) : [];
  return held.length > 0 ? held : eligible;
}

export function decide<T extends Within<T>, C extends SaveContext<T>>(e: SaveKeyEvent, mac: boolean, contexts: C[], top: T | null, focus: T | null): SaveDecision<C> {
  const chosen = chosenOf<T, C>(e, mac, contexts, top, focus);
  return { preventDefault: chosen !== null, run: (chosen ?? []).filter((c) => c.dirty && !c.busy && !c.disabled) };
}

export function attempt(save: Save): Promise<unknown> {
  try {
    return Promise.resolve(save());
  } catch (err) {
    return Promise.reject(err);
  }
}

export function fire<T extends Within<T>, C extends SaveContext<T>>(
  e: SaveKeyEvent,
  mac: boolean,
  contexts: C[],
  top: T | null,
  focus: T | null
): { preventDefault: boolean; saving: Saving<C>[] } {
  const { preventDefault, run } = decide(e, mac, contexts, top, focus);
  for (const one of chosenOf<T, C>(e, mac, contexts, top, focus) ?? []) if (!one.dirty) one.idle?.();
  return { preventDefault, saving: run.map((context) => ({ context, done: attempt(context.save) })) };
}
