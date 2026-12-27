export const SAME_PRESS_MS = 500;
export const SAME_PLACE_PX = 48;

export interface Made {
  at: number;
  before: boolean;
  key?: string;
  x: number;
  y: number;
}

export class PressRow {
  private shownAt: number | null = null;
  private last: Made | null;

  constructor(last: Made | null = null) {
    this.last = last;
  }

  show(now: number): void {
    this.shownAt = now;
    if (this.last) this.last.before = true;
  }

  hide(): void {
    this.shownAt = null;
  }

  tap(now: number, x: number, y: number, outside: boolean): boolean {
    const again = this.goesOn(now) && this.last?.key === undefined && Math.hypot(x - this.last!.x, y - this.last!.y) <= SAME_PLACE_PX;
    const unseen = outside && this.shownAt !== null && now - this.shownAt < SAME_PRESS_MS;
    return this.note({ at: now, x, y, before: again || unseen || this.tooEarly(now) });
  }

  key(now: number, key: string, repeat: boolean): boolean {
    return this.note({ at: now, key, x: 0, y: 0, before: repeat || this.tooEarly(now) || (this.goesOn(now) && this.last?.key === key) });
  }

  private tooEarly(now: number): boolean {
    return this.shownAt !== null && now < this.shownAt;
  }

  private goesOn(now: number): boolean {
    return this.last !== null && this.last.before && now - this.last.at < SAME_PRESS_MS;
  }

  private note(made: Made): boolean {
    const up = this.shownAt !== null;
    this.last = { ...made, before: made.before || !up };
    return up && made.before;
  }
}
