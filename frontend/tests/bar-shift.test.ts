import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { act, createElement, useEffect } from 'react';
import { createRoot } from 'react-dom/client';

await import('./alias.ts');
const { useBarShift, useSteadyWidth } = await import('../src/shared-components/about/useBarShift.ts');

type Watch = { run: () => void; on: boolean; at?: unknown };

async function computer(local = false) {
  const watches: Watch[] = [];
  const frames = new Map<number, () => void>();
  const heard = new Set<() => void>();
  const scrolls: unknown[] = [];
  let last = 0;
  const nothing = () => undefined;
  const box: Record<string, unknown> = { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', addEventListener: nothing, removeEventListener: nothing, childNodes: [], textContent: '' };
  const beside = { width: 236 };
  const root = { dataset: {} as Record<string, string>, scrollHeight: 900, clientHeight: 700, clientWidth: 794, getBoundingClientRect: () => ({ width: overflowY === 'hidden' && root.clientWidth === win.innerWidth ? win.innerWidth - 6 : root.clientWidth }) };
  const page = { height: 5000, getBoundingClientRect: () => ({ height: page.height }) };
  const lines = new Set<unknown>();
  const body = { style: { maxWidth: '', minHeight: '' }, appendChild: (line: unknown) => lines.add(line), removeChild: (line: unknown) => lines.delete(line) };
  const win = {
    innerWidth: 800,
    HTMLIFrameElement: class {},
    scrollY: 600,
    scrollTo: (...to: unknown[]) => scrolls.push(to),
    scrollBy: (...to: unknown[]) => scrolls.push(to),
    addEventListener: (kind: string, run: () => void) => kind === 'resize' && heard.add(run),
    removeEventListener: (kind: string, run: () => void) => kind === 'resize' && heard.delete(run)
  };
  const el = {
    getBoundingClientRect: () => ({ width: (root.clientWidth - beside.width) / (local ? 2 : 1) }),
    get clientWidth() {
      return root.clientWidth - beside.width;
    }
  } as unknown as HTMLElement;
  let overflowY = 'scroll';
  const createLine = () => ({ style: { cssText: '' } });
  const opens: Watch[] = [];
  const watched = (list: Watch[]) =>
    class {
      watch: Watch;
      constructor(run: () => void) {
        this.watch = { run, on: false };
        list.push(this.watch);
      }
      observe(at: unknown) {
        this.watch.on = true;
        this.watch.at = at;
      }
      disconnect() {
        this.watch.on = false;
      }
    };
  const doc = { nodeType: 9, documentElement: root, body, getElementById: () => page, createElement: createLine, addEventListener: nothing, removeEventListener: nothing, activeElement: null, defaultView: win };
  box.ownerDocument = doc;
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    window: win,
    document: doc,
    getComputedStyle: () => ({ overflowY }),
    requestAnimationFrame: (run: () => void) => {
      last += 1;
      frames.set(last, run);
      return last;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),
    MutationObserver: watched(opens),
    ResizeObserver: watched(watches)
  });
  const seen = { width: 0 };
  const tell = (width: number) => {
    seen.width = width;
  };
  const Probe = () => {
    useBarShift();
    const width = useSteadyWidth(el, local);
    useEffect(() => tell(width), [width]);
    return null;
  };
  const tree = createRoot(box as unknown as HTMLElement);
  await act(async () => tree.render(createElement(Probe)));
  const tellAll = (list: Watch[]) => act(async () => list.filter((w) => w.on).forEach((w) => w.run()));
  const measure = () => tellAll(watches);
  const draw = () => {
    const due = [...frames.values()];
    frames.clear();
    due.forEach((run) => run());
  };
  const dialog = async (open: boolean) => {
    overflowY = open ? 'hidden' : 'scroll';
    root.clientWidth = open ? win.innerWidth : win.innerWidth - 6;
    await tellAll(opens);
    await measure();
  };
  const closeSameWidth = async () => {
    overflowY = 'scroll';
    beside.width -= root.clientWidth - (win.innerWidth - 6);
    root.clientWidth = win.innerWidth - 6;
    await tellAll(opens);
    await tellAll(watches.filter((w) => lines.has(w.at)));
  };
  const flip = async (gap: number) => {
    root.clientWidth = win.innerWidth - gap;
    await measure();
  };
  const resize = (width: number, gap: number) => {
    win.innerWidth = width;
    root.clientWidth = width - gap;
    heard.forEach((run) => run());
  };
  const glimpse = async () => {
    const was = overflowY;
    overflowY = 'hidden';
    await tellAll(opens);
    overflowY = was;
    await tellAll(opens);
  };
  const phone = async () => {
    overflowY = 'auto';
    root.clientWidth = win.innerWidth;
    await measure();
  };
  return { win, root, beside, page, style: body.style, lines, frames, scrolls, seen, measure, draw, dialog, closeSameWidth, flip, resize, glimpse, phone, tree, heard, watches: () => [...watches, ...opens] };
}

