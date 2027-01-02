import { atom } from 'jotai';

import { dropAllKept, guestKept, keepOnlyOf, markLeaving } from '@/infra/about-kept';
import { api, ApiError, type MeInfo, messageOf, type OAuthProvider } from '@/infra/api';
import { renameFailed, tidyNames } from '@/infra/failed-lines';
import { lastLogin, loginChangedSince, tellLogin } from '@/infra/login-mark';
import { pageShows, tellWriterChanged } from '@/infra/page-account';
import { dropReloadWords, giveBackWords } from '@/infra/reload-words';
import { retryDelay } from '@/infra/rt/wire';
import { sessionGoneWith } from '@/infra/session-check';
import { finishWipe, wipe as wipeShield } from '@/infra/shield/db';
import { clearLeft, clearNow, markPress, pressFailed } from '@/infra/shield/leave-mark';
import { store } from '@/infra/store';

export const meAtom = atom<string | null | undefined>(undefined);
export const myIdAtom = atom<string | null>(null);
export const renamedAtAtom = atom<string | null>(null);
export const hasPasswordAtom = atom(true);
export const heldNamesAtom = atom<string[]>([]);
export const oauthVerifiedAtom = atom(false);
export const viewerUnsureAtom = atom(false);
export const accountAtom = atom(0);

let lastShown: string | null | undefined;
const shownName = () => {
  const me = store.get(meAtom);
  if (me !== undefined) lastShown = me;
  return lastShown;
};
store.sub(meAtom, shownName);
pageShows(shownName);

let named = store.get(meAtom);
let viewer = { name: named, login: lastLogin() };
let known: { name: string; id: string } | null = null;
let idLogin: string | null = null;

export const idOfThisLogin = (): string | null => (idLogin === lastLogin() ? store.get(myIdAtom) : null);

export const loginAnswered = (): boolean => idLogin === lastLogin();

store.sub(meAtom, () => {
  const now = store.get(meAtom);
  if (now === named) return;
  named = now;
  if (viewer.name === undefined && viewer.login === lastLogin()) viewer.name = now;
  else viewer = { name: now, login: lastLogin() };
  store.set(accountAtom, store.get(accountAtom) + 1);
  tidyNames();
  store.set(passwordStatusAtom, '');
});

type OwnRename = (was: string, now: string) => void;
const ownRenames = new Set<OwnRename>();

export function onOwnRename(run: OwnRename): () => void {
  ownRenames.add(run);
  return () => ownRenames.delete(run);
}

function takeName(name: string) {
  const was = store.get(meAtom);
  if (!was || was === name) return;
  renameFailed(was, name);
  if (known?.name === was) known = { ...known, name };
  named = name;
  viewer.name = name;
  store.set(meAtom, name);
  for (const run of ownRenames) run(was, name);
}

const whenNobody = new Set<() => void>();
let nobodySaid = false;

export const surelyNobody = (): boolean => nobodySaid && store.get(meAtom) === null;

export function onNobody(run: () => void): () => void {
  whenNobody.add(run);
  if (surelyNobody()) run();
  return () => whenNobody.delete(run);
}

function nobodyHere() {
  nobodySaid = true;
  guestKept();
  for (const run of whenNobody) run();
}

function setMeInfo(r: MeInfo) {
  known = r.id && r.name ? { name: r.name, id: r.id } : null;
  nobodySaid = false;
  if (r.id) keepOnlyOf(r.id);
  else nobodyHere();
  giveBackWords(r.id, r.name);
  clearLeft(!!r.id, leaving !== null);
  finishWipe().catch(() => undefined);
  idLogin = lastLogin();
  store.set(myIdAtom, r.id ?? null);
  store.set(renamedAtAtom, r.renamed_at ?? null);
  store.set(hasPasswordAtom, r.has_password !== false);
  store.set(heldNamesAtom, r.held ?? []);
  store.set(oauthVerifiedAtom, r.oauth_verified === true);
}
export const authBusyAtom = atom(false);
export const authErrorAtom = atom('');

