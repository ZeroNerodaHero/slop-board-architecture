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

export interface SheetPlace {
  nth: number;
  turned: boolean;
}

interface Hold extends Partial<SheetPlace> {
  dismiss: () => void | false;
  low?: boolean;
}

const stack: Hold[] = [];
let opened = 0;
let listening = false;
let watching = false;
let leaving = false;
let closing = false;
let at = 0;
let fromBelow = false;
let onSheet = false;
let page: { state: Exclude<State, null>; url: string } | null = null;

const stateNow = () => window.history.state as State;
const change = (more: object) => window.history.replaceState({ ...stateNow(), ...more }, '');

export const marked = () => Boolean(stateNow()?.[KEY]);
export const openedOnSheet = () => onSheet;

function note() {
  at = Number(stateNow()?.idx ?? 0);
  page = marked() ? { state: { ...stateNow(), [KEY]: undefined, [MORE]: undefined }, url: String(window.location) } : null;
}

function mark() {
  if (marked()) return;
  window.history.pushState({ ...stateNow(), [KEY]: true }, '');
  note();
}

function onArrive() {
  const from = at;
  const wanted = page;
  note();
  fromBelow = at >= from;
  if (!marked()) {
    if (wanted && at === from && wanted.state.key !== stateNow()?.key) window.history.replaceState(wanted.state, '', wanted.url);
    return;
  }
  if (fromBelow) page = null;
  else change({ [MORE]: true });
}

function onPop() {
  const closed = closing;
  closing = false;
  if (leaving) {
    if (marked()) return;
    leaving = false;
    if (stack.length > 0) mark();
    return;
  }
  if (marked()) {
    if (stack.length > 0) return;
    if (fromBelow && stateNow()?.[MORE]) return window.history.forward();
    closing = true;
    window.history.back();
    return;
  }
  if (closed && stack.length > 0) return mark();
  const top = stack.pop();
  if (!top) return;
  if (top.dismiss() === false) stack.push(top);
  if (stack.length > 0) mark();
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
  if (closing) return window.addEventListener('popstate', () => stepTo(steps), { once: true });
  const by = steps();
  if (by === null) return;
  closing = true;
  window.history.go(by);
}

export const nextSheet = () => ++opened;

function isOver(one: Hold, other: Hold): boolean {
  if (one.low !== other.low && (one.low ? other : one).turned) return !one.low;
  return (one.nth ?? 0) > (other.nth ?? 0);
}

export function holdBack(entry: Hold): () => void {
  listen();
  entry.nth ??= nextSheet();
  const above = stack.findIndex((other) => isOver(other, entry));
  stack.splice(above < 0 ? stack.length : above, 0, entry);
  mark();
  return () => {
    const at = stack.indexOf(entry);
    if (at < 0) return;
    stack.splice(at, 1);
    if (stack.length > 0) return;
    window.setTimeout(() => {
      if (stack.length > 0 || leaving || closing || !marked()) return;
      closing = true;
      window.history.back();
    }, 0);
  };
}
