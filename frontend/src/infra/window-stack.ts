import { WINDOW_IDS } from './debug/window-open.ts';

export const STACK_IDS = [
  ...WINDOW_IDS,
  'account',
  'group',
  'dm',
  'notifications',
  'voice',
  'ring',
  'perf',
  'attach',
  'media-menu',
  'shield-unlock',
  'shield-toast',
  'about-block',
  'about-preview',
  'shield-optin',
  'board-view',
  'profile-bio',
  'password'
] as const;
export type StackId = (typeof STACK_IDS)[number];

export const STACK_BASE = 50;
export const STACK_CEILING = 70;

export type Stack = readonly StackId[];

export const DRAWERS: Stack = ['account', 'group'];
export const CLOSES: Stack = ['dm', 'notifications', 'about-block', 'about-preview'];

const BESIDE_DRAWERS: Stack = [...CLOSES, ...WINDOW_IDS];
const DRAWERS_AND_CHAT: Stack = [...DRAWERS, 'dm'];
const isDrawer = (id: StackId) => DRAWERS.includes(id);

export function raise(order: Stack, id: StackId): Stack {
  const under = id === 'dm' ? DRAWERS.filter((x) => order.includes(x)) : [];
  const rest = order.filter((x) => x !== id && !under.includes(x));
  const over = isDrawer(id) ? rest.findIndex((x) => DRAWERS_AND_CHAT.indexOf(x) > DRAWERS_AND_CHAT.indexOf(id)) : -1;
  const at = over < 0 ? rest.length : over;
  const next = [...rest.slice(0, at), ...under, id, ...rest.slice(at)];
  return next.length === order.length && next.every((x, i) => x === order[i]) ? order : next;
}

export function drop(order: Stack, id: StackId): Stack {
  return order.includes(id) ? order.filter((x) => x !== id) : order;
}

export function zFor(order: Stack, id: StackId): number {
  const drawn = order.some((x) => BESIDE_DRAWERS.includes(x)) ? order : order.filter((x) => !isDrawer(x));
  const i = drawn.indexOf(id);
  if (i < 0 && isDrawer(id)) return STACK_BASE;
  return STACK_BASE + (i < 0 ? drawn.length : i);
}

let order: Stack = [];
const listeners = new Set<() => void>();

function set(next: Stack) {
  if (next === order) return;
  order = next;
  for (const l of listeners) l();
}

export const stackOrder = (): Stack => order;
export const stackZ = (id: StackId): number => zFor(order, id);
export const raiseWindow = (id: StackId): void => set(raise(order, id));
export const dropWindow = (id: StackId): void => set(drop(order, id));

export function subscribeStack(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const stackListeners = (): number => listeners.size;