test('the page is held at its width with the scrollbar, dialog or not', async () => {
  const c = await computer();
  assert.equal(c.style.maxWidth, '794px');
  await c.dialog(true);
  assert.equal(c.style.maxWidth, '794px');
  await c.dialog(false);
  assert.equal(c.style.maxWidth, '794px');
});

test('the page cannot get shorter for a moment while the scrollbar is gone', async () => {
  const c = await computer();
  assert.equal(c.style.minHeight, '');
  await c.dialog(true);
  assert.equal(c.style.minHeight, '5000px');
  await c.dialog(false);
  c.page.height = 40;
  c.draw();
  assert.equal(c.style.minHeight, '5000px');
  c.draw();
  assert.equal(c.style.minHeight, '5000px');
  c.draw();
  assert.equal(c.style.minHeight, '');
  assert.equal(c.frames.size, 0);
});

test('a dialog closed before the page is measured holds the height too', async () => {
  const c = await computer();
  await c.glimpse();
  assert.equal(c.style.minHeight, '5000px');
  for (let i = 0; i < 3; i += 1) c.draw();
  assert.equal(c.style.minHeight, '');
  assert.equal(c.frames.size, 0);
});

test('the width stays held when the scrollbar comes back late', async () => {
  const c = await computer();
  await c.dialog(true);
  await c.dialog(false);
  c.root.clientWidth = c.win.innerWidth;
  await c.measure();
  assert.equal(c.style.maxWidth, '794px');
});

test('a page that changes behind a dialog is followed', async () => {
  const c = await computer();
  await c.dialog(true);
  c.draw();
  assert.equal(c.frames.size, 0);
  c.page.height = 1200;
  await c.measure();
  assert.equal(c.style.minHeight, '1200px');
  c.page.height = 7000;
  await c.measure();
  assert.equal(c.style.minHeight, '7000px');
  c.draw();
  assert.equal(c.frames.size, 0);
});

test('the scroll is never written, so no other scroll is undone', async () => {
  const c = await computer();
  for (const open of [true, false, true, false]) {
    await c.dialog(open);
    c.win.scrollY = open ? 0 : 4000;
    await c.measure();
    c.draw();
    c.draw();
  }
  assert.deepEqual(c.scrolls, []);
});

test('a resized window lets the page out, with a dialog open too', async () => {
  const c = await computer();
  c.win.innerWidth = 1000;
  c.root.clientWidth = 994;
  c.heard.forEach((run) => run());
  assert.equal(c.style.maxWidth, '994px');
  await c.dialog(true);
  c.win.innerWidth = 900;
  c.root.clientWidth = 900;
  c.heard.forEach((run) => run());
  assert.equal(c.style.maxWidth, '894px');
});

test('a scrollbar that takes no room on a computer still holds the height', async () => {
  const c = await computer();
  c.root.clientWidth = c.win.innerWidth;
  await c.measure();
  c.draw();
  await c.glimpse();
  assert.equal(c.style.maxWidth, '');
  assert.equal(c.style.minHeight, '5000px');
  for (let i = 0; i < 3; i += 1) c.draw();
  assert.equal(c.style.minHeight, '');
  assert.equal(c.frames.size, 0);
});

test('a phone holds nothing', async () => {
  const c = await computer();
  await c.phone();
  c.draw();
  await c.glimpse();
  assert.equal(c.style.maxWidth, '');
  assert.equal(c.style.minHeight, '');
  assert.equal(c.frames.size, 0);
});

test('a scrollbar that goes and comes back at once stays', async (t) => {
  const c = await computer();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  c.root.scrollHeight = 700;
  await c.flip(0);
  assert.equal('barStays' in c.root.dataset, false);
  await c.flip(6);
  assert.equal('barStays' in c.root.dataset, true);
  t.mock.timers.tick(5000);
  assert.equal('barStays' in c.root.dataset, true);
  c.resize(900, 6);
  assert.equal('barStays' in c.root.dataset, false);
});

