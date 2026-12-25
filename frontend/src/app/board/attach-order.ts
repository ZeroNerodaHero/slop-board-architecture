import type { PostAudio, PostFile, PostImage } from '@/contracts/model';
import { moveKeyed } from '@/infra/media-row';

export interface StripItem {
  key: string;
  kind: string;
}

const isImage = (item: { kind: string }) => item.kind === 'image';

export const canLead = (item: { kind: string }) => isImage(item) || item.kind === 'video';

export function primaryOf(items: readonly StripItem[]): string | null {
  return items.find(canLead)?.key ?? null;
}

export function withPrimary<T extends StripItem>(items: readonly T[], key: string): T[] {
  const item = items.find((one) => one.key === key);
  return item && canLead(item) ? moveKeyed(items, key, 0) : [...items];
}

export interface OrderBody {
  imageIds: string[];
  fileId?: string;
  order: string[];
}

export function orderBody(items: readonly { kind: string; id: string }[]): OrderBody {
  const file = items.find((item) => !isImage(item));
  return {
    imageIds: items.filter(isImage).map((item) => item.id),
    ...(file ? { fileId: file.id } : {}),
    order: items.map((item) => item.id)
  };
}

export type RowEntry = { kind: 'image'; image: PostImage; n: number } | { kind: 'file'; file: PostFile } | { kind: 'voice'; audio: PostAudio };

export function rowOf(post: { images: readonly PostImage[]; file?: PostFile | null; fileAt?: number | null; audio?: PostAudio | null }): RowEntry[] {
  const out: RowEntry[] = post.images.map((image, n) => ({ kind: 'image', image, n }));
  if (post.file) {
    const want = typeof post.fileAt === 'number' && Number.isFinite(post.fileAt) ? Math.trunc(post.fileAt) : out.length;
    out.splice(Math.max(0, Math.min(out.length, want)), 0, { kind: 'file', file: post.file });
  }
  if (post.audio) out.push({ kind: 'voice', audio: post.audio });
  return out;
}
