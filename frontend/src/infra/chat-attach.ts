import { atom, type Atom, type PrimitiveAtom } from 'jotai';

import { api, messageOf } from '@/infra/api';
import { accountAtom, meAtom } from '@/infra/atoms/auth-atoms';
import { type ChatAudio, markPlayed, MAX_AUDIO_BYTES, peaksOf } from '@/infra/chat-audio';
import { type ChatVideo, readVideo, videoOf } from '@/infra/chat-video';
import { isHeic } from '@/infra/heic';
import { moveKeyed } from '@/infra/media-row';
import { compressChatImage } from '@/infra/picture';
import { measurePicture, type PictureSize, type PictureSizes, sizeOf } from '@/infra/picture-size';
import { store } from '@/infra/store';
import { isVpn, type UploadKind } from '@/infra/vpn';

export const MAX_CHAT_IMAGES = 10;
export const MODERATION_REJECTED = 'image rejected by moderation';
export const MODERATION_UNCHECKED = 'this picture was never checked, send it again';
const MODERATION_WORDS = 'have sex incel?';

export function wordsOf(text: string): string {
  return text === MODERATION_REJECTED ? MODERATION_WORDS : text;
}

export function isPictureRefusal(error: string): boolean {
  return error === MODERATION_REJECTED || error === MODERATION_UNCHECKED;
}

export type AttachStatus = 'uploading' | 'ready' | 'error';

export interface PendingPicture {
  key: string;
  file: File;
  previewUrl: string;
  status: AttachStatus;
  id?: string;
  size?: PictureSize;
  error?: string;
  sent?: number;
  fullAt?: number;
  sealed?: unknown;
}

export interface PendingClip {
  key: string;
  file: File;
  previewUrl: string;
  status: AttachStatus;
  video?: ChatVideo;
  sealed?: unknown;
  error?: string;
  progress: number;
}

export interface PendingVoice {
  key: string;
  blob: Blob;
  durationMs: number;
  peaks?: number[];
  previewUrl: string;
  status: AttachStatus;
  audio?: ChatAudio;
  sealed?: unknown;
  error?: string;
  progress: number;
}

export interface Attached {
  pictures: PendingPicture[];
  video: PendingClip | null;
  voice?: PendingVoice | null;
}

export interface Sealing {
  picture: (file: Blob, onProgress: (sent: number) => void, stop: AbortSignal) => Promise<unknown>;
  video: (file: File, onProgress: (sent: number) => void, gone: AbortSignal, stop: AbortSignal) => Promise<unknown>;
  voice: (blob: Blob, durationMs: number, peaks: number[] | undefined, onProgress: (sent: number) => void, stop: AbortSignal) => Promise<unknown>;
}

export async function uploadVideo(file: File, kind: UploadKind, onProgress: (sent: number) => void, gone?: AbortSignal, stop?: AbortSignal): Promise<ChatVideo> {
  await readVideo(file);
  const saved = await api.uploadChatVideo(file, kind, onProgress, gone, stop);
  return videoOf(saved) ?? { id: saved.id, poster: saved.poster };
}

export async function uploadVoice(blob: Blob, peaks: number[] | undefined, kind: UploadKind, onProgress: (sent: number) => void, stop?: AbortSignal): Promise<ChatAudio> {
  if (blob.size === 0) throw new Error('nothing was recorded');
  if (blob.size > MAX_AUDIO_BYTES) throw new Error('voice message too big. 2 mb at most');
  const saved = await api.uploadChatAudio(blob, peaks, kind, onProgress, stop);
  markPlayed(saved.id);
  const kept = peaksOf(saved.peaks);
  return kept ? { id: saved.id, duration_ms: saved.duration_ms, peaks: kept } : { id: saved.id, duration_ms: saved.duration_ms };
}

export function releaseAttached({ pictures, video, voice }: Attached) {
  for (const picture of pictures) URL.revokeObjectURL(picture.previewUrl);
  if (video) URL.revokeObjectURL(video.previewUrl);
  if (voice) URL.revokeObjectURL(voice.previewUrl);
}

export function refusedPictures<T extends Attached>(lost: T, error: string): T {
  return { ...lost, pictures: lost.pictures.map((p): PendingPicture => ({ ...p, status: 'error', error: wordsOf(error) })) };
}

export function anyAttached({ pictures, video, voice }: Attached): boolean {
  return pictures.length > 0 || video !== null || voice !== null;
}