const WHO_WAIT_MS = 10_000;
const LEAVE_TRIES = 4;
const LAST_SAVES_MS = 5_000;

let asked: Promise<void> | null = null;
let turn = 0;
let asks = 0;
let outdated = 0;
let doubts = 0;

declare global {
  interface Window {
    __bootMe?: Promise<Response>;
  }
}

const ASK_TRIES = 10;
const ASK_GAP_MS = 2_000;
const MISSES_ON_RETURN = 3;
const LONGEST_REFUSAL_S = 3600;

let misses = 0;
let nameTold = false;
let notBefore = 0;
let nextAsk: { at: number; timer: ReturnType<typeof setTimeout> } | null = null;

function dropNextAsk() {
  clearTimeout(nextAsk?.timer);
  nextAsk = null;
}

function askAt(at: number) {
  if (nextAsk && nextAsk.at <= at) return;
  dropNextAsk();
  const ask = () => {
    nextAsk = null;
    void loadMe();
  };
  nextAsk = { at, timer: setTimeout(ask, Math.max(0, at - Date.now())) };
}

function forgetMisses() {
  dropNextAsk();
  misses = 0;
  nameTold = false;
}

export const mayRecover = (err: unknown): boolean => !(err instanceof ApiError) || err.status === 429 || err.status >= 500;

export function refusedForMs(err: unknown): number {
  const data = err instanceof ApiError ? err.data : null;
  const secs = data && typeof data === 'object' && 'retry_after' in data ? Number(data.retry_after) : 0;
  return secs > 0 ? Math.min(secs, LONGEST_REFUSAL_S) * 1000 : 0;
}

function missed(err: unknown) {
  if (!mayRecover(err)) {
    forgetMisses();
    return;
  }
  misses += 1;
  const refused = refusedForMs(err);
  notBefore = Date.now() + Math.max(ASK_GAP_MS, refused);
  if (misses < ASK_TRIES) askAt(Date.now() + refused + retryDelay(misses, Math.random));
}

export function askOnReturn() {
  const returned = () => {
    if (misses === 0 || document.visibilityState !== 'visible') return;
    misses = Math.min(misses, MISSES_ON_RETURN);
    if (!asked) askAt(Math.max(Date.now(), notBefore));
  };
  for (const type of ['online', 'focus', 'pageshow']) window.addEventListener(type, returned);
  document.addEventListener('visibilitychange', returned);
}

const nameBack = new Set<() => void>();

export function onNameBack(run: () => void): () => void {
  nameBack.add(run);
  return () => nameBack.delete(run);
}

function askMe(givenUp: AbortSignal): Promise<MeInfo> {
  if (misses > 0) return api.meAgain(givenUp);
  const boot = window.__bootMe;
  delete window.__bootMe;
  return boot && !loginChangedSince(performance.timeOrigin) ? api.meAsked(boot) : api.me();
}

export function loadMe(): Promise<void> {
  if (!asked) {
    dropNextAsk();
    const from = turn;
    const login = lastLogin();
    const order = ++asks;
    const again = misses > 0;
    const giveUp = new AbortController();
    let late = false;
    const renamedSince = () => asked === mine && order <= outdated;
    const miss = (err: unknown) => {
      if (from !== turn || asked !== mine) return;
      if (renamedSince()) return forgetMisses();
      const answeredMeanwhile = again && misses === 0;
      if (answeredMeanwhile && mayRecover(err)) return;
      if (!late && !(nameTold && mayRecover(err))) store.set(meAtom, null);
      asked = null;
      missed(err);
    };
    let limit: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<void>((done) => {
      limit = setTimeout(() => {
        late = true;
        miss(null);
        giveUp.abort();
        done();
      }, WHO_WAIT_MS);
    });
    const answered = askMe(giveUp.signal)
      .then((r) => {
        const shown = store.get(meAtom);
        if (from !== turn) return;
        if (renamedSince()) return forgetMisses();
        if (late ? order <= outdated || login !== lastLogin() : asked !== mine && shown !== undefined) return;
        if (shown === null && login !== lastLogin()) {
          asked = null;
          return loadMe();
        }
        const back = misses > 0 && r.name !== null;
        const renamed = r.name !== null && known !== null && known.name === shown && known.id === r.id;
        setMeInfo(r);
        outdated = Math.max(outdated, order);
        if (renamed && r.name) takeName(r.name);
        else store.set(meAtom, r.name);
        forgetMisses();
        if (back) for (const run of nameBack) run();
      })
      .catch(miss)
      .finally(() => clearTimeout(limit));
    const mine: Promise<void> = Promise.race([answered, waited]);
    asked = mine;
  }
  return asked;
}

