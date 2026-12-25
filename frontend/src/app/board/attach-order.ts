import type { PostAudio, PostFile, PostImage } from '@/contracts/model';

export interface StripItem {
  key: string;
  kind: string;
}

const isImage = (item: { kind: string }) => item.kind === 'image';

export function primaryOf(items: readonly StripItem[]): string | null {
  const first = items[0];
  return first && isImage(first) ? first.key : null;
}

export function leadFirst<T extends StripItem>(items: readonly T[]): T[] {
  const at = items.findIndex(isImage);
  if (at <= 0) return [...items];
  return [items[at] as T, ...items.slice(0, at), ...items.slice(at + 1)];
}

export function withPrimary<T extends StripItem>(items: readonly T[], key: string): T[] {
  const item = items.find((one) => one.key === key);
  if (!item || !isImage(item)) return leadFirst(items);
  return [item, ...items.filter((one) => one !== item)];
}

export function movedIn<T extends StripItem>(items: readonly T[], key: string, to: number): T[] {
  const from = items.findIndex((one) => one.key === key);
  if (from < 0) return leadFirst(items);
  const primary = primaryOf(items);
  if (primary === key) return [...items];
  const rest = items.filter((one) => one.key !== key);
  const floor = primary === null ? 0 : 1;
  const at = Math.max(floor, Math.min(rest.length, to));
  rest.splice(at, 0, items[from] as T);
  return leadFirst(rest);
}

export function arranged<T extends StripItem>(items: readonly T[], key: string, to: number): T[] {
  const item = items.find((one) => one.key === key);
  if (!item) return leadFirst(items);
  const rest = items.filter((one) => one !== item);
  rest.splice(Math.max(0, Math.min(rest.length, to)), 0, item);
  return leadFirst(rest);
}

export function removedFrom<T extends StripItem>(items: readonly T[], key: string): T[] {
  return leadFirst(items.filter((one) => one.key !== key));
}

export interface OrderBody {
  imageIds: string[];
  fileId?: string;
  order: string[];
  primary?: string;
}

export function orderBody(items: readonly { kind: string; id: string }[]): OrderBody {
  const sorted = leadFirst(items.map((item, i) => ({ ...item, key: String(i) })));
  const imageIds = sorted.filter(isImage).map((item) => item.id);
  const file = sorted.find((item) => !isImage(item));
  const primary = imageIds[0];
  return {
    imageIds,
    ...(file ? { fileId: file.id } : {}),
    order: sorted.map((item) => item.id),
    ...(primary ? { primary } : {})
  };
}

export type RowEntry = { kind: 'image'; image: PostImage; n: number } | { kind: 'file'; file: PostFile } | { kind: 'voice'; audio: PostAudio };

export function rowOf(post: { images: readonly PostImage[]; file?: PostFile | null; fileAt?: number | null; audio?: PostAudio | null }): RowEntry[] {
  const out: RowEntry[] = post.images.map((image, n) => ({ kind: 'image', image, n }));
  if (post.file) {
    const want = typeof post.fileAt === 'number' && Number.isFinite(post.fileAt) ? Math.trunc(post.fileAt) : out.length;
    const at = Math.max(post.images.length > 0 ? 1 : 0, Math.min(out.length, want));
    out.splice(at, 0, { kind: 'file', file: post.file });
  }
  if (post.audio) out.push({ kind: 'voice', audio: post.audio });
  return out;
}
