import type { ChatVideo } from './chat-video.ts';
import type { PictureSizes } from './picture-size.ts';

export interface Sender {
  from: string;
  avatar: number | null;
  at: number;
}

export type MediaItem = ({ kind: 'picture'; id: string; ratio?: number } | { kind: 'video'; video: ChatVideo }) & { sender?: Sender };

export interface VideoLeft {
  second: number;
  playing: boolean;
}

export interface MediaLine {
  from: string;
  avatar?: number | null;
  at: number;
  images?: readonly string[] | null;
  sizes?: PictureSizes | null;
  video?: ChatVideo | null;
  call?: unknown;
}

export function pictureItem(id: string, sizes?: PictureSizes | null): MediaItem {
  const size = sizes?.[id];
  return size ? { kind: 'picture', id, ratio: size[0] / size[1] } : { kind: 'picture', id };
}

export function mediaKey(item: MediaItem): string {
  return item.kind === 'picture' ? pictureKey(item.id) : videoKey(item.video.id);
}

export const pictureKey = (id: string) => `p:${id}`;
export const videoKey = (id: string) => `v:${id}`;

export function mediaOf(line: MediaLine): MediaItem[] {
  if (line.call) return [];
  const out: MediaItem[] = [];
  const seen = new Set<string>();
  const add = (item: MediaItem) => {
    const key = mediaKey(item);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(item);
  };
  const sender = { from: line.from, avatar: line.avatar ?? null, at: line.at };
  for (const id of line.images ?? []) add({ ...pictureItem(id, line.sizes), sender });
  if (line.video) add({ kind: 'video', video: line.video, sender });
  return out;
}

export function stepIn(items: readonly MediaItem[], key: string, by: number): string | null {
  if (items.length === 0) return null;
  const at = items.findIndex((item) => mediaKey(item) === key);
  if (at < 0) return null;
  const next = items[(at + by + items.length) % items.length];
  return next ? mediaKey(next) : null;
}
