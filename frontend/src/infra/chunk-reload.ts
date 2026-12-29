import { BUILD } from './build.ts';

export const CHUNK_RELOAD_KEY = 'chunk-reload-at';
export const CHUNK_RELOAD_QUIET_MS = 30_000;

const CHUNK_FAILURES = [
  /importing a module script failed/i,
  /failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /unable to preload css/i
];

export function isChunkLoadError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  return CHUNK_FAILURES.some((failure) => failure.test(message));
}

export interface ReloadStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function claimChunkReload(store: ReloadStore, now: number): boolean {
  try {
    const last = Number(store.getItem(CHUNK_RELOAD_KEY));
    if (Number.isFinite(last) && last > 0 && now - last < CHUNK_RELOAD_QUIET_MS) return false;
    store.setItem(CHUNK_RELOAD_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

export type ChunkEvent = 'chunk_reload' | 'chunk_stuck';

export const CLIENT_EVENTS_URL = '/api/client-events';

export function chunkEventFor(err: unknown, store: ReloadStore, now: number): ChunkEvent | null {
  if (!isChunkLoadError(err)) return null;
  return claimChunkReload(store, now) ? 'chunk_reload' : 'chunk_stuck';
}

export function clientEventBody(kind: ChunkEvent, build: string): string {
  return JSON.stringify({ build: build.slice(0, 40), kind });
}

export function sendClientEvent(kind: ChunkEvent, build: string, send: (url: string, body: string) => boolean): boolean {
  try {
    return send(CLIENT_EVENTS_URL, clientEventBody(kind, build));
  } catch {
    return false;
  }
}

let stuckSent = false;

function beacon(kind: ChunkEvent): void {
  if (kind === 'chunk_stuck') {
    if (stuckSent) return;
    stuckSent = true;
  }
  sendClientEvent(kind, BUILD, (url, body) => navigator.sendBeacon(url, body));
}

export function preloadFailure(event: Event): unknown {
  return (event as Event & { payload?: unknown }).payload;
}

export const REFETCH_WAIT_MS = 4000;

export function sameOriginAssets(urls: Iterable<string>, origin: string): string[] {
  const out = new Set<string>();
  for (const url of urls) {
    try {
      const parsed = new URL(url, origin);
      if (parsed.origin === origin && parsed.pathname.startsWith('/assets/')) out.add(parsed.href);
    } catch {
      continue;
    }
  }
  return [...out];
}

function loadedAssets(): string[] {
  const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"], link[rel="stylesheet"]')].map((link) => link.href);
  const scripts = [...document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')].map((script) => script.src);
  return sameOriginAssets([...links, ...scripts], location.origin);
}

export const PROBE_WAIT_MS = 4000;

export async function isOffline(err: unknown): Promise<boolean> {
  if (!navigator.onLine) return true;
  const file = err instanceof Error ? /https?:\/\/\S+/.exec(err.message)?.[0] : undefined;
  try {
    await fetch(file ?? '/', { method: 'HEAD', cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(PROBE_WAIT_MS) });
    return false;
  } catch {
    return true;
  }
}

declare global {
  interface Window {
    __mended?: Record<string, Promise<unknown>>;
  }
}

const filesOf = new WeakMap<object, string[]>();
let mends = 0;

const owned = new WeakSet<object>();

export function ownChunkError(err: unknown): void {
  if (err instanceof Error) owned.add(err);
}

const bringFile = (url: string): Promise<unknown> =>
  import(/* @vite-ignore */ url).catch((err: unknown) => {
    ownChunkError(err);
    throw err;
  });

async function bringPastCache(url: string, bring: (url: string) => Promise<unknown>): Promise<void> {
  try {
    await bring(url);
  } catch {
    const answer = await fetch(url, { cache: 'reload', credentials: 'same-origin' });
    await answer.arrayBuffer();
    if (answer.ok) await bring(url);
  }
}

export async function mendPart(err: unknown, bring = bringFile): Promise<boolean> {
  const files = err instanceof Error ? filesOf.get(err)?.filter((file) => file.endsWith('.js')) : undefined;
  const own = files?.[0];
  if (!files || !own) return false;
  await Promise.allSettled(files.map((file) => bringPastCache(`/${file}`, bring)));
  mends += 1;
  const door = bring(`/${own.replace(/\.js$/, '.again.js')}?${mends}`);
  try {
    await door;
  } catch {
    return false;
  }
  window.__mended = { ...window.__mended, [own.replace(/^.*\//, './')]: door };
  return true;
}

type Ahead = () => () => void;
const aheads = new Set<Ahead>();

export function onChunkReload(run: Ahead): void {
  aheads.add(run);
}

export async function reloadOnChunkError(err: unknown): Promise<boolean> {
  if (!isChunkLoadError(err)) return false;
  const stays = [...aheads].map((run) => run());
  if (await reloadOnce(err)) return true;
  for (const stay of stays) stay();
  return false;
}

async function reloadOnce(err: unknown): Promise<boolean> {
  if (await isOffline(err)) return false;
  const event = chunkEventFor(err, sessionStorage, Date.now());
  if (!event) return false;
  beacon(event);
  if (event === 'chunk_stuck') return false;
  const refetch = Promise.allSettled(
    loadedAssets().map((url) => fetch(url, { cache: 'reload', credentials: 'same-origin' }).then((response) => response.arrayBuffer()))
  );
  await Promise.race([refetch, new Promise((resolve) => setTimeout(resolve, REFETCH_WAIT_MS))]);
  location.reload();
  return true;
}

export function installChunkReload(target: Window = window): void {
  target.addEventListener('vite:preloadError', (event) => {
    const err = preloadFailure(event);
    const { files } = event as Event & { files?: string[] };
    if (err instanceof Error && files) filesOf.set(err, files);
    setTimeout(async () => {
      if (err instanceof Error && owned.has(err)) return;
      if (!(await mendPart(err))) await reloadOnChunkError(err);
    }, 0);
  });
}
