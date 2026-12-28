import { atom } from 'jotai';

import { api, messageOf, quietly } from '@/infra/api';
import { askAgain } from '@/infra/ask-again';
import { askWhoAfresh, meAtom, nameChanged, onAccountLeft, onNameBack, onViewerChange, sameAccount, signOutOnceGone, viewerChanged, viewerSure, viewerUnsureAtom } from '@/infra/atoms/auth-atoms';
import { refaceLines } from '@/infra/atoms/chat-atoms';
import { cropPicture } from '@/infra/atoms/crop-atoms';
import { peeksAtom } from '@/infra/atoms/follow-atoms';
import type { AvatarPick } from '@/infra/avatar-pick';
import { onEvents, reconnectEvents } from '@/infra/events';
import { lastWho, tellWho } from '@/infra/last-who';
import { onLoginElsewhere } from '@/infra/login-mark';
import { isValidName } from '@/infra/names';
import { onWriterChanged } from '@/infra/page-account';
import { AVATAR_PICTURE } from '@/infra/picture';
import { store } from '@/infra/store';

export const myNameAtom = atom((get) => get(meAtom) ?? '');

export const profileForAtom = atom('');
export const profileBioAtom = atom('');
export const profileBioStatusAtom = atom('');
const profileAvatarAtom = atom<number | null | undefined>(undefined);
const profileCustomAvatarAtom = atom<number | null>(null);
export const profileAvatarStatusAtom = atom('');

export const myAvatarVersionAtom = atom((get) => {
  const name = get(myNameAtom);
  const loaded = get(profileForAtom) === name ? get(profileAvatarAtom) : undefined;
  return loaded === undefined ? (name && lastWho()?.avatar) || null : loaded;
});
export const myCustomAvatarAtom = atom((get) => (get(profileForAtom) === get(myNameAtom) ? get(profileCustomAvatarAtom) : null));

export const canEditProfileAtom = atom((get) => Boolean(get(meAtom)));

export const whyNotEditAtom = atom((get) => (get(meAtom) ? '' : 'log in as that name to edit.'));

store.sub(profileAvatarAtom, () => {
  const avatar = store.get(profileAvatarAtom);
  if (avatar !== undefined && store.get(profileForAtom) === store.get(myNameAtom)) tellWho({ avatar });
});

const loadedBioAtom = atom('');
export const profileBioDirtyAtom = atom((get) => get(profileBioAtom).trim() !== get(loadedBioAtom));
let generation = 0;
let saves = 0;
let bioAsks = 0;
let bioAnswered = 0;
const profileAgain = askAgain(
  () => void loadMyProfile(),
  () => !!store.get(meAtom) && viewerSure()
);
onViewerChange(profileAgain.stop);
onAccountLeft(() => {
  generation += 1;
  store.set(profileBioAtom, '');
  showProfileOf('');
});
store.sub(viewerUnsureAtom, () => {
  if (viewerSure()) profileAgain.returned();
});

function showProfileOf(name: string) {
  store.set(profileBioStatusAtom, '');
  store.set(profileAvatarStatusAtom, '');
  store.set(profileAvatarAtom, undefined);
  store.set(profileCustomAvatarAtom, null);
  store.set(profileForAtom, name);
  store.set(loadedBioAtom, '');
}

export async function loadMyProfile(): Promise<void> {
  const name = store.get(myNameAtom);
  const mine = ++generation;
  if (store.get(profileForAtom) !== name) {
    if (store.get(profileBioAtom).trim() === store.get(loadedBioAtom)) store.set(profileBioAtom, '');
    showProfileOf(name);
  }
  if (!isValidName(name)) return;
  const saved = saves;
  const again = profileAgain.missing();
  profileAgain.asking();
  try {
    const p = await api.user(name, quietly(again));
    if (mine !== generation) return;
    if (saved !== saves) return loadMyProfile();
    const firstFill = !store.get(loadedBioAtom) && !store.get(profileBioAtom);
    store.set(loadedBioAtom, p.bio ?? '');
    if (firstFill) store.set(profileBioAtom, store.get(loadedBioAtom));
    store.set(profileAvatarAtom, p.avatar ?? null);
    if (p.avatar != null) store.set(profileCustomAvatarAtom, p.avatar);
    if (!store.get(canEditProfileAtom)) return;
    const now = await api.avatarInUse(name, again);
    if (mine !== generation) return;
    if (saved !== saves) return loadMyProfile();
    store.set(profileAvatarAtom, now.avatar);
    store.set(profileCustomAvatarAtom, now.custom_avatar);
    profileAgain.stop();
  } catch (err) {
    if (mine === generation && store.get(myNameAtom) === name && !profileAgain.missed(err)) profileAgain.stop();
  }
}

