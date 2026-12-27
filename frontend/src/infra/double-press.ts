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

const friends = new DoublePress();

export class RowPress {
  private last: { x: number; y: number; at: number; clicked: boolean } | null = null;
  private acted = false;
  private actedAt = -Infinity;

  down(x: number, y: number, at: number) {
    const goesOn = this.last !== null && at - this.last.at < DOUBLE_MS && Math.hypot(x - this.last.x, y - this.last.y) <= SAME_PLACE_PX;
    if (!goesOn) this.acted = false;
    this.last = { x, y, at, clicked: false };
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
}

const rows = new RowPress();
if (typeof window !== 'undefined') window.addEventListener('pointerdown', (e) => rows.down(e.clientX, e.clientY, pressTime(e)), { capture: true });

export const rowPressedTwice = (e: MouseEvent) => e.detail > 0 && rows.again(e.clientX, e.clientY, pressTime(e));

export const tilePressedTwice = (e: MouseEvent) => e.detail > 0 && rows.again(e.clientX, e.clientY, pressTime(e), false);

export const friendPressedTwice = (name: string, e: Event) => friends.again(name, pressTime(e));