export function settledAttached({ pictures, video, voice }: Attached): Attached {
  const settled = <T extends { status: AttachStatus }>(one: T): T => (one.status === 'uploading' ? { ...one, status: 'error' } : one);
  return { pictures: pictures.map(settled), video: video && settled(video), voice: voice ? settled(voice) : null };
}

export const attachedKeys = ({ pictures, video, voice }: Attached): string[] => [...pictures.map((p) => p.key), ...(video ? [video.key] : []), ...(voice ? [voice.key] : [])];

export function attachError({ pictures, video, voice }: Attached): string | null {
  const bad = pictures.find((p) => p.status === 'error');
  if (bad) return bad.error ?? 'that picture did not go up';
  if (video?.status === 'error') return video.error ?? 'that video did not go up';
  if (voice?.status === 'error') return voice.error ?? 'that voice message did not go up';
  return null;
}

export class Attachments {
  readonly picturesAtom: PrimitiveAtom<PendingPicture[]> = atom<PendingPicture[]>([]);
  readonly videoAtom: PrimitiveAtom<PendingClip | null> = atom<PendingClip | null>(null);
  readonly voiceAtom: PrimitiveAtom<PendingVoice | null> = atom<PendingVoice | null>(null);
  readonly readyIdsAtom: Atom<string[]>;
  readonly anyAtom: Atom<boolean>;

  private uploads = new Map<string, Promise<void>>();
  private leaving = new Map<string, () => void>();
  private runs = new Set<{ key: string; stop: AbortController }>();
  private sends = new Set<() => Attached>();
  private away = new Set<Attached>();
  private notice: (text: string) => void;
  private sealing: () => Sealing | null | Promise<Sealing | null>;
  private kind: () => UploadKind;

  constructor(kind: () => UploadKind, notice: (text: string) => void, sealing: () => Sealing | null | Promise<Sealing | null> = () => null) {
    this.kind = kind;
    this.notice = notice;
    this.sealing = sealing;
    const pictures = this.picturesAtom;
    const video = this.videoAtom;
    const voice = this.voiceAtom;
    this.readyIdsAtom = atom((get) => idsOf(get(pictures)));
    this.anyAtom = atom((get) => get(pictures).length > 0 || get(video) !== null || get(voice) !== null);
  }

  pictures(): PendingPicture[] {
    return store.get(this.picturesAtom);
  }

  video(): PendingClip | null {
    return store.get(this.videoAtom);
  }

  voice(): PendingVoice | null {
    return store.get(this.voiceAtom);
  }

  any(): boolean {
    return this.pictures().length > 0 || this.video() !== null || this.voice() !== null;
  }

  addPictures(files: File[]) {
    if (files.length === 0) return;
    const now = this.pictures();
    const left = Math.max(0, MAX_CHAT_IMAGES - now.length);
    if (files.length > left) this.notice(`${MAX_CHAT_IMAGES} pictures at most`);
    const added = files.slice(0, left).map((file): PendingPicture => ({ key: crypto.randomUUID(), file, previewUrl: URL.createObjectURL(file), status: 'uploading' }));
    if (added.length === 0) return;
    store.set(this.picturesAtom, [...now, ...added]);
    for (const picture of added) this.startUpload(picture.key);
  }

  removePicture(key: string) {
    const now = this.pictures();
    const gone = now.find((p) => p.key === key);
    if (!gone) return;
    URL.revokeObjectURL(gone.previewUrl);
    this.leave(key);
    store.set(
      this.picturesAtom,
      now.filter((p) => p.key !== key)
    );
  }

  movePicture(key: string, to: number) {
    const now = this.pictures();
    const next = moveKeyed(now, key, to);
    if (next.some((p, i) => p !== now[i])) store.set(this.picturesAtom, next);
  }

  retryPicture(key: string) {
    const picture = this.pictures().find((p) => p.key === key);
    if (!picture || picture.status !== 'error') return;
    this.patchPicture(key, { status: 'uploading', error: undefined, sent: 0, fullAt: undefined });
    this.startUpload(key);
  }

  addVideo(file: File, many = false) {
    if (this.video() || many) this.notice('one video at a time');
    if (this.video()) return;
    const clip: PendingClip = { key: crypto.randomUUID(), file, previewUrl: URL.createObjectURL(file), status: 'uploading', progress: 0 };
    store.set(this.videoAtom, clip);
    this.startVideo(clip.key);
  }

  retryVideo() {
    const clip = this.video();
    if (!clip || clip.status !== 'error') return;
    this.patchVideo(clip.key, { status: 'uploading', error: undefined, progress: 0 });
    this.startVideo(clip.key);
  }