function clearMe(name: null | undefined) {
  dropReloadWords();
  turn += 1;
  asked = null;
  known = null;
  forgetMisses();
  store.set(meAtom, name);
  store.set(myIdAtom, null);
  store.set(renamedAtAtom, null);
  store.set(heldNamesAtom, []);
  store.set(oauthVerifiedAtom, false);
  store.set(viewerUnsureAtom, false);
}

export function forgetMe() {
  nobodyHere();
  void wipeShield();
  clearMe(null);
}

export function askWhoAfresh(): Promise<void> {
  void wipeShield(store.get(myIdAtom) ?? '');
  clearMe(store.get(meAtom) === null ? null : undefined);
  return loadMe();
}

export async function sessionGone(): Promise<boolean> {
  const from = turn;
  const login = lastLogin();
  const gone = await sessionGoneWith(() => api.me(), (err) => (err instanceof ApiError ? err.status : null));
  return gone && from === turn && login === lastLogin();
}

export async function signOutIfGone(): Promise<boolean> {
  const who = store.get(meAtom);
  if (!who) return false;
  const gone = (await sessionGone()) && store.get(meAtom) === who;
  if (gone) forgetMe();
  return gone;
}

let endAsks = 0;

export async function signOutOnceGone(): Promise<void> {
  const from = turn;
  const login = lastLogin();
  const mine = ++endAsks;
  const overtaken = () => !store.get(meAtom) || from !== turn || login !== lastLogin() || mine !== endAsks;
  for (let failures = 0; ; ) {
    if (leaving) await leaving.done.catch(() => false);
    if (overtaken()) return;
    const gone = await saysNobody();
    if (overtaken()) return;
    if (leaving) continue;
    if (gone) forgetMe();
    if (gone !== null) return;
    failures += 1;
    await new Promise((done) => setTimeout(done, retryDelay(failures, Math.random)));
  }
}

export function loginRefused(err: unknown): void {
  if (err instanceof ApiError && err.status === 401) void signOutOnceGone();
}

export async function sameViewer(): Promise<boolean | null> {
  if (store.get(meAtom) === undefined) await loadMe();
  const name = store.get(meAtom);
  const now = await api.me(WHO_WAIT_MS).catch((err: unknown) => (err instanceof ApiError && err.status === 401 ? { id: null, name: null } : undefined));
  if (now === undefined || name === undefined || store.get(meAtom) !== name) return null;
  if (!now.id || !now.name || known?.name !== name) return now.name === name;
  if (now.id !== known.id) return false;
  if (now.name !== name)
    void nameChanged(now.name).then(() => {
      for (const run of nameBack) run();
    });
  return true;
}

export const viewerSure = (): boolean => !store.get(viewerUnsureAtom);

export function untilViewerSure(): Promise<void> {
  if (viewerSure()) return Promise.resolve();
  return new Promise((done) => {
    const stop = store.sub(viewerUnsureAtom, () => {
      if (!viewerSure()) return;
      stop();
      done();
    });
  });
}

export function onViewerChange(then: (was: string | null) => void): () => void {
  let now = store.get(meAtom);
  return store.sub(meAtom, () => {
    const was = now;
    now = store.get(meAtom);
    if (was !== undefined && was !== now) then(was);
  });
}

export function onAccountLeft(then: () => void): () => void {
  let was = store.get(meAtom);
  return store.sub(accountAtom, () => {
    const left = typeof was === 'string';
    was = store.get(meAtom);
    if (left) then();
  });
}

