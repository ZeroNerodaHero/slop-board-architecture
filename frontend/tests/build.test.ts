import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

import './alias.ts';

const asked: string[] = [];
const page = (content?: string) => ({ querySelector: (selector: string) => (asked.push(selector), content === undefined ? null : { content }) });
const reports: { build: string }[] = [];
Object.assign(globalThis, { document: page('aa18f3d'), location: new URL('http://local/') });
Object.defineProperty(navigator, 'sendBeacon', { value: (_path: string, body: string) => !!reports.push(JSON.parse(body)) });

const { BUILD, buildOf, workerNameOf } = await import('../src/infra/build.ts');
const { report } = await import('../src/infra/report.ts');
const { newerBuild } = await import('../src/infra/update-check.ts');

test('a page knows its release from its own head', () => {
  assert.equal(BUILD, 'aa18f3d');
  assert.deepEqual([...new Set(asked)], ['meta[name="build"]']);
});

test('an error report carries the release of the page', () => {
  report('error', new Error('boom'));
  assert.deepEqual(reports.map((r) => r.build), ['aa18f3d']);
});

test('a page with no release still runs and never asks for a reload', () => {
  for (const none of [undefined, {}, page(), page(''), page('  '), { querySelector: () => ({}) }]) {
    assert.equal(buildOf(none), 'dev');
    assert.equal(newerBuild(buildOf(none), { build: 'bb29c4e' }), null);
  }
});

test('the shared worker answers for the release in its name', async () => {
  const scope: { name: string; location: URL; onconnect?: (e: { ports: object[] }) => void } = { name: workerNameOf(BUILD), location: new URL('http://local/assets/rt.worker.js') };
  Object.assign(globalThis, { self: scope, WebSocket: class {} });
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  await import('../src/infra/rt.worker.ts');

  const attach = (build: string) => {
    const got: { kind: string; build?: string }[] = [];
    const port = { onmessage: null as unknown as (e: { data: object }) => void, postMessage: (msg: { kind: string }) => got.push(msg), start() {}, close() {} };
    scope.onconnect!({ ports: [port] });
    port.onmessage({ data: { kind: 'attach', build } });
    return got[0];
  };
  assert.deepEqual(attach('bb29c4e'), { kind: 'stale', build: 'aa18f3d' });
  assert.equal(attach('aa18f3d')?.kind, 'phase');
});