  removeVideo() {
    const clip = this.video();
    if (!clip) return;
    URL.revokeObjectURL(clip.previewUrl);
    this.leave(clip.key);
    store.set(this.videoAtom, null);
  }

  addVoice(blob: Blob, durationMs: number, peaks?: number[]) {
    this.removeVoice();
    const voice: PendingVoice = { key: crypto.randomUUID(), blob, durationMs, peaks, previewUrl: URL.createObjectURL(blob), status: 'uploading', progress: 0 };
    store.set(this.voiceAtom, voice);
    this.startVoice(voice.key);
  }

  retryVoice() {
    const voice = this.voice();
    if (!voice || voice.status !== 'error') return;
    this.patchVoice(voice.key, { status: 'uploading', error: undefined, progress: 0 });
    this.startVoice(voice.key);
  }

  removeVoice() {
    const voice = this.voice();
    if (!voice) return;
    URL.revokeObjectURL(voice.previewUrl);
    this.leave(voice.key);
    store.set(this.voiceAtom, null);
  }

  now(): Attached {
    return { pictures: this.pictures(), video: this.video(), voice: this.voice() };
  }

  pick(keys: ReadonlySet<string>): Attached {
    const { pictures, video, voice } = this.now();
    return { pictures: pictures.filter((p) => keys.has(p.key)), video: video && keys.has(video.key) ? video : null, voice: voice && keys.has(voice.key) ? voice : null };
  }

  async settle(what: () => Attached) {
    this.sends.add(what);
    try {
      for (;;) {
        const waits = attachedKeys(what())
          .map((key) => this.uploads.get(key))
          .filter((p): p is Promise<void> => p !== undefined);
        if (waits.length === 0) return;
        await Promise.allSettled(waits);
      }
    } finally {
      this.sends.delete(what);
    }
  }

  carry(keys: ReadonlySet<string>): Attached {
    const held = this.pick(keys);
    this.away.add(held);
    this.lift(held);
    return held;
  }

  landed(held: Attached) {
    this.away.delete(held);
  }

  drop(held: Attached) {
    this.landed(held);
    this.stopRuns(attachedKeys(held));
  }

  take(): Attached {
    const taken = this.now();
    store.set(this.picturesAtom, []);
    store.set(this.videoAtom, null);
    store.set(this.voiceAtom, null);
    return taken;
  }

  lift(taken: Attached) {
    const keys = new Set(taken.pictures.map((p) => p.key));
    if (this.pictures().some((p) => keys.has(p.key)))
      store.set(
        this.picturesAtom,
        this.pictures().filter((p) => !keys.has(p.key))
      );
    if (taken.video && this.video()?.key === taken.video.key) store.set(this.videoAtom, null);
    if (taken.voice && this.voice()?.key === taken.voice.key) store.set(this.voiceAtom, null);
  }

  put(held: Attached) {
    const { pictures, video, voice } = held;
    this.landed(held);
    store.set(this.picturesAtom, pictures);
    store.set(this.videoAtom, video);
    store.set(this.voiceAtom, voice ?? null);
  }

  markPictures(error: string) {
    const words = wordsOf(error);
    store.set(
      this.picturesAtom,
      this.pictures().map((p): PendingPicture => ({ ...p, status: 'error', error: words }))
    );
  }

  dropRefused(error: string): boolean {
    const { pictures, video, voice } = this.now();
    const bad = pictures.filter((p) => p.error === error);
    for (const picture of bad) this.removePicture(picture.key);
    if (video?.error === error) this.removeVideo();
    if (voice?.error === error) this.removeVoice();
    return bad.length > 0 || video?.error === error || voice?.error === error;
  }

  clear() {
    const gone = this.take();
    releaseAttached(gone);
    for (const key of attachedKeys(gone)) {
      this.uploads.delete(key);
      this.leaving.delete(key);
    }
    this.stopRuns([...this.runs].map(({ key }) => key).filter((key) => !this.holds(key)));
  }

  private startUpload(key: string) {
    const picture = this.pictures().find((p) => p.key === key);
    if (!picture) return;
    this.choose(
      key,
      (sealing) => this.whileWanted(key, (stop) => (sealing ? this.sealPicture(key, picture.file, sealing, stop) : this.plainPicture(key, picture.file, stop))),
      (error) => this.patchPicture(key, { status: 'error', error: wordsOf(error) })
    );
  }