let accountsLeft = 0;
onAccountLeft(() => {
  accountsLeft += 1;
  clearRenameStatus();
  store.set(renameBusyAtom, false);
  store.set(passwordBusyAtom, false);
});

export const visitNow = (): number => accountsLeft;

export function sameAccount(): () => boolean {
  const left = accountsLeft;
  return () => accountsLeft === left;
}

export const viewerIs = (name: string | null | undefined): boolean => name !== undefined && store.get(meAtom) === name && !store.get(viewerUnsureAtom);

export function sameViewerLater(): () => Promise<boolean> {
  const then = viewer;
  const login = lastLogin();
  return async () => {
    if (viewer !== then && viewer.name === undefined) await loadMe();
    const loginElsewhere = lastLogin() !== login && lastLogin() !== viewer.login;
    if (typeof viewer.name !== 'string' && loginElsewhere) return false;
    return viewer === then || (then.name !== undefined && viewer.name === then.name);
  };
}

export async function viewerChanged(): Promise<boolean | null> {
  const from = turn;
  const doubt = ++doubts;
  store.set(viewerUnsureAtom, true);
  for (let failures = 1; ; failures++) {
    const same = await sameViewer();
    if (from !== turn || doubt !== doubts) return null;
    if (same) store.set(viewerUnsureAtom, false);
    if (same !== null) return !same;
    await new Promise((done) => setTimeout(done, retryDelay(failures, Math.random)));
  }
}

export function reloadMe(): Promise<void> {
  asked = null;
  nameTold = false;
  outdated = asks;
  return loadMe();
}

export function nameChanged(name: string): Promise<void> {
  takeName(name);
  const answer = reloadMe();
  nameTold = true;
  return answer;
}

async function fillMeInfo(): Promise<void> {
  const from = turn;
  try {
    const r = await api.me();
    if (from === turn) setMeInfo(r);
  } catch {
  }
}

export async function whoIsLoggedIn(timeoutMs: number): Promise<MeInfo> {
  for (;;) {
    const from = turn;
    const login = lastLogin();
    const r = await api.me(timeoutMs);
    if (login !== lastLogin()) continue;
    if (from !== turn) return r;
    if (r.name === store.get(meAtom)) setMeInfo(r);
    else if (r.id === null || r.id !== store.get(myIdAtom)) tellWriterChanged();
    return r;
  }
}

export function newLogin(): Promise<void> {
  tellLogin('in');
  return reloadMe();
}

function signedIn(name: string) {
  tellLogin('in');
  turn += 1;
  known = null;
  forgetMisses();
  store.set(meAtom, name);
  store.set(viewerUnsureAtom, false);
  void fillMeInfo();
}

async function attempt(call: () => Promise<{ name: string }>): Promise<boolean> {
  store.set(authBusyAtom, true);
  store.set(authErrorAtom, '');
  try {
    const r = await call();
    signedIn(r.name);
    return true;
  } catch (err) {
    store.set(authErrorAtom, messageOf(err));
    return false;
  } finally {
    store.set(authBusyAtom, false);
  }
}

export function login(name: string, password: string, turnstileToken?: string): Promise<boolean> {
  return attempt(() => api.login(name.trim().toLowerCase(), password, turnstileToken));
}

export function signup(name: string, password: string, turnstileToken?: string): Promise<boolean> {
  return attempt(() => api.signup(name.trim().toLowerCase(), password, turnstileToken));
}

export async function register(name: string, password: string, turnstileToken?: string): Promise<'ok' | 'taken' | 'failed'> {
  store.set(authBusyAtom, true);
  store.set(authErrorAtom, '');
  try {
    const r = await api.signup(name.trim().toLowerCase(), password, turnstileToken);
    signedIn(r.name);
    return 'ok';
  } catch (err) {
    if (err instanceof ApiError && err.status === 409) return 'taken';
    store.set(authErrorAtom, messageOf(err));
    return 'failed';
  } finally {
    store.set(authBusyAtom, false);
  }
}

