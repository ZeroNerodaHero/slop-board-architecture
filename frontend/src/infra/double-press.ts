import { DOUBLE_MS } from './press-guard.ts';
import { SAME_PLACE_PX } from './press-row.ts';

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

const WINDOW = 'dialog, [data-notice-room], [data-modal-layer]';
const SHADE = 'dialog, [data-notice-room], [data-window-shade]';

export class RowPress {
  private last: { x: number; y: number; at: number; clicked: boolean } | null = null;
  private acted = false;
  private actedAt = -Infinity;
  private cross: Cross | null = null;
  private over: Over | null = null;
  private sheets = false;
  private broken = false;
  private swiped = false;

  get crossGone(): boolean {
    return this.cross !== null && !this.cross.isConnected;
  }

  get windowGone(): boolean {
    return this.over !== null && (!this.over.isConnected || this.over.open === false);
  }

  get sheetMoved(): boolean {
    return this.sheets;
  }

  down(x: number, y: number, at: number): boolean {
    const goesOn = this.last !== null && at - this.last.at < DOUBLE_MS && Math.hypot(x - this.last.x, y - this.last.y) <= SAME_PLACE_PX;
    if (!goesOn) {
      this.acted = false;
      this.cross = null;
      this.over = null;
    }
    const again = goesOn && !this.swiped;
    if (!again) this.sheets = false;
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

  pressedIn(over: Over | null) {
    if (!this.windowGone) this.over = over;
  }

  moveSheet() {
    this.sheets = !this.broken;
  }

  breakOff() {
    this.over = null;
    this.sheets = false;
    this.broken = true;
  }
}

const rows = new RowPress();
let held = false;
let fingerAgain = false;
let finger = -1;

const holdBack = (e: Event) => {
  const pointer = e.type.startsWith('pointer');
  if (!pointer) held ||= fingerAgain && rows.sheetMoved;
  if (e.type === 'click') fingerAgain = false;
  if (!held || (e.type === 'click' && (e as MouseEvent).detail === 0)) return;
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
      fingerAgain = again && e.pointerType !== 'mouse';
      held = rows.crossGone || (fingerAgain && rows.sheetMoved) || (again && rows.windowGone && at !== null && at.matches(SHADE));
      rows.pressedIn(at?.closest<HTMLElement>(WINDOW) ?? null);
    },
    { capture: true }
  );
  window.addEventListener('pointerup', (e) => e.pointerId === finger && rows.up(e.clientX, e.clientY), { capture: true });
  window.addEventListener('pointercancel', (e) => e.pointerId === finger && rows.cancel(), { capture: true });
  window.addEventListener('click', (e) => e.detail > 0 && rows.tapped(), { capture: true });
  for (const type of ['keydown', 'input']) window.addEventListener(type, () => rows.breakOff(), { capture: true });
  for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick']) window.addEventListener(type, holdBack, { capture: true });
}

export const sheetMoved = () => rows.moveSheet();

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
