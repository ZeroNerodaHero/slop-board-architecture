import { atomWithStorage, createJSONStorage } from 'jotai/utils';

const unsaved = new Map<string, { text: string | null; under: string | null }>();

function saved(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key: string, text: string | null): void {
  try {
    if (text === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, text);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, { text, under: saved(key) });
  }
}

function read(key: string): string | null {
  const text = saved(key);
  const held = unsaved.get(key);
  if (held && held.under === text) return held.text;
  unsaved.delete(key);
  return text;
}

const guarded = { getItem: read, setItem: save, removeItem: (key: string) => save(key, null) };
const { subscribe } = createJSONStorage<unknown>();
const storage = { ...createJSONStorage<unknown>(() => guarded), subscribe };

export function storedAtom<Value>(key: string, initial: Value) {
  return atomWithStorage<Value>(key, initial, storage as ReturnType<typeof createJSONStorage<Value>>, { getOnInit: true });
}