  private sealPicture(key: string, file: File, sealing: Sealing, stop: AbortSignal): Promise<void> {
    return sealing
      .picture(file, (sent) => this.sentPicture(key, sent), stop)
      .then(
        (sealed) => this.patchPicture(key, { status: 'ready', sealed, error: undefined, sent: 1 }),
        (err: unknown) => this.patchPicture(key, { status: 'error', error: wordsOf(messageOf(err)) })
      );
  }

  private plainPicture(key: string, file: File, stop: AbortSignal): Promise<void> {
    return compressChatImage(file)
      .then(async (blob) => {
        if (await isHeic(file)) this.showPicture(key, blob);
        const [saved, measured] = await Promise.all([api.uploadChatImage(blob, this.kind(), (sent) => this.sentPicture(key, sent), stop), measurePicture(blob)]);
        return { id: saved.id, size: sizeOf([saved.width, saved.height]) ?? measured ?? undefined };
      })
      .then(
        (saved) => this.patchPicture(key, { status: 'ready', id: saved.id, size: saved.size, error: undefined, sent: 1 }),
        (err: unknown) => (isVpn(err) && !this.heldWith(key) ? this.removePicture(key) : this.patchPicture(key, { status: 'error', error: wordsOf(messageOf(err)) }))
      );
  }

  private startVideo(key: string) {
    const clip = this.video();
    if (!clip || clip.key !== key) return;
    this.choose(
      key,
      (sealing) => this.whileWanted(key, (stop) => this.whileHeld(key, (gone) => (sealing ? this.sealVideo(key, clip, sealing, gone, stop) : this.plainVideo(key, clip, gone, stop)))),
      (error) => this.patchVideo(key, { status: 'error', error: wordsOf(error) })
    );
  }

  private sealVideo(key: string, clip: PendingClip, sealing: Sealing, gone: AbortSignal, stop: AbortSignal): Promise<void> {
    return sealing
      .video(clip.file, (progress) => this.patchVideo(key, { progress }), gone, stop)
      .then(
        (sealed) => this.patchVideo(key, { status: 'ready', sealed, progress: 1, error: undefined }),
        (err: unknown) => this.patchVideo(key, { status: 'error', error: wordsOf(messageOf(err)) })
      );
  }

  private plainVideo(key: string, clip: PendingClip, gone: AbortSignal, stop: AbortSignal): Promise<void> {
    return uploadVideo(clip.file, this.kind(), (progress) => this.patchVideo(key, { progress }), gone, stop).then(
      (video) => this.patchVideo(key, { status: 'ready', video, progress: 1, error: undefined }),
      (err: unknown) => (isVpn(err) && !this.heldWith(key) ? this.dropVideo(key) : this.patchVideo(key, { status: 'error', error: wordsOf(messageOf(err)) }))
    );
  }

  private startVoice(key: string) {
    const voice = this.voice();
    if (!voice || voice.key !== key) return;
    this.choose(
      key,
      (sealing) => this.whileWanted(key, (stop) => (sealing ? this.sealVoice(key, voice, sealing, stop) : this.plainVoice(key, voice, stop))),
      (error) => this.patchVoice(key, { status: 'error', error })
    );
  }

  private sealVoice(key: string, voice: PendingVoice, sealing: Sealing, stop: AbortSignal): Promise<void> {
    return sealing
      .voice(voice.blob, voice.durationMs, voice.peaks, (progress) => this.patchVoice(key, { progress }), stop)
      .then(
        (sealed) => this.patchVoice(key, { status: 'ready', sealed, progress: 1, error: undefined }),
        (err: unknown) => this.patchVoice(key, { status: 'error', error: messageOf(err) })
      );
  }

  private plainVoice(key: string, voice: PendingVoice, stop: AbortSignal): Promise<void> {
    return uploadVoice(voice.blob, voice.peaks, this.kind(), (progress) => this.patchVoice(key, { progress }), stop).then(
      (audio) => this.patchVoice(key, { status: 'ready', audio, progress: 1, error: undefined }),
      (err: unknown) => (isVpn(err) && !this.heldWith(key) ? this.dropVoice(key) : this.patchVoice(key, { status: 'error', error: messageOf(err) }))
    );
  }

  private choose(key: string, start: (sealing: Sealing | null) => Promise<void>, refuse: (error: string) => void) {
    try {
      const sealing = this.sealing();
      if (!(sealing instanceof Promise)) this.track(key, start(sealing));
      else
        this.track(
          key,
          sealing.then(
            (known) => (this.holds(key) ? start(known) : undefined),
            (err: unknown) => refuse(messageOf(err))
          )
        );
    } catch (err) {
      refuse(messageOf(err));
    }
  }

