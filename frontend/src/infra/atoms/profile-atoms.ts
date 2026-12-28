import { atom } from 'jotai';

import { api, ApiError, messageOf, quietly, TIMED_OUT } from '@/infra/api';
import { askAgain } from '@/infra/ask-again';
import { NoAnswer } from '@/infra/ask-beside';
import { askWhoAfresh, meAtom, nameChanged, onAccountLeft, onNameBack, onViewerChange, sameAccount, signOutOnceGone, viewerChanged, viewerSure, viewerUnsureAtom } from '@/infra/atoms/auth-atoms';
import { refaceLines } from '@/infra/atoms/chat-atoms';
import { cropPicture } from '@/infra/atoms/crop-atoms';
import { peeksAtom } from '@/infra/atoms/follow-atoms';
import { startSave } from '@/infra/atoms/profile-refusals';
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
export const profileBioNoticeAtom = atom('');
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

const NO_BIO = { bio: '', sent: '' };
const loadedBioAtom = atom(NO_BIO);
export const profileBioDirtyAtom = atom((get) => {
  const words = get(profileBioAtom).trim();
  const { bio, sent } = get(loadedBioAtom);
  return words !== bio && words !== sent;
});
let generation = 0;
let saves = 0;

const BIO_WAIT_MS = 20_000;
interface BioTurn {
  left: boolean;
  again: boolean;
  done: Promise<void>;
}
let bioTurn: BioTurn | null = null;
let bioRefused: string | null = null;
let bioUnsure = false;
let bioInHand = false;
let bioShown = '';
let bioTold: { why: string; words: string } | null = null;

const profileAgain = askAgain(
  () => void loadMyProfile(),
  () => !!store.get(meAtom) && viewerSure()
);
onViewerChange(profileAgain.stop);
onAccountLeft(() => {
  generation += 1;
  bioTurn = null;
  store.set(profileBioAtom, '');
  showProfileOf('');
});
store.sub(viewerUnsureAtom, () => {
  if (viewerSure()) profileAgain.returned();
});

function showProfileOf(name: string) {
  bioRefused = null;
  bioUnsure = false;
  bioIsSaved();
  store.set(profileAvatarStatusAtom, '');
  store.set(profileAvatarAtom, undefined);
  store.set(profileCustomAvatarAtom, null);
  store.set(profileForAtom, name);
  store.set(loadedBioAtom, NO_BIO);
}

export async function loadMyProfile(): Promise<void> {
  const name = store.get(myNameAtom);
  const mine = ++generation;
  if (store.get(profileForAtom) !== name) {
    if (!store.get(profileBioDirtyAtom)) store.set(profileBioAtom, '');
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
    const had = store.get(loadedBioAtom).bio;
    const bio = p.bio ?? '';
    const firstFill = !had && !store.get(profileBioAtom);
    if (bio !== had) store.set(loadedBioAtom, { bio, sent: bio });
    if (firstFill) store.set(profileBioAtom, bio);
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

const bioWords = () => store.get(profileBioAtom).trim();

function bioIsSaved() {
  bioTold = null;
  store.set(profileBioStatusAtom, '');
  store.set(profileBioNoticeAtom, '');
}

function bioIsRefused(why: string, words: string, left: boolean) {
  store.set(profileBioStatusAtom, why);
  bioShown = words;
  const news = bioTold === null || bioTold.why !== why || (left && bioTold.words !== words);
  if (news || store.get(profileBioNoticeAtom)) store.set(profileBioNoticeAtom, why);
}

export function closeBioNotice() {
  const why = store.get(profileBioNoticeAtom);
  if (!why) return;
  bioTold = { why, words: bioShown };
  store.set(profileBioNoticeAtom, '');
}

const inOneLine = (words: string) => words.replace(/[\r\n]+/g, ' ');

export function bioInOneLine(words: string, caret: number): { words: string; caret: number } {
  return { words: inOneLine(words), caret: inOneLine(words.slice(0, caret)).length };
}

export function typeMyBio(value: string) {
  store.set(profileBioAtom, inOneLine(value));
  bioRefused = null;
  if (bioTurn) bioTurn.left = false;
}

export function openMyBio() {
  bioRefused = null;
  if (!store.get(profileBioNoticeAtom)) bioTold = null;
}

const bioIsKept = () => !bioUnsure && !store.get(profileBioDirtyAtom);

function showSavedBio() {
  if (!bioInHand && bioIsKept()) store.set(profileBioAtom, store.get(loadedBioAtom).bio);
}

export function holdMyBio() {
  bioInHand = true;
}

export function letGoOfMyBio() {
  bioInHand = false;
  showSavedBio();
}

export const myBioWaits = (): boolean => bioTurn !== null || bioRefused === bioWords();

export function keepMyBio(left: boolean) {
  if (!store.get(canEditProfileAtom)) return;
  if (!bioTurn && bioIsKept()) return bioIsSaved();
  const words = bioWords();
  const untold = left && bioTold !== null && bioTold.words !== words;
  if (!bioTurn && words === bioRefused && !untold) return;
  void saveMyBio(left);
}

export function saveMyBio(left = false): Promise<void> {
  if (bioTurn) {
    bioTurn.again = true;
    bioTurn.left ||= left;
    return bioTurn.done;
  }
  if (!isValidName(store.get(myNameAtom))) {
    bioRefused = bioWords();
    bioIsRefused('pick a name first', bioWords(), left);
    return Promise.resolve();
  }
  const turn: BioTurn = { left, again: false, done: Promise.resolve() };
  bioTurn = turn;
  turn.done = sendMyBio(turn);
  return turn.done;
}

const lateAnswer = (err: unknown) => (err instanceof Error && TIMED_OUT.includes(err.name) ? new NoAnswer() : err);

async function sendMyBio(turn: BioTurn): Promise<void> {
  const same = sameAccount();
  while (bioTurn === turn) {
    turn.again = false;
    const name = store.get(myNameAtom);
    const words = bioWords();
    let why = '';
    try {
      const { bio } = await api.saveBio(name, words, BIO_WAIT_MS);
      saves += 1;
      if (same()) bioUnsure = false;
      patchMyCard(name, { bio });
      if (same() && store.get(profileForAtom) === name) store.set(loadedBioAtom, { bio, sent: words });
    } catch (err) {
      why = `not saved: ${messageOf(lateAnswer(err))}`;
      if (same() && !(err instanceof ApiError)) bioUnsure = true;
    }
    if (bioTurn !== turn) return;
    const next = same() && turn.again && bioWords() !== words && !bioIsKept();
    if (!next) bioTurn = null;
    if (!same()) return;
    bioRefused = why ? words : null;
    if (why && !bioIsKept()) bioIsRefused(why, words, turn.left && !next);
    else bioIsSaved();
    showSavedBio();
  }
}

export function cropAvatar(file: File): Promise<Blob | null> {
  return cropPicture(file, AVATAR_PICTURE);
}

export function clearAvatarStatus() {
  store.set(profileAvatarStatusAtom, '');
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
  const turn = startSave('picture');
  try {
    const now = await api.useAvatar(name, pick);
    saves += 1;
    if (same()) {
      turn.saved();
      store.set(profileAvatarAtom, now.avatar);
      store.set(profileCustomAvatarAtom, now.custom_avatar);
    }
    patchMyCard(name, { avatar: now.avatar });
    refaceLines(name, now.avatar);
    return true;
  } catch (err) {
    if (!same()) return false;
    if (!turn.refused()) return true;
    store.set(profileAvatarStatusAtom, `not saved: ${messageOf(err)}`);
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
