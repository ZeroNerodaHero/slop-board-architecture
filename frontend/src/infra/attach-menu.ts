import { clockOf, MAX_AUDIO_MS } from './chat-audio.ts';
import type { EmoteSection } from './emote-text.ts';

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

export const EMOTE_DESKTOP_COLUMNS = 7;
export const EMOTE_PHONE_COLUMNS = 8;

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

export function emoteColumns(phone: boolean): number {
  return phone ? EMOTE_PHONE_COLUMNS : EMOTE_DESKTOP_COLUMNS;
}

export function filterSections(sections: readonly EmoteSection[], query: string): EmoteSection[] {
  const q = query
    .trim()
    .toLowerCase()
    .replace(/^:+|:+$/g, '');
  if (!q) return sections.map((s) => ({ group: s.group, emotes: [...s.emotes] }));
  return sections.map((s) => ({ group: s.group, emotes: s.emotes.filter((e) => e.name.toLowerCase().includes(q)) })).filter((s) => s.emotes.length > 0);
}

export function primaryFirst(sections: readonly EmoteSection[], current: string | null | undefined, primary: string | null | undefined): EmoteSection[] {
  const rank = (group: string) => (current && group === current ? 0 : primary && group === primary ? 1 : 2);
  return [...sections].sort((a, b) => rank(a.group) - rank(b.group));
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
