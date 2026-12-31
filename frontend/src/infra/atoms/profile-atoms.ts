import { atom } from 'jotai';

import { api, ApiError, messageOf, quietly, TIMED_OUT } from '@/infra/api';
import { askAgain } from '@/infra/ask-again';
import { NoAnswer } from '@/infra/ask-beside';
import { askWhoAfresh, meAtom, nameChanged, onAccountLeft, onNameBack, onViewerChange, sameAccount, signOutOnceGone, viewerChanged, viewerSure, viewerUnsureAtom } from '@/infra/atoms/auth-atoms';
import { refaceLines } from '@/infra/atoms/chat-atoms';
import { cropPicture } from '@/infra/atoms/crop-atoms';
import { peeksAtom } from '@/infra/atoms/follow-atoms';
import { startSave } from '@/infra/atoms/profile-refusals';
import { userModalOpenAtom } from '@/infra/atoms/user-modal-atoms';
import type { AvatarPick } from '@/infra/avatar-pick';
import { onEvents, reconnectEvents } from '@/infra/events';
import { lastWho, tellWho } from '@/infra/last-who';
import { onLoginElsewhere } from '@/infra/login-mark';
import { isValidName } from '@/infra/names';
import { newestOf } from '@/infra/newest';
import { askOwn, onOwnReads } from '@/infra/own-reads';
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
export const profileBioWaitsAtom = atom((get) => isValidName(get(myNameAtom)) && get(loadedBioAtom) === NO_BIO && !get(profileBioDirtyAtom));
let generation = 0;
let asking = 0;
let saves = 0;

let reading = false;
let nextRead = Promise.resolve();
export function readAgain(): Promise<void> {
  if (reading) return nextRead;
  reading = true;
  nextRead = Promise.resolve().then(() => {
    reading = false;
    return loadMyProfile();
  });
  return nextRead;
}

const newBio = () => newestOf<string>(String, readAgain);
const newAvatar = () => newestOf<number | null>(String, readAgain);
let ownBio = newBio();
let ownAvatar = newAvatar();

export const BIO_MOST = 200;
const BIO_WAIT_MS = 20_000;
export const BIO_LATE_MS = 10_000;
interface BioTurn {
  words: string;
  left: boolean;
  again: boolean;
  done: Promise<void>;
}
let bioTurn: BioTurn | null = null;
let bioRefused: string | null = null;
let bioInHand = false;
let bioTyped = false;
const nothingPicked = () => false;
let bioPicked = nothingPicked;
let bioOutdated: string | null = null;
const bioLost = new Set<string>();
let bioShown = '';
let bioTold: { why: string; words: string } | null = null;
let bioToldAgain = false;
let bioTellsAgain = true;
let bioUntold: { why: string; words: string; timer: ReturnType<typeof setTimeout> } | null = null;

const profileAgain = askAgain(
  () => void loadMyProfile(),
  () => !!store.get(meAtom) && viewerSure()
);
onViewerChange(profileAgain.stop);
onAccountLeft(() => {
  generation += 1;
  ownBio = newBio();
  ownAvatar = newAvatar();
  bioTurn = null;
  bioTyped = false;
  bioPicked = nothingPicked;
  bioShown = '';
  store.set(profileBioAtom, '');
  showProfileOf('');
});
store.sub(viewerUnsureAtom, () => {
  if (viewerSure()) profileAgain.returned();
});
store.sub(userModalOpenAtom, () => {
  bioTellsAgain = true;
});

function showProfileOf(name: string) {
  const renamed = name !== '' && store.get(profileForAtom) !== '';
  bioRefused = null;
  if (!renamed || bioIsKept()) bioIsSaved();
  store.set(profileAvatarStatusAtom, '');
  store.set(profileAvatarAtom, undefined);
  store.set(profileCustomAvatarAtom, null);
  store.set(profileForAtom, name);
  if (renamed) return;
  bioOutdated = null;
  bioLost.clear();
  store.set(loadedBioAtom, NO_BIO);
}