function patchMyCard(name: string, part: { bio?: string; avatar?: number | null }) {
  const peeks = store.get(peeksAtom);
  const had = peeks[name];
  if (had) store.set(peeksAtom, { ...peeks, [name]: { ...had, card: { ...had.card, ...part } } });
}

export async function saveMyBio(): Promise<void> {
  const name = store.get(myNameAtom);
  if (!isValidName(name)) {
    store.set(profileBioStatusAtom, 'pick a name first');
    return;
  }
  const typed = store.get(profileBioAtom);
  const same = sameAccount();
  const ask = ++bioAsks;
  const says = (status: string) => {
    if (!same() || ask < bioAnswered) return;
    bioAnswered = ask;
    store.set(profileBioStatusAtom, status);
  };
  try {
    const saved = await api.saveBio(name, typed.trim());
    saves += 1;
    says('');
    patchMyCard(name, { bio: saved.bio });
    if (same() && store.get(profileForAtom) === name) {
      store.set(loadedBioAtom, saved.bio);
      if (store.get(profileBioAtom) === typed) store.set(profileBioAtom, saved.bio);
    }
  } catch (err) {
    says(`not saved: ${messageOf(err)}`);
  }
}

export function cropAvatar(file: File): Promise<Blob | null> {
  return cropPicture(file, AVATAR_PICTURE);
}

export async function saveMyAvatar(picture: Blob, onProgress?: (sent: number) => void): Promise<void> {
  const name = store.get(myNameAtom);
  if (!isValidName(name)) throw new Error('pick a name first');
  store.set(profileAvatarStatusAtom, '');
  const same = sameAccount();
  const saved = await api.saveAvatar(name, picture, onProgress);
  saves += 1;
  if (same()) {
    store.set(profileAvatarAtom, saved.avatar);
    store.set(profileCustomAvatarAtom, saved.avatar);
  }
  patchMyCard(name, { avatar: saved.avatar });
  refaceLines(name, saved.avatar);
}

export async function pickMyAvatar(pick: AvatarPick): Promise<boolean> {
  const name = store.get(myNameAtom);
  if (!isValidName(name)) return false;
  store.set(profileAvatarStatusAtom, '');
  const same = sameAccount();
  try {
    const now = await api.useAvatar(name, pick);
    saves += 1;
    if (same()) {
      store.set(profileAvatarAtom, now.avatar);
      store.set(profileCustomAvatarAtom, now.custom_avatar);
    }
    patchMyCard(name, { avatar: now.avatar });
    refaceLines(name, now.avatar);
    return true;
  } catch (err) {
    if (same()) store.set(profileAvatarStatusAtom, `not saved: ${messageOf(err)}`);
    return false;
  }
}

export function identityChanged() {
  void loadMyProfile();
  reconnectEvents();
}

function takeNewLogin() {
  const asked = askWhoAfresh();
  identityChanged();
  void asked.then(() => {
    if (store.get(meAtom)) identityChanged();
  });
}

onNameBack(identityChanged);

onWriterChanged(() => {
  void viewerChanged().then((changed) => {
    if (changed) takeNewLogin();
    else if (changed === false) reconnectEvents();
  });
});

export function followLogin() {
  onLoginElsewhere((change) => {
    const me = store.get(meAtom);
    if (change === 'out' || me === undefined) takeNewLogin();
    else if (me !== null)
      void viewerChanged().then((changed) => {
        if (changed) takeNewLogin();
      });
  });
}

onEvents((event) => {
  if (event.type === 'me' && event.name === null) void signOutOnceGone();
  if (event.type !== 'renamed' || event.name !== store.get(meAtom)) return;
  void nameChanged(event.to).then(identityChanged);
});
