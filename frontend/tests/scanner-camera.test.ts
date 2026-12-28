import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, mock, test } from 'node:test';

import { type Box, createElement, mount, nothing, page, type Press, wait } from './fake-dialog.ts';

let refused = false;
let fileComes: Promise<void> = Promise.resolve();
let asked = 0;
Object.assign(globalThis, { readerFile: () => fileComes });
registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== 'jsqr') return next(specifier, context);
    asked += 1;
    if (refused) throw new TypeError('Importing a module script failed.');
    return { url: `data:text/javascript,await globalThis.readerFile(); export default () => null; //${asked}`, shortCircuit: true };
  }
});

const heard = new Set<() => void>();
Object.assign(page, {
  visibilityState: 'visible',
  addEventListener: (name: string, run: () => void) => void (name === 'visibilitychange' && heard.add(run)),
  removeEventListener: (name: string, run: () => void) => void (name === 'visibilitychange' && heard.delete(run))
});
const show = (state: 'visible' | 'hidden') => {
  page.visibilityState = state;
  heard.forEach((run) => run());
};

const cameras: { on: boolean }[] = [];
let cameraComes: Promise<void> = Promise.resolve();
const getUserMedia = async () => {
  await cameraComes;
  const camera = { on: true };
  cameras.push(camera);
  return { getTracks: () => [{ stop: () => void (camera.on = false) }] };
};
Object.assign(globalThis, { isSecureContext: true });
Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: { getUserMedia } }, configurable: true });

const { LinkScanner } = await import('../src/shared-components/shield/LinkScanner.tsx');

const held = () => {
  let come = nothing as () => void;
  return { until: new Promise<void>((done) => (come = done)), come: () => come() };
};
const files = async () => {
  for (let i = 0; i < 20; i += 1) await new Promise((done) => setImmediate(done));
  await wait(100);
};

let drop: () => Promise<void> = async () => undefined;
afterEach(async () => {
  await drop();
  refused = false;
  fileComes = cameraComes = Promise.resolve();
  page.visibilityState = 'visible';
  cameras.length = 0;
});

async function open() {
  const at = mount();
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  drop = at.drop;
  await at.draw(createElement(LinkScanner, { onFound: nothing, onType: nothing, onPaste: nothing }));
  const all = () => at.root.all();
  const words = (node: Box) => String(node.props.children);
  for (const node of all()) if (node.nodeName === 'VIDEO') Object.assign(node, { play: async () => undefined });
  const button = (what: (node: Box) => boolean) => all().find((node) => node.nodeName === 'BUTTON' && what(node));
  const again = () => button((node) => words(node) === 'try again');
  const press = async (node: Box | undefined) => {
    assert.ok(node);
    (node.props.onClick as Press)({ currentTarget: node, target: node, stopPropagation: nothing, preventDefault: nothing });
    await files();
  };
  return {
    seen: () => ({
      state: all().find((node) => node.props.id === 'shield-scan')?.props['data-state'],
      said: all().find((node) => node.props.id === 'shield-scan-status')?.props.children ?? '',
      again: !!again(),
      on: cameras.filter((camera) => camera.on).length
    }),
    start: () => press(button((node) => node.props.id === 'shield-scan-start')),
    again: () => press(again())
  };
}

const LIVE = { state: 'live', said: '', again: false, on: 1 };
const ASK = { state: 'ask', said: '', again: false, on: 0 };
const STOPPED = { state: 'timeout', said: 'scanner stopped', again: true, on: 0 };

test('a reader file that does not load stops the camera and says so, and try again asks for it anew', async () => {
  refused = true;
  const scanner = await open();
  await scanner.start();
  assert.deepEqual(scanner.seen(), STOPPED);
  const before = asked;
  refused = false;
  await scanner.again();
  assert.ok(asked > before);
  assert.deepEqual(scanner.seen(), LIVE);
});

test('a page hidden before the camera is given keeps no camera on', async () => {
  const camera = held();
  cameraComes = camera.until;
  const scanner = await open();
  await scanner.start();
  show('hidden');
  camera.come();
  await files();
  assert.equal(cameras.length, 1);
  assert.deepEqual(scanner.seen(), ASK);
});

test('a page hidden and back before the camera is given still scans', async () => {
  const camera = held();
  cameraComes = camera.until;
  const scanner = await open();
  await scanner.start();
  show('hidden');
  show('visible');
  camera.come();
  await files();
  assert.deepEqual(scanner.seen(), LIVE);
});

test('a page hidden while the reader file is on its way stops the camera for good', async () => {
  const file = held();
  fileComes = file.until;
  const scanner = await open();
  await scanner.start();
  show('hidden');
  await files();
  assert.deepEqual(scanner.seen(), ASK);
  file.come();
  await files();
  assert.deepEqual(scanner.seen(), ASK);
  assert.equal(cameras.length, 1);
});

test('a reader file that never comes stops the camera at the same limit as a scan', async () => {
  const file = held();
  fileComes = file.until;
  const scanner = await open();
  await scanner.start();
  await wait(119_000);
  assert.equal(scanner.seen().on, 1);
  await wait(2_000);
  assert.deepEqual(scanner.seen(), STOPPED);
  file.come();
  await files();
  assert.deepEqual(scanner.seen(), STOPPED);
});

test('a running scanner stops when the page is hidden and after two minutes', async () => {
  const scanner = await open();
  await scanner.start();
  assert.deepEqual(scanner.seen(), LIVE);
  show('hidden');
  await files();
  assert.deepEqual(scanner.seen(), ASK);
  show('visible');
  await scanner.start();
  assert.deepEqual(scanner.seen(), LIVE);
  await wait(121_000);
  assert.deepEqual(scanner.seen(), STOPPED);
});
