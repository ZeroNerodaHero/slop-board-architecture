const unsaved = new Map<string, { text: string; under: string | null }>();

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function readSaved(key: string): string | null {
  const text = stored(key);
  const held = unsaved.get(key);
  if (held && held.under === text) return held.text;
  unsaved.delete(key);
  return text;
}

export function save(key: string, text: string): void {
  try {
    localStorage.setItem(key, text);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, { text, under: stored(key) });
  }
}
