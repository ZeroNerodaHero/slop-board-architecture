export type ComposerIcon = 'lock' | 'key' | 'unlock' | 'spinner' | 'login' | 'picture';

export interface ComposerAction {
  label: string;
  run: () => void;
  busy?: boolean;
  disabled?: boolean;
}

export type ComposerState =
  | { kind: 'ready' }
  | { kind: 'prompt'; icon: ComposerIcon; words: string; action?: ComposerAction }
  | { kind: 'blocked'; icon: ComposerIcon; words: string; action?: ComposerAction; tone?: 'neutral' | 'danger' }
  | { kind: 'busy'; words: string };

export type ComposerFlash = { kind: 'error'; words: string; at: number; retry?: () => void; place?: string } | { kind: 'confirm'; words: string; at: number };

export const READY: ComposerState = { kind: 'ready' };
export const FLASH_MS = 3000;
export const COUNT_FROM = 50;
export const MAX_WORDS = 8;

export function clampWords(text: string, max = MAX_WORDS): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length <= max ? words.join(' ') : words.slice(0, max).join(' ');
}

export function fitInsert(value: string, start: number, end: number, text: string, max?: number): string {
  if (max === undefined || max < 0) return text;
  const room = Math.max(0, max - (value.length - (end - start)));
  if (text.length <= room) return text;
  let cut = text.slice(0, room);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return cut;
}

export function flashLive(flash: ComposerFlash | null, now: number): boolean {
  return !!flash && now - flash.at < FLASH_MS;
}

export function countShown(left: number | null | undefined): left is number {
  return typeof left === 'number' && left < COUNT_FROM;
}

export function fieldDisabled(state: ComposerState): boolean {
  return state.kind === 'blocked' || state.kind === 'busy';
}

const PLACEHOLDERS: Record<ComposerIcon, string> = { lock: 'locked', key: 'locked', unlock: 'waiting', spinner: 'loading', login: 'login', picture: 'picture' };

export function placeholderOf(state: ComposerState, flash: ComposerFlash | null, fallback: string): string {
  if (flash?.kind === 'confirm') return 'done';
  if (state.kind === 'busy') return 'loading';
  return state.kind === 'ready' ? fallback : PLACEHOLDERS[state.icon];
}

export type RightSlot = 'send' | 'action' | 'spinner' | 'error';

export function rightSlotOf(state: ComposerState, flash: ComposerFlash | null, empty: boolean): RightSlot {
  if (flash?.kind === 'error') return 'error';
  if (state.kind === 'busy') return 'spinner';
  if (state.kind === 'blocked') return state.action?.busy ? 'spinner' : state.action ? 'action' : 'send';
  if (state.kind === 'prompt' && empty && state.action) return state.action.busy ? 'spinner' : 'action';
  return 'send';
}

export function liveWordsOf(state: ComposerState, flash: ComposerFlash | null, left: number | null | undefined): string {
  const parts: string[] = [];
  if (state.kind !== 'ready') parts.push(state.words);
  if (flash) parts.push(flash.words);
  if (countShown(left)) parts.push(left < 0 ? `${-left} over` : `${left} left`);
  return parts.join('. ');
}

export type DmPrompt = 'setup' | 'unlock' | 'nudge';

export interface DmShieldInput {
  shown: boolean;
  on: boolean;
  state: string;
  peerKey: boolean;
  oneShot?: DmPrompt | null;
}

export function dmShieldPrompt({ shown, on, state, peerKey, oneShot }: DmShieldInput): { kind: DmPrompt; blocked: boolean } | null {
  if (!shown) return null;
  if (on && state === 'off') return { kind: 'setup', blocked: false };
  if (on && state === 'locked') return { kind: 'unlock', blocked: false };
  if (on && state === 'ready' && !peerKey) return { kind: 'nudge', blocked: true };
  return oneShot ? { kind: oneShot, blocked: false } : null;
}

export const DM_PROMPT_WORDS: Record<DmPrompt, { icon: ComposerIcon; action: string; words: (name: string) => string }> = {
  setup: { icon: 'lock', action: 'set up', words: () => 'set up private messages' },
  unlock: { icon: 'key', action: 'unlock', words: () => 'unlock to chat' },
  nudge: { icon: 'unlock', action: 'nudge', words: (name) => `${name} hasn't set up yet` }
};

export type GroupHold = 'setup' | 'unlock' | 'unsupported' | 'loading' | 'awaiting' | 'rotating' | 'stuck' | 'bad';

export interface SealHold {
  kind: GroupHold;
  words: string;
}

export const GROUP_HOLD_WORDS: Record<GroupHold, string> = {
  setup: 'set up private messages',
  unlock: 'unlock to chat',
  unsupported: 'private chat not available here',
  loading: 'loading keys…',
  awaiting: 'waiting for keys…',
  rotating: 'updating keys…',
  stuck: 'waiting for a member to come online',
  bad: 'group keys look wrong'
};

export function sealHoldOf(kind: GroupHold | null): SealHold | null {
  return kind ? { kind, words: GROUP_HOLD_WORDS[kind] } : null;
}

export function groupHoldState(hold: SealHold, run: { setup: () => void; unlock: () => void }): ComposerState {
  if (hold.kind === 'setup') return { kind: 'blocked', icon: 'lock', words: hold.words, action: { label: 'set up', run: run.setup } };
  if (hold.kind === 'unlock') return { kind: 'blocked', icon: 'key', words: hold.words, action: { label: 'unlock', run: run.unlock } };
  if (hold.kind === 'unsupported') return { kind: 'blocked', icon: 'lock', words: hold.words };
  if (hold.kind === 'bad') return { kind: 'blocked', icon: 'lock', words: hold.words, tone: 'danger' };
  return { kind: 'busy', words: hold.words };
}

export function loginState(login: () => void): ComposerState {
  return { kind: 'blocked', icon: 'login', words: 'login', action: { label: 'log in', run: login } };
}