let leaving: { all: boolean; done: Promise<boolean> } | null = null;
let leaves = 0;
type Leaving = () => void | Promise<void>;
const beforeLeaving = new Set<Leaving>();

export function onLeaving(run: Leaving): () => void {
  beforeLeaving.add(run);
  return () => beforeLeaving.delete(run);
}

const saysNobody = (): Promise<boolean | null> =>
  api.me(WHO_WAIT_MS).then(
    (r) => r.name === null,
    (err: unknown) => (err instanceof ApiError && err.status === 401 ? true : null)
  );

function savedOrGone(saves: Promise<void>[]): Promise<void> {
  return new Promise((done) => {
    const go = () => {
      clearTimeout(limit);
      window.removeEventListener('pagehide', go);
      document.removeEventListener('visibilitychange', hidden);
      done();
    };
    const hidden = () => {
      if (document.visibilityState === 'hidden') go();
    };
    const limit = setTimeout(go, LAST_SAVES_MS);
    window.addEventListener('pagehide', go);
    document.addEventListener('visibilitychange', hidden);
    void Promise.allSettled(saves).then(go);
  });
}

async function askedToLeave(ask: (timeoutMs: number) => Promise<unknown>, saves: Promise<void>[]): Promise<boolean> {
  const from = turn;
  const login = lastLogin();
  const mine = leaves;
  const overtaken = () => from !== turn || login !== lastLogin() || mine !== leaves;
  const stayed = () => {
    if (mine === leaves) pressFailed(login);
    return false;
  };
  if (saves.length > 0) {
    markPress(login);
    await savedOrGone(saves);
    if (overtaken()) return stayed();
    markLeaving();
  }
  for (let failures = 1; ; failures++) {
    markPress(login);
    try {
      await ask(WHO_WAIT_MS);
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return true;
    }
    if (overtaken()) return stayed();
    if (failures === LEAVE_TRIES) {
      const nobody = await saysNobody();
      if (nobody === false || overtaken()) return stayed();
      return nobody === true;
    }
    await new Promise((done) => setTimeout(done, retryDelay(failures, Math.random)));
    if (overtaken()) return stayed();
  }
}

function leave(all: boolean): Promise<boolean> {
  if (leaving && (leaving.all || !all)) return leaving.done;
  const mine = ++leaves;
  markLeaving();
  const saves = [...beforeLeaving].map((run) => run()).filter((save) => save instanceof Promise);
  const login = lastLogin();
  const done = askedToLeave(all ? api.logoutAll : api.logout, all ? [] : saves)
    .then(async (out) => {
      if (!out) return false;
      tellLogin('out');
      dropAllKept();
      nobodyHere();
      const cleared = clearNow(login);
      if (!all) await cleared;
      clearMe(null);
      return true;
    })
    .finally(() => {
      if (mine === leaves) leaving = null;
    });
  leaving = { all, done };
  return done;
}

export const logout = (): Promise<boolean> => leave(false);

export const logoutAll = (): Promise<boolean> => leave(true);

export function clearAuthError() {
  store.set(authErrorAtom, '');
}

export function showAuthError(err: unknown) {
  store.set(authErrorAtom, messageOf(err));
}

export type AuthMode = 'login' | 'signup';

export const authDialogAtom = atom<AuthMode | null>(null);

export function openAuthDialog(mode: AuthMode) {
  store.set(authErrorAtom, '');
  store.set(authDialogAtom, mode);
}

export function closeAuthDialog() {
  store.set(authDialogAtom, null);
}

export const passwordBusyAtom = atom(false);
export const passwordStatusAtom = atom('');

export function passwordTeller(): (text: string) => void {
  const account = store.get(accountAtom);
  return (text) => {
    if (account === store.get(accountAtom)) store.set(passwordStatusAtom, text);
  };
}

export type PasswordAnswer = { ok: true } | { ok: false; err: unknown; unsure: boolean };

export const isWrongPassword = (err: unknown): boolean => err instanceof ApiError && err.status === 403 && err.message === 'wrong password';