  private async whileWanted(key: string, run: (stop: AbortSignal) => Promise<void>): Promise<void> {
    const one = { key, stop: new AbortController() };
    this.runs.add(one);
    let who = store.get(meAtom);
    const off = store.sub(accountAtom, () => {
      if (who !== undefined && !this.isSent(key)) one.stop.abort();
      who = store.get(meAtom);
    });
    await run(one.stop.signal).finally(() => {
      off();
      this.runs.delete(one);
    });
  }

  private stopRuns(keys: string[]) {
    for (const { key, stop } of this.runs) if (keys.includes(key)) stop.abort();
  }

  private isSent(key: string): boolean {
    return [...this.sends].some((what) => attachedKeys(what()).includes(key));
  }

  private async whileHeld(key: string, run: (gone: AbortSignal) => Promise<void>): Promise<void> {
    const gone = new AbortController();
    const look = () => {
      if (!this.holds(key)) gone.abort();
    };
    const offs = [store.sub(this.videoAtom, look), store.sub(accountAtom, () => gone.abort())];
    await run(gone.signal).finally(() => offs.forEach((off) => off()));
  }

  private holds(key: string): boolean {
    return !!this.heldWith(key) || attachedKeys(this.now()).includes(key);
  }

  private dropVideo(key: string) {
    if (this.video()?.key === key) this.removeVideo();
  }

  private dropVoice(key: string) {
    if (this.voice()?.key === key) this.removeVoice();
  }

  private track(key: string, work: Promise<void>) {
    const left = new Promise<void>((leave) => this.leaving.set(key, leave));
    const run = Promise.race([work, left]).finally(() => {
      if (this.uploads.get(key) !== run) return;
      this.uploads.delete(key);
      this.leaving.delete(key);
    });
    this.uploads.set(key, run);
  }

  private leave(key: string) {
    this.leaving.get(key)?.();
    this.leaving.delete(key);
    this.uploads.delete(key);
    this.stopRuns([key]);
  }

  private heldWith(key: string): Attached | undefined {
    return [...this.away].find((held) => attachedKeys(held).includes(key));
  }

  private patchVoice(key: string, patch: Partial<PendingVoice>) {
    const held = this.heldWith(key);
    if (held?.voice) held.voice = { ...held.voice, ...patch };
    const voice = this.voice();
    if (!voice || voice.key !== key) return;
    store.set(this.voiceAtom, { ...voice, ...patch });
  }

  private pictureOf(key: string): PendingPicture | undefined {
    return (this.heldWith(key)?.pictures ?? this.pictures()).find((p) => p.key === key);
  }

  private sentPicture(key: string, sent: number) {
    const picture = this.pictureOf(key);
    if (!picture || picture.status !== 'uploading') return;
    const next = Math.max(picture.sent ?? 0, Math.min(Math.max(sent, 0), 1));
    if (next === picture.sent) return;
    this.patchPicture(key, { sent: next, fullAt: next >= 1 ? (picture.fullAt ?? Date.now()) : picture.fullAt });
  }

  private showPicture(key: string, blob: Blob) {
    const picture = this.pictureOf(key);
    if (!picture) return;
    URL.revokeObjectURL(picture.previewUrl);
    this.patchPicture(key, { previewUrl: URL.createObjectURL(blob) });
  }

  private patchPicture(key: string, patch: Partial<PendingPicture>) {
    const held = this.heldWith(key);
    if (held) held.pictures = held.pictures.map((p) => (p.key === key ? { ...p, ...patch } : p));
    const now = this.pictures();
    if (!now.some((p) => p.key === key)) return;
    store.set(
      this.picturesAtom,
      now.map((p) => (p.key === key ? { ...p, ...patch } : p))
    );
  }

  private patchVideo(key: string, patch: Partial<PendingClip>) {
    const held = this.heldWith(key);
    if (held?.video) held.video = { ...held.video, ...patch };
    const clip = this.video();
    if (!clip || clip.key !== key) return;
    store.set(this.videoAtom, { ...clip, ...patch });
  }
}

export function sizesOfPictures(pictures: PendingPicture[]): PictureSizes | undefined {
  const out: Record<string, PictureSize> = {};
  for (const p of pictures) if (p.status === 'ready' && p.id && p.size) out[p.id] = p.size;
  return Object.keys(out).length > 0 ? out : undefined;
}

export function idsOf(pictures: PendingPicture[]): string[] {
  return pictures.flatMap((p) => (p.status === 'ready' && p.id ? [p.id] : []));
}