const DROPPED = /(?!\n)\p{Cc}|[\u00AD\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/gu;

const tidied = (words: string) =>
  words
    .replace(DROPPED, '')
    .trim()
    .split(/\s+/)
    .join(' ');

function bioArrives(bio: string) {
  const known = store.get(loadedBioAtom);
  const theirs = bioTurn !== null || !bioIsKept();
  const words = bioWords();
  const same = tidied(words) === tidied(bio);
  const landed = !bioTurn && bioLost.delete(tidied(bio));
  if (!bioTurn && same && !bioInHand) bioLost.clear();
  const fresh = known === NO_BIO || known.bio !== bio;
  if (same && (landed || !bioInHand)) store.set(loadedBioAtom, { bio, sent: words });
  else if (fresh) store.set(loadedBioAtom, { bio, sent: bio });
  if (theirs) {
    if (!bioTurn && bioIsKept()) bioIsSaved();
    return;
  }
  if (!fresh) return;
  const stays = bioInHand && (bioTyped || bioPicked());
  bioOutdated = stays ? store.get(profileBioAtom) : null;
  if (!stays) store.set(profileBioAtom, bio);
}

export async function loadMyProfile(): Promise<void> {
  const name = store.get(myNameAtom);
  const mine = ++generation;
  if (store.get(profileForAtom) !== name) showProfileOf(name);
  if (!isValidName(name)) return;
  const saved = saves;
  const again = profileAgain.missing();
  profileAgain.asking();
  asking = mine;
  const hearCard = askOwn(name);
  try {
    const p = await api.user(name, quietly(again));
    if (mine !== generation) return;
    asking = 0;
    if (saved !== saves) return loadMyProfile();
    hearCard({ ...p, bio: p.bio ?? '', avatar: p.avatar ?? null });
    if (reading) return;
    tellMyBio();
    if (mine !== generation || !store.get(canEditProfileAtom)) return;
    const hearInUse = askOwn(name);
    const now = await api.avatarInUse(name, again);
    if (mine !== generation) return;
    if (saved !== saves) return loadMyProfile();
    hearInUse({ avatar: now.avatar, rev: now.rev });
    if (mine !== generation) return;
    store.set(profileCustomAvatarAtom, now.custom_avatar);
    profileAgain.stop();
  } catch (err) {
    if (mine === generation) {
      asking = 0;
      tellMyBio();
    }
    if (mine === generation && store.get(myNameAtom) === name && !profileAgain.missed(err)) profileAgain.stop();
  }
}

export function lookAtMyBio() {
  if (asking !== generation) void loadMyProfile();
}

function patchMyCard(name: string, part: { bio?: string; avatar?: number | null }) {
  const peeks = store.get(peeksAtom);
  const had = peeks[name];
  const news = (Object.keys(part) as (keyof typeof part)[]).some((key) => part[key] !== had?.card[key]);
  if (had && news) store.set(peeksAtom, { ...peeks, [name]: { ...had, card: { ...had.card, ...part } } });
}

function showAvatar(name: string, avatar: number | null) {
  patchMyCard(name, { avatar });
  if (store.get(profileForAtom) !== name || store.get(profileAvatarAtom) === avatar) return;
  const changed = store.get(profileAvatarAtom) !== undefined;
  store.set(profileAvatarAtom, avatar);
  if (avatar !== null) store.set(profileCustomAvatarAtom, avatar);
  if (changed) refaceLines(name, avatar);
}

onOwnReads((name, _what, early) => {
  if (store.get(meAtom) !== name) return null;
  const [bios, avatars] = [ownBio, ownAvatar];
  const [hearBio, hearAvatar] = [bios.ask(early), avatars.ask(early)];
  return ({ bio, avatar, rev }) => {
    if (bios !== ownBio || store.get(meAtom) !== name) return;
    if (bio !== undefined) {
      if (hearBio(bio, rev) && store.get(profileForAtom) === name) bioArrives(bio);
      patchMyCard(name, { bio: bios.now() });
    }
    if (avatar !== undefined) {
      hearAvatar(avatar, rev);
      showAvatar(name, avatars.now() ?? null);
    }
  };
});

const bioWords = () => store.get(profileBioAtom).trim();

function takeUntold() {
  const untold = bioUntold;
  clearTimeout(untold?.timer);
  bioUntold = null;
  return untold !== null && untold.words === bioWords() && !bioTurn && !bioIsKept() ? untold : null;
}

function tellMyBio() {
  const untold = takeUntold();
  if (!untold) return;
  bioToldAgain = true;
  store.set(profileBioStatusAtom, untold.why);
  store.set(profileBioNoticeAtom, untold.why);
}

function bioIsSaved() {
  takeUntold();
  bioTold = null;
  bioToldAgain = false;
  store.set(profileBioStatusAtom, '');
  store.set(profileBioNoticeAtom, '');
}

function bioIsRefused(why: string, words: string, left: boolean) {
  takeUntold();
  store.set(profileBioStatusAtom, why);
  bioShown = words;
  bioToldAgain = false;
  const news = bioTold === null || bioTold.why !== why || (left && bioTold.words !== words);
  if (news || store.get(profileBioNoticeAtom)) store.set(profileBioNoticeAtom, why);
}

export function closeBioNotice() {
  const why = store.get(profileBioNoticeAtom);
  if (!why) return;
  bioTold = bioToldAgain ? null : { why, words: bioShown };
  bioToldAgain = false;
  store.set(profileBioNoticeAtom, '');
}

const inOneLine = (words: string) => words.replace(/[\r\n]+/g, ' ');

export function bioInOneLine(words: string, caret: number): { words: string; caret: number } {
  return { words: inOneLine(words), caret: inOneLine(words.slice(0, caret)).length };
}

export function typeMyBio(value: string) {
  store.set(profileBioAtom, inOneLine(value));
  bioRefused = null;
  bioTyped = true;
  bioOutdated = null;
  if (bioTurn) bioTurn.left = false;
}

export function openMyBio() {
  const opened = bioTellsAgain;
  bioTellsAgain = false;
  bioRefused = null;
  if (store.get(profileBioNoticeAtom)) {
    bioToldAgain = true;
    return;
  }
  bioTold = null;
  if (!opened || bioTurn || bioIsKept()) return;
  const why = store.get(profileBioStatusAtom);
  if (!why) return;
  store.set(profileBioStatusAtom, '');
  bioUntold = { why, words: bioWords(), timer: setTimeout(tellMyBio, BIO_LATE_MS) };
}

export function reopenMyBio() {
  bioRefused = null;
  if (!store.get(profileBioNoticeAtom)) bioTold = null;
}

export function closeMyBio() {
  if (!bioUntold) return;
  bioTellsAgain = true;
  const untold = takeUntold();
  if (untold) store.set(profileBioStatusAtom, untold.why);
}

const bioIsKept = () => bioLost.size === 0 && (!store.get(profileBioDirtyAtom) || store.get(profileBioAtom) === bioOutdated);

function showSavedBio() {
  if (!bioInHand && bioIsKept()) store.set(profileBioAtom, store.get(loadedBioAtom).bio);
}

export function takeNewerBio() {
  if (bioOutdated === null || bioTyped || bioPicked()) return;
  store.set(profileBioAtom, store.get(loadedBioAtom).bio);
  bioOutdated = null;
}

export function holdMyBio(picked = nothingPicked) {
  bioInHand = true;
  bioTyped = false;
  bioPicked = picked;
  takeNewerBio();
}

export function letGoOfMyBio() {
  bioInHand = false;
  showSavedBio();
  bioOutdated = null;
}

export function undoMyBio() {
  store.set(profileBioAtom, bioTurn ? bioTurn.words : store.get(loadedBioAtom).bio);
  bioTyped = false;
  bioOutdated = null;
  bioRefused = null;
  if (bioTurn) {
    bioTurn.again = true;
    return;
  }
  bioLost.clear();
  bioIsSaved();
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
    bioTurn.words = bioWords();
    bioTurn.again = true;
    bioTurn.left ||= left;
    return bioTurn.done;
  }
  if (!isValidName(store.get(myNameAtom))) {
    bioRefused = bioWords();
    bioIsRefused('pick a name first', bioWords(), left);
    return Promise.resolve();
  }
  const turn: BioTurn = { words: bioWords(), left, again: false, done: Promise.resolve() };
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
    const out = ownBio.send();
    try {
      const { bio, rev } = await api.saveBio(name, words, BIO_WAIT_MS);
      saves += 1;
      const newest = out.landed(bio, rev) ? bio : (ownBio.now() ?? bio);
      patchMyCard(name, { bio: newest });
      if (same()) {
        bioLost.clear();
        store.set(loadedBioAtom, { bio: newest, sent: words });
      }
    } catch (err) {
      why = `not saved: ${messageOf(lateAnswer(err))}`;
      const mayHaveLanded = !(err instanceof ApiError) || err.status >= 500;
      if (same() && mayHaveLanded) {
        saves += 1;
        out.lost();
        bioLost.add(tidied(words));
      }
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
  const out = ownAvatar.send();
  const saved = await api.saveAvatar(name, picture, onProgress);
  saves += 1;
  if (!out.landed(saved.avatar, saved.rev)) return;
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
  const out = ownAvatar.send();
  try {
    const now = await api.useAvatar(name, pick);
    saves += 1;
    if (same()) turn.saved();
    if (!out.landed(now.avatar, now.rev)) return true;
    if (same()) {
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
