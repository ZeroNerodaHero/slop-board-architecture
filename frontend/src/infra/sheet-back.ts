const KEY = 'mobileSheet';

export interface SheetPlace {
  nth: number;
  turned: boolean;
}

interface Hold extends Partial<SheetPlace> {
  dismiss: () => void;
  low?: boolean;
}

const stack: Hold[] = [];
let opened = 0;
let listening = false;
let leaving = false;
let closing = false;

export const marked = () => Boolean((window.history.state as Record<string, unknown> | null)?.[KEY]);

function mark() {
  if (!marked()) window.history.pushState({ ...(window.history.state as object | null), [KEY]: true }, '');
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
    if (stack.length === 0) window.history.back();
    return;
  }
  if (closed && stack.length > 0) return mark();
  const top = stack.pop();
  if (!top) return;
  top.dismiss();
  if (stack.length > 0) mark();
}

function listen() {
  if (listening) return;
  window.addEventListener('popstate', onPop);
  listening = true;
}

export function installSheetBack() {
  listen();
  if (!marked()) return;
  if (window.history.length < 2) {
    window.history.replaceState({ ...(window.history.state as object), [KEY]: undefined }, '');
    return;
  }
  leaving = true;
  window.history.back();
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
