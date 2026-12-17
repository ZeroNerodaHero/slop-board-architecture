import { atom } from 'jotai';

import { api, messageOf } from '@/infra/api';
import { meAtom, reloadMe } from '@/infra/atoms/auth-atoms';
import { nickAtom, reconnectChat, refaceLines } from '@/infra/atoms/chat-atoms';
import { cropPicture } from '@/infra/atoms/crop-atoms';
import type { AvatarPick } from '@/infra/avatar-pick';
import { onEvents, reconnectEvents } from '@/infra/events';
import { cleanName, isValidName } from '@/infra/names';
import { AVATAR_PICTURE } from '@/infra/picture';
import { store } from '@/infra/store';

export const myNameAtom = atom((get) => get(meAtom) ?? cleanName(get(nickAtom)));

export const profileForAtom = atom('');
export const profileBioAtom = atom('');
export const profileBioStatusAtom = atom('');
const profileAvatarAtom = atom<number | null>(null);
const profileCustomAvatarAtom = atom<number | null>(null);
export const profileAvatarStatusAtom = atom('');
const profileVerifiedAtom = atom(false);

export const myAvatarVersionAtom = atom((get) => (get(profileForAtom) === get(myNameAtom) ? get(profileAvatarAtom) : null));
export const myCustomAvatarAtom = atom((get) => (get(profileForAtom) === get(myNameAtom) ? get(profileCustomAvatarAtom) : null));

export const canEditProfileAtom = atom((get) => {
  const name = get(myNameAtom);
  if (!isValidName(name)) return false;
  return !get(profileVerifiedAtom) || get(meAtom) === name;
});

export const whyNotEditAtom = atom((get) => {
  const name = get(myNameAtom);
  if (!isValidName(name)) return 'pick a name first.';
  if (get(profileVerifiedAtom) && get(meAtom) !== name) return 'log in as that name to edit.';
  return '';
});

const loadedBioAtom = atom('');
export const profileBioDirtyAtom = atom((get) => get(profileBioAtom).trim() !== get(loadedBioAtom));
let generation = 0;

export async function loadMyProfile(): Promise<void> {
  const name = store.get(myNameAtom);
  const mine = ++generation;
  if (store.get(profileForAtom) !== name) {
    if (store.get(profileBioAtom).trim() === store.get(loadedBioAtom)) store.set(profileBioAtom, '');
    store.set(profileBioStatusAtom, '');
    store.set(profileAvatarStatusAtom, '');
    store.set(profileAvatarAtom, null);
    store.set(profileCustomAvatarAtom, null);
    store.set(profileVerifiedAtom, false);
    store.set(profileForAtom, name);
    store.set(loadedBioAtom, '');
  }
  if (!isValidName(name)) return;
  try {
    const p = await api.streamer(name);
    if (mine !== generation) return;
    store.set(loadedBioAtom, p.bio ?? '');
    if (!store.get(profileBioAtom)) store.set(profileBioAtom, store.get(loadedBioAtom));
    store.set(profileAvatarAtom, p.avatar ?? null);
    if (p.avatar != null) store.set(profileCustomAvatarAtom, p.avatar);
    store.set(profileVerifiedAtom, p.verified === true);
    if (!store.get(canEditProfileAtom)) return;
    const now = await api.avatarInUse(name);
    if (mine !== generation) return;
    store.set(profileAvatarAtom, now.avatar);
    store.set(profileCustomAvatarAtom, now.custom_avatar);
  } catch {}
}

export async function saveMyBio(): Promise<void> {
  const name = store.get(myNameAtom);
  if (!isValidName(name)) {
    store.set(profileBioStatusAtom, 'pick a name first');
    return;
  }
  store.set(profileBioStatusAtom, '');
  const typed = store.get(profileBioAtom);
  try {
    const saved = await api.saveBio(name, typed.trim());
    if (store.get(profileForAtom) === name) {
      store.set(loadedBioAtom, saved.bio);
      if (store.get(profileBioAtom) === typed) store.set(profileBioAtom, saved.bio);
    }
  } catch (err) {
    store.set(profileBioStatusAtom, `not saved: ${messageOf(err)}`);
  }
}

export function cropAvatar(file: File): Promise<Blob | null> {
  return cropPicture(file, AVATAR_PICTURE);
}

export async function saveMyAvatar(picture: Blob, onProgress?: (sent: number) => void): Promise<void> {
  const name = store.get(myNameAtom);
  if (!isValidName(name)) throw new Error('pick a name first');
  store.set(profileAvatarStatusAtom, '');
  const saved = await api.saveAvatar(name, picture, onProgress);
  store.set(profileAvatarAtom, saved.avatar);
  store.set(profileCustomAvatarAtom, saved.avatar);
  refaceLines(name, saved.avatar);
}

export async function pickMyAvatar(pick: AvatarPick): Promise<boolean> {
  const name = store.get(myNameAtom);
  if (!isValidName(name)) return false;
  store.set(profileAvatarStatusAtom, '');
  try {
    const now = await api.useAvatar(name, pick);
    store.set(profileAvatarAtom, now.avatar);
    store.set(profileCustomAvatarAtom, now.custom_avatar);
    refaceLines(name, now.avatar);
    return true;
  } catch (err) {
    store.set(profileAvatarStatusAtom, `not saved: ${messageOf(err)}`);
    return false;
  }
}

export function identityChanged(change: 'login' | 'nick') {
  void loadMyProfile();
  if (change === 'nick') reconnectChat();
  reconnectEvents();
}

onEvents((event) => {
  if (event.type !== 'renamed' || event.name !== store.get(meAtom)) return;
  void reloadMe().then(() => identityChanged('login'));
});
