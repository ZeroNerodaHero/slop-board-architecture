import { clockOf, MAX_AUDIO_MS } from './chat-audio.ts';
import type { Emote, MineSection } from './emote-text.ts';

export type AttachView = 'menu' | 'image' | 'voice' | 'emotes' | 'mood';
export type AttachFocus = 'trigger' | Exclude<AttachView, 'menu'> | null;

export interface AttachNav {
  open: boolean;
  view: AttachView;
}

export const ATTACH_CLOSED: AttachNav = { open: false, view: 'menu' };

export const ATTACH_TITLES: Record<Exclude<AttachView, 'menu'>, string> = {
  image: 'image',
  voice: 'voice message',
  emotes: 'emotes',
  mood: 'mood'
};

export const ROW_KEYS: readonly string[] = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];

export function attachOpen(busyVoice: boolean): AttachNav {
  return { open: true, view: busyVoice ? 'voice' : 'menu' };
}

export function attachToggle(nav: AttachNav, busyVoice: boolean): AttachNav {
  return nav.open ? ATTACH_CLOSED : attachOpen(busyVoice);
}

export function attachPick(view: AttachView): AttachNav {
  return { open: true, view };
}

export function attachEscape(nav: AttachNav): { nav: AttachNav; focus: AttachFocus } {
  if (!nav.open) return { nav, focus: null };
  if (nav.view !== 'menu') return { nav: { open: true, view: 'menu' }, focus: nav.view };
  return { nav: ATTACH_CLOSED, focus: 'trigger' };
}

export function rowMove(total: number, at: number, key: string): number {
  if (total <= 0) return 0;
  const here = Math.max(0, Math.min(at, total - 1));
  if (key === 'ArrowLeft') return Math.max(0, here - 1);
  if (key === 'ArrowRight') return Math.min(total - 1, here + 1);
  if (key === 'Home') return 0;
  if (key === 'End') return total - 1;
  return here;
}

export type EmoteRowItem = { kind: 'group'; section: MineSection } | { kind: 'emote'; emote: Emote; index: number };

export function emoteRow(sections: readonly MineSection[]): EmoteRowItem[] {
  const out: EmoteRowItem[] = [];
  let index = 0;
  for (const section of sections) {
    out.push({ kind: 'group', section });
    for (const emote of section.emotes) out.push({ kind: 'emote', emote, index: index++ });
  }
  return out;
}

export function filterSections(sections: readonly MineSection[], query: string): MineSection[] {
  const q = query
    .trim()
    .toLowerCase()
    .replace(/^:+|:+$/g, '');
  return sections.map((s) => ({ ...s, emotes: q ? s.emotes.filter((e) => e.name.toLowerCase().includes(q)) : [...s.emotes] })).filter((s) => s.emotes.length > 0);
}

export function voiceClock(ms: number, maxMs: number = MAX_AUDIO_MS): { now: string; max: string } {
  return { now: clockOf(Math.min(ms, maxMs)), max: `/ ${clockOf(maxMs)}` };
}

export function uploadPercent(sent: number | undefined): number {
  const part = Number.isFinite(sent) ? Math.min(1, Math.max(0, sent ?? 0)) : 0;
  return Math.round(part * 100);
}

export function fitPictures(have: number, adding: number, max: number): { take: number; over: boolean } {
  const left = Math.max(0, max - have);
  return { take: Math.min(adding, left), over: adding > left };
}

export interface AttachCounts {
  pictures: number;
  video: boolean;
  voice: boolean;
}

export function attachCount({ pictures, video, voice }: AttachCounts): number {
  return pictures + (video ? 1 : 0) + (voice ? 1 : 0);
}

export type ImageState = 'empty' | 'picked' | 'uploading';

export function imageState(statuses: readonly string[]): ImageState {
  if (statuses.length === 0) return 'empty';
  return statuses.some((s) => s === 'uploading') ? 'uploading' : 'picked';
}

export type VoiceState = 'idle' | 'asking' | 'recording' | 'recorded' | 'uploading' | 'failed';

export function voiceState(phase: 'idle' | 'asking' | 'recording' | 'stopped', pending: 'uploading' | 'ready' | 'error' | null): VoiceState {
  if (phase === 'recording') return 'recording';
  if (phase === 'asking') return 'asking';
  if (phase === 'stopped') return 'recorded';
  if (pending === 'error') return 'failed';
  if (pending) return 'uploading';
  return 'idle';
}
