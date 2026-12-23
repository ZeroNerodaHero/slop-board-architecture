import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { act, createElement, useEffect } from 'react';
import { createRoot } from 'react-dom/client';

import { useBarShift, useSteadyWidth } from '../src/shared-components/about/useBarShift.ts';

type Watch = { run: () => void; on: boolean };

async function computer(local = false) {
  const watches: Watch[] = [];
  const frames: (() => void)[] = [];
  const heard = new Set<() => void>();
  const nothing = () => undefined;
  const box: Record<string, unknown> = { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', addEventListener: nothing, removeEventListener: nothing, childNodes: [], textContent: '' };
  const root = { clientWidth: 794 };
  const win = {
    innerWidth: 800,
    HTMLIFrameElement: class {},
    scrollY: 0,
    end: 5000,
    scrollTo: ({ top }: { top: number }) => (win.scrollY = Math.min(top, win.end)),
    addEventListener: (kind: string, run: () => void) => kind === 'scroll' && heard.add(run),
    removeEventListener: (kind: string, run: () => void) => kind === 'scroll' && heard.delete(run)
  };
  const el = {
    getBoundingClientRect: () => ({ width: (root.clientWidth - 236) / (local ? 2 : 1) }),
    get clientWidth() {
      return root.clientWidth - 236;
    }
  } as unknown as HTMLElement;
  let overflowY = 'scroll';
  const doc = { nodeType: 9, documentElement: root, addEventListener: nothing, removeEventListener: nothing, activeElement: null, defaultView: win };
  box.ownerDocument = doc;
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    window: win,
    document: doc,
    getComputedStyle: () => ({ overflowY }),
    requestAnimationFrame: (run: () => void) => frames.push(run),
    cancelAnimationFrame: nothing,
    ResizeObserver: class {
      watch: Watch;
      constructor(run: () => void) {
        this.watch = { run, on: false };
        watches.push(this.watch);
      }
      observe() {
        this.watch.on = true;
      }
      disconnect() {
        this.watch.on = false;
      }
    }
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
  const scroll = (to: number) => {
    win.scrollY = to;
    heard.forEach((run) => run());
  };
  const measure = () => act(async () => watches.filter((w) => w.on).forEach((w) => w.run()));
  const dialog = async (open: boolean) => {
    overflowY = open ? 'hidden' : 'scroll';
    root.clientWidth = open ? win.innerWidth : win.innerWidth - 6;
    scroll(0);
    await measure();
  };
  return { win, root, frames, seen, scroll, measure, dialog, tree, heard, watches };
}

test('a dialog that takes the scrollbar away leaves the editor where it was', async () => {
  const c = await computer();
  c.scroll(600);
  await c.dialog(true);
  assert.equal(c.win.scrollY, 600);
  await c.dialog(false);
  assert.equal(c.win.scrollY, 600);
  c.win.scrollY = 0;
  c.frames.at(-1)?.();
  assert.equal(c.win.scrollY, 600);
});

test('a shorter page ends at its end', async () => {
  const c = await computer();
  c.scroll(1200);
  await c.dialog(true);
  c.win.end = 549;
  await c.dialog(false);
  assert.equal(c.win.scrollY, 549);
});

test('a resized window, and a page scrolled on purpose, are left alone', async () => {
  const c = await computer();
  c.scroll(600);
  c.win.innerWidth = 700;
  c.root.clientWidth = 694;
  c.win.scrollY = 40;
  await c.measure();
  assert.equal(c.win.scrollY, 40);
  c.scroll(40);
  c.scroll(12);
  await c.dialog(true);
  assert.equal(c.win.scrollY, 12);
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

test('nothing is watched once the editor is gone', async () => {
  const c = await computer();
  await act(async () => c.tree.unmount());
  assert.equal(c.heard.size, 0);
  assert.ok(c.watches.every((w) => !w.on));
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

test('the editor uses both', () => {
  const editor = readFileSync(new URL('../src/shared-components/about/AboutEditor.tsx', import.meta.url), 'utf8');
  assert.match(editor, /const width = useSteadyWidth\(frame\);\n\s+useBarShift\(\);/);
});
