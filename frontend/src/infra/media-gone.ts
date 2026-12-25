import type { MediaGone } from './chat-video.ts';

export type GoneMark = { why: MediaGone; access: string };

export function accessKey(me: string | null | undefined, groups: readonly string[]): string {
  return [me ?? '', ...[...new Set(groups)].sort()].join('\n');
}

export function goneNow(mark: GoneMark | null | undefined, access: string): MediaGone | null {
  if (!mark) return null;
  return mark.access !== access && mark.why !== 'removed' && mark.why !== 'hidden' ? null : mark.why;
}
