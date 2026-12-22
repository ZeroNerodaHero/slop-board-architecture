import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

import { TAB_DEAD_MS } from '../src/infra/rt/wire.ts';
import { FakeSocket } from './rt-harness.ts';

await import('./alias.ts');

const sockets: FakeSocket[] = [];
const heardByWindow = new Map<string, (e: object) => void>();
const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
Object.assign(globalThis, { window: globalThis, document: page, __BUILD__: 'b1', location: new URL('http://local/board/tech') });
Object.assign(globalThis, { addEventListener: (type: string, fn: (e: object) => void) => heardByWindow.set(type, fn), removeEventListener: () => undefined });
Object.assign(globalThis, {
  WebSocket: class extends FakeSocket {
    constructor() {
      super();
      sockets.push(this);
    }
  }
});
globalThis.fetch = (async () => new Response('{"id":null,"name":null}')) as typeof fetch;

const { acquireTopic, listenTopic, startRt } = await import('../src/infra/rt/client.ts');
const { loadMe } = await import('../src/infra/atoms/auth-atoms.ts');

mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] });
await loadMe();
startRt();
acquireTopic('chat:cats');
const got: unknown[] = [];
listenTopic('chat:cats', (frame) => got.push(frame.text));

const link = () => sockets.at(-1)!;
const settle = () => new Promise((done) => setImmediate(done));

function up() {
  link().opened();
  link().hear({ type: 'ready', v: 1, beat: 20000 });
}

function idle(ms: number) {
  for (let done = 0; done < ms; done += 5_000) {
    mock.timers.tick(5_000);
    link().hear({ type: 'beat', at: 0 });
  }
}

test('without a shared worker a page left alone for minutes still hears its topics', async () => {
  await settle();
  up();
  idle(TAB_DEAD_MS * 5);
  assert.deepEqual(link().lastSub()?.topics, ['chat:cats']);
  link().hear({ type: 'message', topic: 'chat:cats', id: '1-0', text: 'still here' });
  assert.deepEqual(got, ['still here']);
});

test('without a shared worker a page back from the page cache opens one new socket for its topics', async () => {
  const old = link();
  const before = sockets.length;
  heardByWindow.get('pagehide')!({ persisted: true });
  heardByWindow.get('pageshow')!({ persisted: true });
  await settle();
  await settle();
  assert.equal(sockets.length, before + 1);
  assert.notEqual(old.closedBy, null, 'the old one is closed');
  up();
  assert.deepEqual(link().lastSub()?.topics, ['chat:cats']);
  link().hear({ type: 'message', topic: 'chat:cats', id: '2-0', text: 'back' });
  assert.deepEqual(got, ['still here', 'back']);
});
