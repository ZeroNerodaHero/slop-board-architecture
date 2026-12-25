import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';

import { WORKER_WAIT_MS } from '../src/infra/rt/wire.ts';
import { FakeSocket } from './rt-harness.ts';

await import('./alias.ts');

const nothing = () => undefined;
const heardByWindow = new Map<string, (e: object) => void>();
const reports: { kind: string; message: string }[] = [];
let ownSockets = 0;

class Port {
  onmessage: ((e: { data: object }) => void) | null = null;
  got: string[] = [];
  start() {}
  close() {}
  postMessage(msg: { kind: string }) {
    this.got.push(msg.kind);
  }
  answer() {
    this.onmessage?.({ data: { kind: 'phase', phase: 'open' } });
  }
}

const ports: Port[] = [];
Object.assign(globalThis, {
  window: globalThis,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
  __BUILD__: 'b1',
  location: new URL('http://local/board'),
  addEventListener: (type: string, fn: (e: object) => void) => heardByWindow.set(type, fn),
  removeEventListener: nothing,
  SharedWorker: class {
    port = new Port();
    constructor() {
      ports.push(this.port);
    }
  },
  WebSocket: class extends FakeSocket {
    constructor() {
      super();
      ownSockets += 1;
    }
  }
});
Object.defineProperty(navigator, 'sendBeacon', { value: (_path: string, body: string) => !!reports.push(JSON.parse(body)) });
globalThis.fetch = (async () => new Response('{"id":null,"name":null}')) as typeof fetch;

const { rtTransportAtom, startRt } = await import('../src/infra/rt/client.ts');
const { loadMe } = await import('../src/infra/atoms/auth-atoms.ts');
const { store } = await import('../src/infra/store.ts');

let now = 0;
let ids = 0;
let timers: { id: number; at: number; run: () => void }[] = [];
mock.method(globalThis, 'setTimeout', (run: () => void, ms = 0) => {
  timers.push({ id: ++ids, at: now + ms, run });
  return ids;
});
mock.method(globalThis, 'clearTimeout', (id: number) => {
  timers = timers.filter((one) => one.id !== id);
});
mock.method(globalThis, 'setInterval', nothing);
mock.method(Date, 'now', () => now);

function due() {
  const ready = timers.filter((one) => one.at <= now).sort((a, b) => a.at - b.at || a.id - b.id);
  timers = timers.filter((one) => one.at > now);
  for (const one of ready) one.run();
}

function busy(ms: number) {
  now += ms;
  due();
}

function free(ms: number) {
  for (let done = 0; done < ms; done += 10) busy(10);
}

const settle = () => new Promise((done) => setImmediate(done));

await loadMe();
startRt();

beforeEach(async () => {
  timers = [];
  now += 60_000;
  reports.length = 0;
  ownSockets = 0;
  store.set(rtTransportAtom, 'none');
  heardByWindow.get('pageshow')!({ persisted: true });
  await settle();
  assert.equal(store.get(rtTransportAtom), 'worker');
});

const port = () => ports.at(-1)!;

test('a page busy past the wait keeps the worker that answers right after', async () => {
  busy(WORKER_WAIT_MS + 500);
  free(60);
  port().answer();
  free(WORKER_WAIT_MS * 2);
  await settle();
  assert.deepEqual(reports, []);
  assert.equal(ownSockets, 0);
  assert.equal(store.get(rtTransportAtom), 'worker');
});

test('a page busy twice in a row keeps the worker that answers after the second time', async () => {
  busy(WORKER_WAIT_MS + 100);
  busy(400);
  free(60);
  port().answer();
  free(WORKER_WAIT_MS * 2);
  await settle();
  assert.deepEqual(reports, []);
  assert.equal(ownSockets, 0);
  assert.equal(store.get(rtTransportAtom), 'worker');
});

test('a worker that never answers a free page is given up after the wait, once', async () => {
  free(WORKER_WAIT_MS - 50);
  assert.equal(store.get(rtTransportAtom), 'worker');
  free(100);
  await settle();
  assert.equal(store.get(rtTransportAtom), 'tab');
  assert.deepEqual(
    reports.map((one) => [one.kind, one.message]),
    [['soft', `rt: the rt worker did not answer in ${WORKER_WAIT_MS}ms. a socket for this tab instead`]]
  );
  assert.equal(ownSockets, 1);
  assert.ok(port().got.includes('bye'));
});
