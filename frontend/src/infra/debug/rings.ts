export type RunKind = 'chat' | 'say';
export type MetricGroup = 'chat' | 'api';

export interface Metric {
  key: string;
  group: MetricGroup;
  label: string;
  kind: RunKind;
  phase: string;
}

export const METRICS: readonly Metric[] = [
  { key: 'chat-history', group: 'chat', label: 'first lines', kind: 'chat', phase: 'history' },
  { key: 'chat-subbed', group: 'chat', label: 'chat live', kind: 'chat', phase: 'subbed' },
  { key: 'chat-first-line', group: 'chat', label: 'first chat line', kind: 'chat', phase: 'first-line' },
  { key: 'say-ack', group: 'chat', label: 'say ack', kind: 'say', phase: 'ack' }
];

export const METRIC_GROUPS: readonly MetricGroup[] = ['chat'];
export const METRIC_SIZE = 100;
export const ROUTE_MAX = 60;
export class MetricRing {
  readonly buf: Float64Array;
  head = 0;
  count = 0;

  constructor(size = METRIC_SIZE) {
    this.buf = new Float64Array(size);
  }

  push(v: number): void {
    this.buf[this.head] = v;
    this.head = (this.head + 1) % this.buf.length;
    if (this.count < this.buf.length) this.count++;
  }

  values(): number[] {
    const size = this.buf.length;
    const out: number[] = [];
    for (let i = 0; i < this.count; i++) out.push(this.buf[(this.head - this.count + i + size) % size]!);
    return out;
  }

  clear(): void {
    this.buf.fill(0);
    this.head = 0;
    this.count = 0;
  }
}

export class Timings {
  readonly rings = new Map<string, MetricRing>();

  add(kind: RunKind, start: number, phases: readonly (readonly [string, number])[]): void {
    for (const m of METRICS) {
      if (m.kind !== kind) continue;
      const hit = phases.find(([name]) => name === m.phase);
      if (!hit) continue;
      let ring = this.rings.get(m.key);
      if (!ring) {
        ring = new MetricRing();
        this.rings.set(m.key, ring);
      }
      ring.push(Math.max(0, hit[1] - start));
    }
  }

  values(key: string): number[] {
    return this.rings.get(key)?.values() ?? [];
  }

  drop(key: string): boolean {
    const ring = this.rings.get(key);
    if (!ring) return false;
    ring.clear();
    return this.rings.delete(key);
  }

  size(): number {
    let n = 0;
    for (const ring of this.rings.values()) n += ring.count;
    return n;
  }

  clear(): void {
    for (const ring of this.rings.values()) ring.clear();
    this.rings.clear();
  }
}

export interface RouteRings {
  ms: MetricRing;
  status: MetricRing;
}

export class RouteTimings {
  readonly routes = new Map<string, RouteRings>();
  readonly max: number;

  constructor(max = ROUTE_MAX) {
    this.max = max;
  }

  add(key: string, status: number, ms: number): void {
    let rings = this.routes.get(key);
    if (rings) {
      this.routes.delete(key);
    } else {
      rings = { ms: new MetricRing(), status: new MetricRing() };
      if (this.routes.size >= this.max) {
        const oldest = this.routes.keys().next().value;
        if (oldest !== undefined) this.routes.delete(oldest);
      }
    }
    this.routes.set(key, rings);
    rings.ms.push(Math.max(0, ms));
    rings.status.push(status);
  }

  values(key: string): number[] {
    return this.routes.get(key)?.ms.values() ?? [];
  }

  errors(key: string): number {
    let n = 0;
    for (const s of this.routes.get(key)?.status.values() ?? []) if (s === 0 || s >= 400) n++;
    return n;
  }

  drop(key: string): boolean {
    const rings = this.routes.get(key);
    if (!rings) return false;
    rings.ms.clear();
    rings.status.clear();
    return this.routes.delete(key);
  }

  size(): number {
    let n = 0;
    for (const rings of this.routes.values()) n += rings.ms.count;
    return n;
  }

  clear(): void {
    for (const rings of this.routes.values()) {
      rings.ms.clear();
      rings.status.clear();
    }
    this.routes.clear();
  }
}
