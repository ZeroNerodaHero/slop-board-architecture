export const CLEAR_MS = 1000;
export const KEY_LOST_MS = 3000;
export const DOUBLE_MS = 500;

export type PressBy = 'mouse' | 'touch' | 'keys';
export type PressMeans = 'retry' | 'go' | null;

export class PressGuard {
  wary = false;
  private failed = false;
  private freed = false;
  private locked = false;
  private since = 0;
  private keyAt = 0;
  private down = new Set<PressBy>();
  private left = new Set<PressBy>();
  private lifted: PressBy | null = null;
  private presses = 0;
  private pressAt = 0;
  private began = new Map<PressBy, 'retry' | 'go' | 'off'>();

  setFailed(failed: boolean, now: number) {
    if (failed) {
      this.locked = true;
      this.wary = true;
      this.freed = false;
    } else if (this.failed) this.restart(now);
    this.failed = failed;
    if (!failed && this.freed) this.free();
  }

  countNext() {
    this.presses += 1;
  }

  free() {
    this.freed = this.failed;
    if (this.failed) return;
    this.locked = false;
    this.countNext();
    for (const by of this.began.keys()) this.began.set(by, 'go');
  }

  start(by: PressBy, now: number) {
    this.settle(now);
    if (this.locked && !this.failed && this.down.size === 0 && this.left.has(by)) this.locked = false;
    this.down.add(by);
    if (by !== 'keys') {
      this.presses = now - this.pressAt < DOUBLE_MS ? this.presses + 1 : 1;
      this.pressAt = now;
    }
    if (by === 'keys') this.keyAt = now;
    this.began.set(by, this.failed ? 'retry' : this.locked ? 'off' : 'go');
    if (this.locked) this.restart(now);
  }

  repeat(now: number) {
    this.keyAt = now;
  }

  end(by: PressBy, now: number) {
    if (by !== 'keys' && this.began.has(by)) this.lifted = by;
    if (this.down.delete(by)) this.quietFrom(now);
  }

  endAll(now: number) {
    if (this.down.size > 0) this.quietFrom(now);
    this.down.clear();
    this.began.delete('keys');
  }

  leave(by: PressBy) {
    if (this.locked && !this.failed && this.down.size === 0) this.left.add(by);
  }

  take(by: PressBy, now: number, clicks = 1): PressMeans {
    this.settle(now);
    const pressed = by === 'keys' ? by : (this.lifted ?? by);
    const began = this.began.get(pressed) ?? this.unseen();
    this.began.delete(pressed);
    const repeated = clicks > 1 && this.presses < 2;
    if (by !== 'keys') {
      this.lifted = null;
      this.presses = 0;
    }
    if (this.locked) this.restart(now);
    if (repeated) return null;
    if (this.failed) return began === 'retry' ? 'retry' : null;
    return began === 'go' && !this.locked ? 'go' : null;
  }

  waitMs(now: number): number | null {
    if (!this.locked || this.failed) return 0;
    const keyLost = this.keyLost(now);
    if (this.down.size > (this.down.has('keys') ? 1 : 0)) return null;
    if (this.down.has('keys') && !keyLost) return this.keyAt + KEY_LOST_MS - now;
    const since = keyLost ? Math.max(this.since, this.keyAt + KEY_LOST_MS) : this.since;
    return Math.max(0, since + CLEAR_MS - now);
  }

  private unseen(): 'retry' | 'go' | 'off' {
    if (this.failed) return 'retry';
    if (!this.wary) return 'go';
    return !this.locked && this.down.size === 0 ? 'go' : 'off';
  }

  private quietFrom(at: number) {
    this.since = Math.max(this.since, at);
  }

  private keyLost(now: number): boolean {
    return this.down.has('keys') && now - this.keyAt >= KEY_LOST_MS;
  }

  private restart(now: number) {
    this.quietFrom(now);
    this.left.clear();
  }

  private settle(now: number) {
    if (this.keyLost(now)) this.end('keys', this.keyAt + KEY_LOST_MS);
    if (this.locked && !this.failed && this.down.size === 0 && now - this.since >= CLEAR_MS) this.locked = false;
  }
}
