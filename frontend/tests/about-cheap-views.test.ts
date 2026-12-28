import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

import type { Room } from '../src/shared-components/about/drawing-cost.ts';

registerHooks({
  resolve(specifier, context, next) {
    if (!specifier.startsWith('.') || !context.parentURL?.includes('/frontend/src/')) return next(specifier, context);
    const base = new URL(specifier, context.parentURL).href;
    return next([`${base}.ts`, `${base}.tsx`].find((href) => existsSync(fileURLToPath(href))) ?? base, context);
  },
  load(url, context, next) {
    if (!url.endsWith('.tsx')) return next(url, context);
    if (url.endsWith('/about/RichText.tsx'))
      return { format: 'module', source: 'import { useRoom } from "./room"; export const EMPTY_HINT = ""; export const RichText = () => { globalThis.rooms.push(useRoom()); return null };', shortCircuit: true };
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true };
  }
});
await import('./alias.ts');

class Piece {
  parent: Piece | null = null;
  childNodes: Piece[] = [];
  nodeName: string;
  data: string;
  constructor(nodeName: string, data = '') {
    this.nodeName = nodeName;
    this.data = data;
  }
  get nodeType(): number {
    return this.nodeName === '#text' ? 3 : 1;
  }
  get tagName(): string {
    return this.nodeName;
  }
  get textContent(): string {
    return this.data + this.childNodes.map((kid) => kid.textContent).join('');
  }
  getAttribute(): null {
    return null;
  }
  replaceChildren(...kids: (Piece | string)[]) {
    this.childNodes = kids.map((kid) => (typeof kid === 'string' ? new Piece('#text', kid) : kid));
    for (const kid of this.childNodes) kid.parent = this;
  }
  replaceWith(...kids: (Piece | string)[]) {
    const around = this.parent!.childNodes;
    const at = around.indexOf(this);
    this.parent!.replaceChildren(...around.slice(0, at), ...kids, ...around.slice(at + 1));
  }
  remove() {
    this.replaceWith();
  }
}
const parse = (html: string) => {
  const body = new Piece('BODY');
  let at = body;
  for (const [part, close, name] of html.matchAll(/<(\/?)([a-z0-9]+)[^>]*>|[^<]+/g)) {
    if (close) at = at.parent!;
    else {
      const kid = name ? new Piece(name.toUpperCase()) : new Piece('#text', part);
      kid.parent = at;
      at.childNodes.push(kid);
      if (name && name !== 'br') at = kid;
    }
  }
  return { body };
};
const rooms: Room[] = [];
Object.assign(globalThis, {
  rooms,
  window: { innerWidth: 1_280, addEventListener: () => undefined },
  Element: Piece,
  Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
  document: { addEventListener: () => undefined, createElement: (name: string) => new Piece(name.toUpperCase()) },
  DOMParser: class {
    parseFromString = parse;
  }
});

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { BlockView } = await import('../src/shared-components/about/BlockView.tsx');
const { EditorCell } = await import('../src/shared-components/about/EditorCell.tsx');
const { HtmlView } = await import('../src/shared-components/about/HtmlView.tsx');
const { PageView } = await import('../src/shared-components/about/PageView.tsx');
const { CellRoom } = await import('../src/shared-components/about/room.tsx');
const { markdownToHtml } = await import('../src/infra/about-blocks.ts');
const { editorWidth } = await import('../src/shared-components/about/editor-room.ts');
const { NO_LIMITS, roomOf } = await import('../src/shared-components/about/drawing-cost.ts');

const fill = (unit: string, n = 9_900) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
const HEAVY = fill('ب');
const WORDS = fill('we walked along the river ');
const LOOKS = { phone: 'full', fill: 'card', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '', font: 'geist', align: 'left', valign: 'top', pad: 12 };
const block = (over: object) => ({ ...LOOKS, id: 'tttttttt100', kind: 'text', col: 1, row: 1, w: 16, h: 2, href: '', title: '', sub: '', md: '', file: 0, bg: 0, ...over });
const meta = { followers: 0, joined: null, avatar: null, socials: { layout: 'row', size: 'medium', links: [] } };
const draw = (view: unknown, props: object) => renderToStaticMarkup(createElement(view as 'div', props));
const breaks = (html: string) => html.split('<wbr/>').length - 1;

beforeEach(() => {
  rooms.length = 0;
});

test('a text gets breaks only when it takes the browser too long', () => {
  const view = (md: string, limits: object = NO_LIMITS) => draw(CellRoom, { width: 1_000, share: 1, pad: 12, limits, children: createElement(HtmlView, { html: markdownToHtml(md) }) });
  assert.ok(breaks(view(HEAVY)) > 100);
  assert.equal(breaks(view(WORDS)), 0);
  assert.equal(breaks(view(fill('ب', 1_000))), 0);
  assert.equal(breaks(view(HEAVY, { ...NO_LIMITS, calm: true })), 0);
  assert.ok(view(fill('- a\n', 2_000), { ...NO_LIMITS, parts: 100 }).includes('…'));
});

test('a day of a schedule gets breaks only when it takes the browser too long', () => {
  const view = (day: string) => draw(CellRoom, { width: 1_000, share: 1, pad: 12, limits: NO_LIMITS, children: createElement(BlockView, { b: block({ kind: 'schedule', days: Array<string>(7).fill(day) }), name: 'ann', meta } as never) });
  assert.ok(breaks(view(HEAVY)) > 100);
  assert.equal(breaks(view(WORDS)), 0);
  assert.equal(breaks(view(fill('ب', 2_000))), 0);
});

test('a page of thousands of lines draws only its share of them', () => {
  const page = (count: number) =>
    draw(PageView, { blocks: Array.from({ length: count }, (_, i) => block({ id: `tttttttt${100 + i}`, row: 1 + 2 * i, md: fill('- a\n') })), cols: 16, meta, name: 'ann', id: 'about' });
  const lines = (html: string) => html.split('<li>').length - 1;
  assert.equal(lines(page(1)), 2_475);
  const all = lines(page(24));
  assert.ok(all > 24 * 1_500 && all < 24 * 2_000, `${all}`);
});

test('a block in the editor has the room of its own columns', () => {
  const props = { name: 'ann', meta, rows: 4, on: false, ghost: false, keyMove: false, tools: false, roomW: 0, roomH: 0, landed: false, born: false, dropOn: false, busy: null, pill: null, docked: true, limits: NO_LIMITS, h: {} };
  for (const [w, cols] of [
    [4, 16],
    [16, 16],
    [1, 32]
  ] as const) {
    draw(EditorCell, { ...props, cols, b: block({ w, pad: 0 }) });
    assert.deepEqual(rooms.pop(), roomOf(editorWidth(true), w / cols, 0));
  }
});
