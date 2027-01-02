import { DOUBLE_MS } from './press-guard.ts';
import { SAME_PLACE_PX } from './press-row.ts';
import { shouldIgnore } from './save-shortcut.ts';

export function pressTime(e: { timeStamp: number }): number {
  const now = performance.now();
  return e.timeStamp > 0 && e.timeStamp <= now ? e.timeStamp : now;
}

export class DoublePress {
  private last = new Map<string, number>();

  again(what: string, at: number): boolean {
    for (const [other, was] of this.last) if (at - was >= DOUBLE_MS) this.last.delete(other);
    const again = this.last.has(what);
    this.last.set(what, at);
    return again;
  }
}

const SLIP_PX = 10;

const friends = new DoublePress();

type Cross = Pick<Node, 'isConnected'>;
type Over = Cross & { open?: boolean };

const isGone = (over: Over): boolean => !over.isConnected || over.open === false;

const WINDOW = 'dialog, [data-notice-room], [data-modal-layer]';
const SHUTS = '[data-ok], [data-notice-x]';
const SHADE = 'dialog, [data-notice-room], [data-window-shade]';
const PERSON = '#profile-popup';

export class RowPress {
  private last: { x: number; y: number; at: number; clicked: boolean } | null = null;
  private acted = false;
  private actedAt = -Infinity;
  private cross: Cross | null = null;
  private over: Over | null = null;
  private onShut = false;
  private sheets = false;
  private person = false;
  private broken = false;
  private swiped = false;

  get crossGone(): boolean {
    return this.cross !== null && !this.cross.isConnected;
  }

  get windowGone(): boolean {
    return this.over !== null && isGone(this.over);
  }

  get noticeGone(): boolean {
    return this.onShut && this.windowGone;
  }

  get sheetMoved(): boolean {
    return this.sheets;
  }

  get personOpened(): boolean {
    return this.person;
  }

  down(x: number, y: number, at: number): boolean {
    const goesOn = this.last !== null && at - this.last.at < DOUBLE_MS && Math.hypot(x - this.last.x, y - this.last.y) <= SAME_PLACE_PX;
    if (!goesOn) {
      this.acted = false;
      this.cross = null;
      this.over = null;
    }
    const again = goesOn && !this.swiped;
    if (!again) {
      this.sheets = false;
      this.person = false;
    }
    this.broken = false;
    this.swiped = false;
    this.last = { x, y, at, clicked: false };
    return again;
  }

  up(x: number, y: number) {
    this.swiped = this.last !== null && Math.hypot(x - this.last.x, y - this.last.y) > SLIP_PX;
  }

  cancel() {
    this.swiped = true;
  }

  tapped() {
    this.swiped = false;
  }

  again(x: number, y: number, at: number, anywhere = true): boolean {
    if (!this.last || this.last.clicked) this.down(x, y, at);
    const press = this.last!;
    press.clicked = true;
    if (this.acted || (anywhere && press.at - this.actedAt < DOUBLE_MS)) return true;
    this.acted = true;
    this.actedAt = press.at;
    return false;
  }

  pressed(cross: Cross) {
    this.cross = cross;
  }

  pressedIn(over: Over | null, onShut = false) {
    if (this.windowGone) return;
    this.over = over;
    this.onShut = onShut;
  }

  moveSheet() {
    this.sheets = !this.broken;
  }

  openPerson() {
    this.person = !this.broken;
  }

  breakOff() {
    this.over = null;
    this.sheets = false;
    this.person = false;
    this.broken = true;
  }
}

export class ShutKey {
  private last: { key: string; notice: Over; at: number } | null = null;

  again(key: string, notice: Over | null, at: number, repeat: boolean): boolean {
    const { last } = this;
    if (!last || last.key !== key || (!repeat && at - last.at >= DOUBLE_MS)) {
      this.last = notice && { key, notice, at };
      return false;
    }
    last.at = at;
    return notice !== null && isGone(last.notice);
  }
}

const shutKey = new ShutKey();
const rows = new RowPress();
let held = false;
let fingerAgain = false;
let finger = -1;
let byMouse = false;
let spent = false;
let counted = false;

const holdBack = (e: Event) => {
  const pointer = e.type.startsWith('pointer');
  if (!pointer) held ||= fingerAgain && rows.sheetMoved;
  if (e.type === 'click') fingerAgain = false;
  if (!(held || (counted && !pointer)) || (e.type === 'click' && (e as MouseEvent).detail === 0)) return;
  e.stopPropagation();
  if (!pointer) e.preventDefault();
};

if (typeof window !== 'undefined') {
  window.addEventListener(
    'pointerdown',
    (e) => {
      finger = e.pointerId;
      const again = rows.down(e.clientX, e.clientY, pressTime(e));
      const at = e.target instanceof Element ? e.target : null;
      byMouse = e.pointerType === 'mouse';
      counted = false;
      fingerAgain = again && !byMouse;
      if (!byMouse) spent &&= fingerAgain;
      held = rows.crossGone || (fingerAgain && (rows.sheetMoved || spent)) || (again && at !== null && ((rows.windowGone && at.matches(SHADE)) || (rows.noticeGone && at.closest(SHUTS) !== null) || (rows.personOpened && at.closest(PERSON) !== null)));
      rows.pressedIn(at?.closest<HTMLElement>(WINDOW) ?? null, (at?.closest(SHUTS) ?? null) !== null);
    },
    { capture: true }
  );
  window.addEventListener(
    'keydown',
    (e) => {
      if (shouldIgnore(e)) return;
      const shuts = (e.key === 'Enter' || e.key === ' ') && e.target instanceof Element ? e.target.closest(SHUTS) : null;
      if (!shutKey.again(e.key, shuts?.closest<HTMLElement>(WINDOW) ?? null, pressTime(e), e.repeat)) return;
      e.preventDefault();
      e.stopPropagation();
    },
    { capture: true }
  );
  window.addEventListener('pointerup', (e) => e.pointerId === finger && rows.up(e.clientX, e.clientY), { capture: true });
  window.addEventListener('pointercancel', (e) => e.pointerId === finger && rows.cancel(), { capture: true });
  window.addEventListener('click', (e) => e.detail > 0 && rows.tapped(), { capture: true });
  window.addEventListener(
    'mousedown',
    (e) => {
      if (!byMouse) return;
      spent &&= e.detail > 1;
      counted = spent;
    },
    { capture: true }
  );
  for (const type of ['keydown', 'input'])
    window.addEventListener(
      type,
      () => {
        spent = false;
        rows.breakOff();
      },
      { capture: true }
    );
  for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick']) window.addEventListener(type, holdBack, { capture: true });
}

export const sheetMoved = () => rows.moveSheet();

export const personOpened = () => rows.openPerson();

export const spendPress = (e: MouseEvent) => {
  if (e.detail > 0) spent = true;
};

export const actedBetween = () => rows.breakOff();

function pressedTwice(e: MouseEvent, anywhere: boolean): boolean {
  if (e.detail === 0) return false;
  if (rows.again(e.clientX, e.clientY, pressTime(e), anywhere)) return true;
  rows.pressed(e.target as Element);
  return false;
}

export const rowPressedTwice = (e: MouseEvent) => pressedTwice(e, true);

export const tilePressedTwice = (e: MouseEvent) => pressedTwice(e, false);

export const friendPressedTwice = (name: string, e: Event) => friends.again(name, pressTime(e));
