import type { ChatVideo } from './chat-video.ts';
import type { PictureSize, PictureSizes } from './picture-size.ts';

export const ROW_RATIO_MIN = 0.5;
export const ROW_RATIO_MAX = 2;

export function moveKeyed<T extends { key: string }>(list: readonly T[], key: string, to: number): T[] {
  const from = list.findIndex((item) => item.key === key);
  if (from < 0) return [...list];
  const at = Math.max(0, Math.min(list.length - 1, Math.trunc(to)));
  if (at === from) return [...list];
  const next = list.filter((item) => item.key !== key);
  next.splice(at, 0, list[from]!);
  return next;
}

export function mediaCount(images: readonly string[] | null | undefined, video: ChatVideo | null | undefined): number {
  return new Set(images ?? []).size + (video ? 1 : 0);
}

export function usesRow(images: readonly string[] | null | undefined, video: ChatVideo | null | undefined): boolean {
  return mediaCount(images, video) > 1;
}

export function thumbWidth(size: PictureSize | null | undefined, height: number): number {
  const ratio = size && size[0] > 0 && size[1] > 0 ? size[0] / size[1] : 1;
  return Math.round(height * Math.max(ROW_RATIO_MIN, Math.min(ROW_RATIO_MAX, ratio)));
}

export type RowTile = { kind: 'picture'; id: string; size: PictureSize | null } | { kind: 'video'; video: ChatVideo; size: PictureSize | null };

export function rowTiles(images: readonly string[] | null | undefined, video: ChatVideo | null | undefined, sizes?: PictureSizes): RowTile[] {
  const ids = [...new Set(images ?? [])];
  const tiles: RowTile[] = ids.map((id) => ({ kind: 'picture', id, size: sizes?.[id] ?? null }));
  if (video) tiles.push({ kind: 'video', video, size: video.width && video.height ? [video.width, video.height] : null });
  return tiles;
}

export function nearestTo(boxes: readonly { x: number; y: number }[], x: number, y: number): number {
  const far = boxes.map((box) => Math.hypot(box.x - x, box.y - y));
  return far.indexOf(Math.min(...far));
}
