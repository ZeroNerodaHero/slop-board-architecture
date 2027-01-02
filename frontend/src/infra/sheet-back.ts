import type { createBrowserRouter } from 'react-router-dom';

import { actedBetween } from './double-press.ts';
import { type StackId, stackOrder } from './window-stack.ts';

type Router = ReturnType<typeof createBrowserRouter>;
type Move = (to: unknown, how?: { replace?: boolean }) => Promise<void>;
type State = Record<string, unknown> | null;
interface Place {
  key: string;
}
interface Routed {
  state: { location: Place; historyAction: string };
  subscribe: (run: (state: { location: Place; historyAction: string }) => void) => unknown;
}

const KEY = 'mobileSheet';
const MORE = 'mobileSheetMore';
const BACK_MS = 1000;

export interface SheetPlace {
  nth: number;
  turned: boolean;
}

export type Low = boolean | StackId;

interface Hold extends Partial<SheetPlace> {
  dismiss: () => void | false;
  low?: Low;
}

const stack: Hold[] = [];
const coming = new Set<() => void>();
let opened = 0;
let listening = false;
let watching = false;
let leaving = false;
let closing = false;
let at = 0;
let fromBelow = false;
let backAt = Number.NEGATIVE_INFINITY;
let onSheet = false;
let page: { state: Exclude<State, null>; url: string } | null = null;
let ahead = false;
let passed = false;
let parked = false;
let stepping: { state: State; url: string; late: number } | null = null;

const stateNow = () => window.history.state as State;
const change = (more: object) => window.history.replaceState({ ...stateNow(), ...more }, '');

export const marked = () => Boolean(stateNow()?.[KEY]);
export const openedOnSheet = () => onSheet;
export const sinceBack = () => performance.now() - backAt;

function note() {
  at = Number(stateNow()?.idx ?? 0);
  page = marked() ? { state: { ...stateNow(), [KEY]: undefined, [MORE]: undefined }, url: String(window.location) } : null;
}

function mark(again = false) {
  if (marked() || stepping) return;
  if (again && ahead) return stepOn();
  ahead = false;
  window.history.pushState({ ...stateNow(), [KEY]: true }, '');
  note();
}

function stepOn() {
  const late = window.setTimeout(() => {
    stepping = null;
    ahead = false;
    if (stack.length > 0) mark();
  }, BACK_MS);
  stepping = { state: stateNow(), url: String(window.location), late };
  window.history.forward();
}

function onArrive() {
  const from = at;
  const wanted = page;
  const step = stepping;
  stepping = null;
  window.clearTimeout(step?.late);
  if (stack.length > 0 && !marked() && !closing && !leaving) for (const join of coming) join();
  if (step && marked()) {
    window.history.replaceState({ ...step.state, [KEY]: true }, '', step.url);
    return note();
  }
  note();
  fromBelow = at >= from;
  if (!marked()) {
    ahead = wanted !== null && at === from && !passed;
    passed = false;
    if (wanted && at === from && wanted.state.key !== stateNow()?.key) window.history.replaceState(wanted.state, '', wanted.url);
    return;
  }
  if (fromBelow) page = null;
  else {
    passed = true;
    change({ [MORE]: true });
  }
}

function onPop() {
  const closed = closing;
  closing = false;
  if (leaving) {
    if (marked()) return;
    leaving = false;
    if (stack.length > 0) mark(true);
    return;
  }
  if (marked()) {
    if (stack.length > 0) return;
    if (fromBelow && stateNow()?.[MORE]) return window.history.forward();
    closing = true;
    window.history.back();
    return;
  }
  if (closed && stack.length > 0) return mark(true);
  const top = stack.pop();
  if (!top) return;
  actedBetween();
  if (top.dismiss() === false) stack.push(top);
  backAt = performance.now();
  if (stack.length > 0) mark(true);
}

export function watchSheetPages() {
  if (watching) return;
  window.addEventListener('popstate', onArrive);
  watching = true;
}

function listen() {
  if (listening) return;
  watchSheetPages();
  window.addEventListener('popstate', onPop);
  listening = true;
}

