import { atom, type WritableAtom } from 'jotai';
import { RESET } from 'jotai/utils';

import { type VoiceCall, voiceCallAtom } from '@/infra/atoms/voice-state';
import { store } from '@/infra/store';
import { storedAtom } from '@/infra/stored-atom';
import { raiseWindow } from '@/infra/window-stack';

export const pipCallKey = (call: Pick<VoiceCall, 'server' | 'channel'>) => `${call.server}\n${call.channel}`;

export const callBarSlotAtom = atom<HTMLElement | null>(null);

export const voicePipHiddenAtom = atom<string | null>(null);

export const voicePipCollapsedAtom = storedAtom<boolean>('voice.pipCollapsed', false);

type StoredAt = WritableAtom<unknown, [unknown | typeof RESET], void>;
const places = new Map<string, StoredAt>();

export function voicePipAtAtom(user: string): StoredAt {
  let kept = places.get(user);
  if (!kept) {
    kept = storedAtom<unknown>(`voice.pipAt.${user}`, null);
    places.set(user, kept);
  }
  return kept;
}

export function hideVoicePip(): void {
  store.set(voicePipHiddenAtom, pipCallKey(store.get(voiceCallAtom)));
}

export function showVoicePip(): void {
  store.set(voicePipHiddenAtom, null);
  raiseWindow('voice');
}

export function renameCallChannel(server: string, from: string, to: string): void {
  const call = store.get(voiceCallAtom);
  if (call.server !== server || call.channel !== from) return;
  const moved = { ...call, channel: to };
  if (store.get(voicePipHiddenAtom) === pipCallKey(call)) store.set(voicePipHiddenAtom, pipCallKey(moved));
  store.set(voiceCallAtom, moved);
}

store.sub(voiceCallAtom, () => {
  if (store.get(voiceCallAtom).phase === 'idle' && store.get(voicePipHiddenAtom) !== null) store.set(voicePipHiddenAtom, null);
});