test('a scrollbar the page needs is not held for long', async (t) => {
  const c = await computer();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await c.flip(0);
  await c.flip(6);
  assert.equal('barStays' in c.root.dataset, true);
  t.mock.timers.tick(1000);
  assert.equal('barStays' in c.root.dataset, false);
});

test('a scrollbar that comes back later, or with a dialog, is not held', async (t) => {
  const c = await computer();
  let now = 5000;
  t.mock.method(performance, 'now', () => now);
  await c.dialog(true);
  await c.dialog(false);
  for (let i = 0; i < 4; i += 1) c.draw();
  assert.equal('barStays' in c.root.dataset, false);
  await c.flip(0);
  now += 1500;
  await c.flip(6);
  assert.equal('barStays' in c.root.dataset, false);
});

test('a scrollbar that comes with a resize is held from the second frame', async () => {
  const c = await computer();
  await c.flip(0);
  c.resize(590, 0);
  await c.flip(6);
  assert.equal('barStays' in c.root.dataset, false);
  c.resize(588, 0);
  c.draw();
  c.draw();
  await c.flip(6);
  assert.equal('barStays' in c.root.dataset, true);
  await act(async () => c.tree.unmount());
  assert.equal('barStays' in c.root.dataset, false);
});

test('a width that is measured too early is measured again on the next frame', async () => {
  const c = await computer();
  await c.flip(0);
  assert.equal(c.seen.width, 564);
  c.root.clientWidth = 794;
  await act(async () => c.draw());
  assert.equal(c.seen.width, 558);
  assert.equal(c.style.maxWidth, '794px');
});

test('the editor keeps its layout while a dialog is open, and follows a real resize', async () => {
  const c = await computer();
  assert.equal(c.seen.width, 558);
  await c.dialog(true);
  assert.equal(c.seen.width, 558);
  await c.dialog(false);
  assert.equal(c.seen.width, 558);
  await c.dialog(true);
  c.win.innerWidth = 1000;
  c.root.clientWidth = 1000;
  await c.measure();
  assert.equal(c.seen.width, 764);
});

for (const local of [false, true])
  test(`${local ? 'a page that is only read' : 'the editor'} follows a text size changed behind a dialog once it closes`, async () => {
    const c = await computer(local);
    assert.equal(c.seen.width, 558);
    await c.dialog(true);
    c.beside.width = 258;
    await c.measure();
    assert.equal(c.seen.width, 558, 'the layout switches while the dialog is open');
    await c.closeSameWidth();
    assert.equal(c.root.clientWidth, 794);
    assert.equal(c.seen.width, 542, 'the layout still goes by the width from before the dialog');
  });

test('a scrollbar that goes without a dialog changes the width', async () => {
  const c = await computer();
  c.root.clientWidth = c.win.innerWidth;
  await c.measure();
  assert.equal(c.seen.width, 564);
});

test('nothing is held or watched once the page is gone', async () => {
  const c = await computer();
  await c.dialog(true);
  assert.ok(c.lines.size > 0);
  await act(async () => c.tree.unmount());
  c.draw();
  assert.deepEqual(c.style, { maxWidth: '', minHeight: '' });
  assert.equal(c.lines.size, 0);
  assert.equal(c.heard.size, 0);
  assert.equal(c.frames.size, 0);
  assert.ok(c.watches().every((w) => !w.on));
});

test('a page that is only read keeps its place and its layout too', () => {
  const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
  assert.match(read('app/profile/ProfilePage.tsx'), /usePage\(name\);\n\s+useBarShift\(\);/);
  assert.match(read('app/about-me/AboutMePage.tsx'), /useLivePage\(name\);\n\s+useBarShift\(\);/);
  assert.match(read('shared-components/about/PageView.tsx'), /const width = useSteadyWidth\(frame, true\);/);
});

test('a page that is only read measures its own width, not the scaled one', async () => {
  const c = await computer(true);
  assert.equal(c.seen.width, 558);
  await c.dialog(true);
  assert.equal(c.seen.width, 558);
  c.win.innerWidth = 1000;
  c.root.clientWidth = 1000;
  await c.measure();
  assert.equal(c.seen.width, 764);
});

test('the editor keeps its layout, and leaves the hold to the page it is on', () => {
  const editor = readFileSync(new URL('../src/shared-components/about/AboutEditor.tsx', import.meta.url), 'utf8');
  assert.match(editor, /const width = useSteadyWidth\(frame\);/);
  assert.doesNotMatch(editor, /useBarShift\(/);
});
