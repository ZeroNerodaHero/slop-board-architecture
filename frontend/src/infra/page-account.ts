type Shown = string | null | undefined;

const HEADER = 'x-page-account';

export const PAGE = 1 + Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
export const fromPage = { headers: { 'x-page': String(PAGE) } };

let shown: () => Shown = () => undefined;

export function pageShows(who: () => Shown): void {
  shown = who;
}

export function pageAccount(method: string): Record<string, string> {
  const name = method === 'GET' ? undefined : shown();
  return name === undefined ? {} : { [HEADER]: encodeURIComponent(name ?? '') };
}

const askWho = new Set<() => void>();

export function onWriterChanged(run: () => void): () => void {
  askWho.add(run);
  return () => askWho.delete(run);
}

export function isWriterChanged(data: unknown): boolean {
  return !!data && typeof data === 'object' && 'code' in data && data.code === 'post_as_changed';
}

export function tellWriterChanged(): void {
  for (const run of askWho) run();
}

export function writerChanged(data: unknown): void {
  if (isWriterChanged(data)) tellWriterChanged();
}