export function trackSheetPages(router: Routed): void {
  let last = router.state.location;
  router.subscribe(({ location, historyAction }) => {
    if (location === last) return;
    last = location;
    onSheet = historyAction === 'PUSH' && page !== null;
    if (historyAction === 'POP') return;
    if (historyAction === 'PUSH') ahead = false;
    if (historyAction === 'REPLACE' && page) change({ [KEY]: true });
    note();
  });
}

export function installSheetBack() {
  listen();
  note();
  if (!marked()) return;
  if (window.history.length < 2) {
    change({ [KEY]: undefined });
    return note();
  }
  leaving = true;
  window.history.back();
}

export function stepTo(steps: () => number | null): void {
  listen();
  if (closing || stepping) return window.addEventListener('popstate', () => stepTo(steps), { once: true });
  const by = steps();
  if (by === null) return;
  closing = true;
  window.history.go(by);
}

function onceBack(run: () => void): void {
  if (!closing && !leaving && !stepping) return run();
  const again = () => {
    window.clearTimeout(late);
    window.removeEventListener('popstate', again);
    onceBack(run);
  };
  const late = window.setTimeout(() => {
    closing = false;
    leaving = false;
    again();
  }, BACK_MS);
  window.addEventListener('popstate', again);
}

export function stepOut(steps: number): void {
  window.setTimeout(() => onceBack(() => window.history.go(-steps - (marked() ? 1 : 0))), 0);
}

export function movesAfterSheets(router: Pick<Router, 'navigate'>): void {
  const move = router.navigate as Move;
  const waiting = new Map<unknown, Promise<void>>();
  const wait: Move = (to, how) => {
    if (!stepping && ((!closing && !leaving) || (how?.replace && waiting.size === 0))) return move(to, how);
    const same = waiting.get(to);
    if (same) return same;
    const moved = new Promise<void>((done, fail) =>
      onceBack(() => {
        waiting.delete(to);
        move(to, how).then(done, fail);
      })
    );
    waiting.set(to, moved);
    return moved;
  };
  router.navigate = wait as Router['navigate'];
}

export const nextSheet = () => ++opened;

const placeOf = ({ low }: Hold) => (typeof low === 'string' ? stackOrder().indexOf(low) : -1);

function chatLayer({ low }: Hold): number {
  const order = stackOrder();
  const chat = order.indexOf('dm');
  return typeof low === 'string' && chat >= 0 ? Math.max(0, order.indexOf(low) - chat + 1) : 0;
}

function isOver(one: Hold, other: Hold): boolean {
  if (!one.low !== !other.low && (one.low ? other : one).turned) return !one.low;
  const [place, below] = [placeOf(one), placeOf(other)];
  if (place >= 0 && below >= 0 && place !== below) return place > below;
  if (one.low && other.low && chatLayer(one) !== chatLayer(other)) return chatLayer(one) > chatLayer(other);
  return (one.nth ?? 0) > (other.nth ?? 0);
}

function put(entry: Hold): void {
  entry.nth ??= nextSheet();
  const above = stack.findIndex((other) => isOver(other, entry));
  stack.splice(above < 0 ? stack.length : above, 0, entry);
}

type LetGo = (turned?: boolean) => void;

function letGoOf(entry: Hold): LetGo {
  return (turned = false) => {
    const at = stack.indexOf(entry);
    if (at < 0) return;
    stack.splice(at, 1);
    if (stack.length > 0) return;
    window.setTimeout(() => {
      if (stack.length > 0 || leaving || closing || !marked()) return;
      closing = true;
      parked = turned;
      window.history.back();
    }, 0);
  };
}

export function holdBack(entry: Hold): LetGo {
  listen();
  put(entry);
  mark(parked);
  parked = false;
  return letGoOf(entry);
}

export function sheetComes(make: () => Hold): { hold: () => LetGo; drop: () => void } {
  let joined: Hold | null = null;
  let held = false;
  const join = () => {
    coming.delete(join);
    joined = make();
    put(joined);
  };
  coming.add(join);
  return {
    hold: () => {
      held = true;
      coming.delete(join);
      return joined ? letGoOf(joined) : holdBack(make());
    },
    drop: () => {
      coming.delete(join);
      if (joined && !held) letGoOf(joined)();
      joined = null;
    }
  };
}