const hasNoAnswer = (err: unknown): boolean => !(err instanceof ApiError) || err.status === 502 || err.status === 504 || err.status >= 520;

const isPasswordNow = (password: string): Promise<boolean | null> =>
  api.changePassword(password, password, WHO_WAIT_MS).then(
    () => true,
    (err: unknown) => (isWrongPassword(err) ? false : null)
  );

async function savePassword(old: string, next: string, unsure: boolean): Promise<PasswordAnswer> {
  const account = store.get(accountAtom);
  try {
    await api.changePassword(old, next);
    return { ok: true };
  } catch (err) {
    const lost = hasNoAnswer(err);
    const ask = lost || (unsure && isWrongPassword(err));
    if (!ask || account !== store.get(accountAtom)) return { ok: false, err, unsure: unsure || lost };
    const saved = await isPasswordNow(next);
    return saved ? { ok: true } : { ok: false, err, unsure: lost || saved === null };
  }
}

export async function askPassword(old: string, next: string, unsure: boolean): Promise<PasswordAnswer> {
  store.set(passwordBusyAtom, true);
  store.set(passwordStatusAtom, '');
  const account = store.get(accountAtom);
  const same = sameAccount();
  const answer = await savePassword(old, next, unsure);
  if (answer.ok && account === store.get(accountAtom)) store.set(hasPasswordAtom, true);
  if (same()) store.set(passwordBusyAtom, false);
  return answer;
}

export async function changePassword(old: string, next: string, unsure: boolean): Promise<PasswordAnswer> {
  const tell = passwordTeller();
  const answer = await askPassword(old, next, unsure);
  if (!answer.ok) tell(`not changed: ${messageOf(answer.err)}`);
  return answer;
}

export function clearPasswordStatus() {
  store.set(passwordStatusAtom, '');
}

export const RENAME_DAYS = 30;

export const renameBusyAtom = atom(false);
export const renameStatusAtom = atom('');

export const renameAgainAtom = atom((get) => {
  const at = get(renamedAtAtom);
  if (!at) return null;
  const again = new Date(at).getTime() + RENAME_DAYS * 86400_000;
  return again > Date.now() ? new Date(again) : null;
});

export const renameDaysLeftAtom = atom((get) => {
  const again = get(renameAgainAtom);
  return again ? Math.max(1, Math.ceil((again.getTime() - Date.now()) / 86400_000)) : null;
});

export async function renameMe(name: string, password: string): Promise<boolean> {
  store.set(renameBusyAtom, true);
  store.set(renameStatusAtom, '');
  const from = turn;
  const same = sameAccount();
  const was = store.get(meAtom);
  try {
    const r = await api.rename(name.trim().toLowerCase(), password);
    if (was) renameFailed(was, r.name);
    if (from !== turn || (!same() && r.id !== store.get(myIdAtom))) return false;
    outdated = asks;
    store.set(renamedAtAtom, r.renamed_at);
    if (store.get(meAtom) === was) takeName(r.name);
    else store.set(meAtom, r.name);
    void fillMeInfo();
    return true;
  } catch (err) {
    if (same()) store.set(renameStatusAtom, messageOf(err));
    return false;
  } finally {
    if (same()) store.set(renameBusyAtom, false);
  }
}

export function clearRenameStatus() {
  store.set(renameStatusAtom, '');
}

export const oauthProvidersAtom = atom<OAuthProvider[] | undefined>(undefined);

let providersAsked: Promise<void> | null = null;

export function loadOAuthProviders(): Promise<void> {
  if (!providersAsked) {
    providersAsked = api
      .oauthProviders()
      .then((r) => store.set(oauthProvidersAtom, r.providers))
      .catch(() => {
        store.set(oauthProvidersAtom, []);
        providersAsked = null;
      });
  }
  return providersAsked;
}

export function oauthStartUrl(provider: OAuthProvider, link = false): string {
  return `/api/oauth/${encodeURIComponent(provider)}/start${link ? '?link=1' : ''}`;
}

export function refreshMeInfo(): Promise<void> {
  return fillMeInfo();
}
