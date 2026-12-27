import { DOUBLE_MS } from './press-guard.ts';

export const SWAP_MS = 600;
export const NEAR_PX = 64;
export const FRAME_MS = 100;

export type Spot = { x: number; y: number } | null;
type Press = { spot: Spot; at: number; clicked: boolean };

const near = (a: Spot, b: Spot): boolean => (a && b ? Math.hypot(a.x - b.x, a.y - b.y) <= NEAR_PX : a === b);

export class SwapGuard {
  private last: Press | null = null;
  private opener: Press | null = null;
  private keyAt = Infinity;
  private until = -Infinity;
  private swappedAt: number | null = null;

  swap(now: number, elsewhere = false) {
    this.opener = elsewhere && !this.last?.spot ? null : this.last;
    if (elsewhere) this.keyAt = Infinity;
    this.swappedAt = now;
    this.until = now + SWAP_MS;
  }

  drawn(now: number) {
    if (this.swappedAt === null || now - this.swappedAt > FRAME_MS) return;
    this.until = Math.max(this.until, now + SWAP_MS);
  }

  end(now: number) {
    this.swappedAt = null;
    this.until = Math.min(this.until, now);
  }

  point(spot: Spot, at: number) {
    this.last = { spot, at, clicked: false };
  }

  key(repeat: boolean, at: number): boolean {
    if (repeat) return this.keyAt < this.until;
    this.keyAt = at;
    this.last = { spot: null, at, clicked: false };
    return this.stale(this.last);
  }

  click(spot: Spot, now: number): boolean {
    if (!this.last || this.last.clicked) this.last = { spot, at: now, clicked: false };
    this.last.clicked = true;
    return this.stale(this.last);
  }

  private stale(press: Press): boolean {
    if (!this.opener || press.at >= this.until) return false;
    if (!near(press.spot, this.opener.spot)) {
      if (press.at > this.opener.at) this.opener = null;
      return false;
    }
    if (this.swappedAt !== null) this.until = Math.max(this.until, press.at + DOUBLE_MS);
    return true;
  }
}
