import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { after, afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

import type { AboutBlock } from '../src/infra/about-blocks.ts';

const STUBS: Record<string, string> = {
  'about/AboutGrid.tsx': 'export const PHONE_AT = 560; export const useWidth = () => 800; export const GridFrame = () => null; export const cellStyle = () => ({});',
  'about/PresetParts.tsx': 'export const splitSide = (name) => name; export const SplitPublish = ({ children }) => children;',
  'about/AboutPreview.tsx': 'export const AboutPreview = () => null;',
  'about/AboutSettings.tsx': 'export const AboutSettings = () => null;',
  'shared-components/Tooltip.tsx': 'export const Tooltip = ({ children }) => children;',
  'shared-components/MenuButton.tsx': 'export const MenuButton = () => null;'
};

registerHooks({
  resolve(specifier, context, next) {
    if (!/^\.{1,2}\//.test(specifier) || !context.parentURL?.includes('/src/') || /\.\w+$/.test(specifier)) return next(specifier, context);
    try {
      return next(`${specifier}.ts`, context);
    } catch {
      return next(`${specifier}.tsx`, context);
    }
  },
  load(url, context, next) {
    const stub = Object.keys(STUBS).find((end) => url.endsWith(`/${end}`));
    if (stub) return { format: 'module', source: STUBS[stub]!, shortCircuit: true };
    if (!url.endsWith('.tsx')) return next(url, context);
    const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext };
    return { format: 'module', source: ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), { compilerOptions }).outputText, shortCircuit: true };
  }
});
await import('./alias.ts');

const nothing = () => undefined;
class Watcher {
  observe = nothing;
  unobserve = nothing;
  disconnect = nothing;
}
type Props = Record<string, (e: unknown) => void>;
let closedOnScreen: string[] = [];
let frame: Promise<void> | null = null;
class Node {
  nodeType = 1;
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  style = { setProperty: nothing, removeProperty: nothing };
  dataset = {};
  addEventListener = nothing;
  removeEventListener = nothing;
  scrollTo = nothing;
  parentNode: Node | null = null;
  kids: Node[] = [];
  attrs = new Map<string, string>();
  words = '';
  open = false;
  opener: Node | null = null;
  nodeName: string;
  tagName: string;
  constructor(name: string) {
    this.nodeName = name.toUpperCase();
    this.tagName = this.nodeName;
  }
  get ownerDocument() {
    return page;
  }
  get id() {
    return this.attrs.get('id') ?? '';
  }
  get textContent(): string {
    return this.words + this.kids.map((kid) => kid.textContent).join('');
  }
  set textContent(text: string) {
    this.kids = [];
    this.words = text;
  }
  set nodeValue(text: string) {
    this.words = text;
  }
  get onScreen(): boolean {
    return this === body || (this.parentNode?.onScreen ?? false);
  }
  get props(): Props {
    return (this as unknown as Record<string, Props>)[Object.keys(this).find((key) => key.startsWith('__reactProps$'))!]!;
  }
  setAttribute(name: string, value: unknown) {
    this.attrs.set(name, String(value));
  }
  removeAttribute(name: string) {
    this.attrs.delete(name);
  }
  hasAttribute(name: string) {
    return this.attrs.has(name);
  }
  appendChild(kid: Node) {
    return this.insertBefore(kid, null);
  }
  insertBefore(kid: Node, before: Node | null) {
    kid.parentNode?.removeChild(kid);
    this.kids.splice(before ? this.kids.indexOf(before) : this.kids.length, 0, kid);
    kid.parentNode = this;
    return kid;
  }
  removeChild(kid: Node) {
    this.kids = this.kids.filter((one) => one !== kid);
    kid.parentNode = null;
    return kid;
  }
  all(): Node[] {
    return this.kids.flatMap((kid) => [kid, ...kid.all()]);
  }
  querySelector(asked: string) {
    return this.all().find((one) => `#${one.id}` === asked) ?? null;
  }
  querySelectorAll() {
    return [];
  }
  contains(node: Node | null): boolean {
    return node === this || (node?.parentNode ? this.contains(node.parentNode) : false);
  }
  closest(asked: string): Node | null {
    if (asked !== '[data-sheet]') return null;
    return this.attrs.has('data-sheet') ? this : (this.parentNode?.closest(asked) ?? null);
  }
  setPointerCapture = nothing;
  getBoundingClientRect() {
    return { top: 0, left: 0, width: 0, height: 0 };
  }
  focus() {
    const top = body.all().findLast((one) => one.open);
    if (this.onScreen && !this.attrs.has('disabled') && (!top || top.contains(this))) page.activeElement = this;
  }
  showModal() {
    this.opener = page.activeElement;
    this.open = true;
  }
  close() {
    if (!this.open) return;
    this.open = false;
    this.opener?.focus();
    void (frame ?? Promise.resolve()).then(() => {
      if (!this.onScreen) return;
      closedOnScreen.push(this.id);
      this.props.onClose!({ stopPropagation: nothing });
    });
  }
}
const body = new Node('body');
const page = {
  nodeType: 9,
  nodeName: '#document',
  addEventListener: nothing,
  removeEventListener: nothing,
  activeElement: null as Node | null,
  createElement: (name: string) => new Node(name),
  createElementNS: (_: string, name: string) => new Node(name),
  createTextNode: (text: string) => Object.assign(new Node('#text'), { nodeType: 3, words: text }),
  querySelector: () => null,
  querySelectorAll: () => [],
  getElementById: () => null,
  visibilityState: 'visible',
  fonts: [],
  documentElement: Object.assign(new Node('html'), { classList: { toggle: nothing, add: nothing, remove: nothing } }),
  body
};
const disk = new Map<string, string>();
let small = false;
Object.assign(globalThis, {
  window: globalThis,
  document: page,
  localStorage: {
    get length() {
      return disk.size;
    },
    key: (i: number) => [...disk.keys()][i] ?? null,
    getItem: (key: string) => disk.get(key) ?? null,
    setItem: (key: string, value: string) => void disk.set(key, value),
    removeItem: (key: string) => void disk.delete(key)
  },
  location: new URL('http://localhost/'),
  CSS: { escape: (text: string) => text },
  getComputedStyle: () => ({ overflowY: '' }),
  HTMLIFrameElement: class {},
  HTMLTextAreaElement: class {},
  HTMLInputElement: class {},
  HTMLElement: Node,
  Element: Node,
  Node,
  MutationObserver: Watcher,
  ResizeObserver: Watcher,
  IntersectionObserver: Watcher,
  matchMedia: (query: string) => ({ matches: small && query === '(max-width: 767.98px)', addEventListener: nothing, removeEventListener: nothing }),
  addEventListener: nothing,
  removeEventListener: nothing,
  dispatchEvent: nothing,
  scrollY: 0,
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: nothing
});

const doc = (md: string) => ({
  cols: 16,
  blocks: [
    { id: 'b', kind: 'text', col: 1, row: 1, w: 4, h: 2, phone: 'full', fill: 'none', accent: '', paint: '', ink: '', edge: '', tint: '', from: '', to: '', font: 'geist', align: 'left', valign: 'top', pad: 1, href: '', title: '', sub: '', md, file: 0, bg: 0 } as unknown as AboutBlock
  ],
  avatar: null,
  joined: null,
  followers: 1,
  socials: { layout: 'row', size: 'medium', links: [] }
});
type Ask = { what: string; sent: string | null; stamp: string; lose: () => Promise<void>; answer: (body: unknown, status?: number) => Promise<void> };
let asks: Ask[] = [];
let saves: string[] = [];
let lastSave = '';
let closed = 0;
let line: Promise<void> | null = null;
let refuse = false;
let same: string | null = null;
let limits: number[] = [];
const timeout = AbortSignal.timeout.bind(AbortSignal);
AbortSignal.timeout = (ms) => {
  limits.push(ms);
  return timeout(ms);
};
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const { pathname } = new URL(String(input instanceof Request ? input.url : input), 'http://localhost/');
  if (pathname === '/api/me') return Response.json({ id: 'id-ann', name: 'ann' });
  if (init?.method === 'PUT') {
    const sent = JSON.parse(String(init.body)) as { blocks: AboutBlock[]; stamp: string };
    saves.push(sent.blocks[0]!.md!);
    await line;
    if (refuse) return Response.json({ error: 'down' }, { status: 500 });
    lastSave = sent.stamp;
    return Response.json({ ...doc(sent.blocks[0]!.md!), changed: sent.blocks[0]!.md !== same || sent.blocks[0]!.file !== 0, cut: sent.blocks[0]!.md === 'long', version: sent.stamp });
  }
  const what = pathname.endsWith('/publish') ? 'publish' : pathname.endsWith('/draft') ? 'draft' : pathname.endsWith('/about-blocks') ? 'page' : null;
  if (what === null) return Response.json(pathname.endsWith('/presets') ? { slots: [null, null, null] } : {});
  return new Promise<Response>((done, fail) => {
    asks.push({
      what,
      stamp: init?.body ? (JSON.parse(String(init.body)) as { stamp: string }).stamp : '',
      lose: () => {
        fail(new TypeError('Failed to fetch'));
        return settle();
      },
      sent: init?.body ? (JSON.parse(String(init.body)) as { blocks: AboutBlock[] }).blocks[0]!.md! : null,
      answer: (answer, status = 200) => {
        done(Response.json(answer, { status }));
        return settle();
      }
    });
  });
}) as typeof fetch;

const { createElement } = await import('react');
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');
const { loadMe, meAtom, myIdAtom } = await import('../src/infra/atoms/auth-atoms.ts');
const { tellLogin } = await import('../src/infra/login-mark.ts');
const { store } = await import('../src/infra/store.ts');
const { AboutDesk } = await import('../src/infra/about-desk.ts');
const { dropPage, heldPage } = await import('../src/infra/about-held.ts');
const { AboutEditor } = await import('../src/shared-components/about/AboutEditor.tsx');
const { AboutBar } = await import('../src/shared-components/about/AboutBar.tsx');
await loadMe();

const DIALOG = 'about-discard-confirm';
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done));
};
const at = (id: string) => body.all().find((one) => one.id === id) ?? null;
const press = async (id: string) => {
  const button = at(id);
  assert.ok(button, `${id} is not on the screen`);
  if (!button.attrs.has('disabled')) flushSync(() => button.props.onClick!({ detail: 1, target: button, currentTarget: button, timeStamp: 0 }));
  await settle();
};
const okay = async () => {
  small = true;
  await press('about-status-notice-ok');
  small = false;
};
const isOpen = () => at(DIALOG)?.open === true;
let desk: InstanceType<typeof AboutDesk>;
let quit = nothing;

const typed = async () => {
  desk = new AboutDesk('ann', { ...doc('old'), changed: true, version: 'v1' });
  const root = createRoot(body as unknown as Element);
  flushSync(() => root.render(createElement(AboutEditor, { name: 'ann', desk, meta: doc('old'), onClose: () => void (closed += 1) })));
  quit = () => flushSync(() => root.unmount());
  desk.edit(doc('mine').blocks, 16, true);
  await new Promise((done) => setTimeout(done, 5));
  await settle();
  assert.deepEqual(saves, ['mine']);
};
const words = () => desk.latest.current[0]!.md;
const discarding = async () => {
  await typed();
  await press('about-discard');
  assert.ok(isOpen(), 'the discard dialog opens');
  await press(`${DIALOG}-yes`);
};
const draftIs = () => asks[0]!.answer({ ...doc('mine'), changed: true, version: 'v2' });

beforeEach(() => {
  asks = [];
  saves = [];
  closed = 0;
  limits = [];
  line = null;
  refuse = false;
  same = null;
  closedOnScreen = [];
  frame = null;
  disk.clear();
  page.activeElement = null;
  store.set(meAtom, 'ann');
  store.set(myIdAtom, 'id-ann');
  dropPage('ann');
});
afterEach(async () => {
  const answerAll = async () => {
    asks.splice(0).forEach((ask) => void ask.answer({}, 500));
    await settle();
  };
  await answerAll();
  quit();
  await settle();
  desk?.finish();
  while (asks.length) await answerAll();
});
after(() => setTimeout(() => process.exit(process.exitCode ?? 0), 100).unref());

test('a refused publish says it was not published', async () => {
  await typed();
  await press('about-done');
  await asks[0]!.answer({ error: 'the draft changed since', code: 'draft_moved', version: 'other-1', age: 0 }, 409);
  assert.match(at('about-draft')!.textContent, /^not published/, `after a refused publish the bar says "${at('about-draft')!.textContent}"`);
});

const PART = 'too long';
const WHOLE = 'too long: visitors see part of it';
const spoken = () => at('about-draft')!.attrs.get('aria-label') ?? at('about-draft')!.textContent;
const retyped = async (md: string) => {
  desk.edit(doc(md).blocks, 16, true);
  await new Promise((done) => setTimeout(done, 5));
  await settle();
  assert.equal(saves.at(-1), md);
};
const barred = (compact: boolean, cut: boolean) => {
  const [start, end, note] = ['start', 'end', 'note'].map((id) => {
    const slot = new Node('div');
    slot.setAttribute('id', id);
    body.appendChild(slot);
    return slot;
  });
  desk = new AboutDesk('ann', { ...doc('old'), changed: true, cut, version: 'v1' });
  const frameNode = body.appendChild(new Node('main'));
  const root = createRoot(frameNode as unknown as Element);
  const slots = { start, end, note, compact } as unknown as { start: HTMLElement; end: HTMLElement; note: HTMLElement | null; compact: boolean };
  flushSync(() => root.render(createElement(AboutBar.Provider, { value: slots }, createElement(AboutEditor, { name: 'ann', desk, meta: doc('old'), onClose: () => void (closed += 1) }))));
  quit = () => {
    flushSync(() => root.unmount());
    for (const one of [start, end, note, frameNode]) body.removeChild(one!);
  };
};

for (const compact of [false, true]) {
  const seen = () => at(compact ? 'about-too-long' : 'about-draft')?.textContent ?? '';
  const where = compact ? 'a phone' : 'a wide screen';

  test(`${where} says a page is too long while it is, and not after`, async () => {
    barred(compact, false);
    assert.notEqual(seen(), PART);
    await retyped('long');
    assert.equal(seen(), PART, 'the page is cut and nothing in the bar says so');
    assert.equal(spoken(), WHOLE);
    await retyped('short');
    assert.notEqual(seen(), PART, 'the page fits again and the notice is still there');
    assert.equal(spoken(), 'draft');
  });

  test(`${where} says a page is too long as soon as the editor opens`, async () => {
    barred(compact, true);
    assert.equal(seen(), PART);
    assert.ok(!at('about-done')!.attrs.has('disabled'), 'a page that is too long cannot be published');
  });
}

test('a page that is too long says saving… while it saves, in the place of the notice', async () => {
  barred(false, true);
  const saving = () => at('note')!.all().find((one) => one.textContent === 'saving…' && one.kids.every((kid) => kid.nodeType === 3));
  const notice = () => at('about-draft')!.attrs.get('class')!;
  assert.equal(saving(), undefined);
  let free = nothing;
  line = new Promise((done) => {
    free = done as typeof nothing;
  });
  await retyped('long');
  assert.ok(saving(), 'a page that is too long hides that it is being saved');
  assert.match(saving()!.attrs.get('class')!, /absolute/);
  assert.match(notice(), /opacity-0/, 'saving… is written over the notice');
  assert.equal(spoken(), WHOLE);
  free();
  await settle();
  assert.equal(saving(), undefined);
  assert.doesNotMatch(notice(), /opacity-0/);
  assert.equal(at('about-draft')!.textContent, PART);
});

for (const compact of [false, true])
  test(`${compact ? 'a phone' : 'a wide screen'} says a refused publish also when the page is too long`, async () => {
    barred(compact, true);
    await press('about-done');
    await asks[0]!.answer({ error: 'the draft changed since', code: 'draft_moved', version: 'other-1', age: 0 }, 409);
    assert.match(spoken(), /^not published/);
  });

const refused = async (compact: boolean) => {
  barred(compact, false);
  await retyped('pressed');
  await press('about-done');
  await asks.at(-1)!.answer({ error: 'down' }, 500);
  assert.match(spoken(), /^not published: /);
};
const readable = () => spoken().startsWith('not published: ') && !/sr-only|opacity-0/.test(at('about-draft')!.attrs.get('class')!);

test('a failed publish stays readable on a wide screen while later words wait, are saved, fail and are saved again', async () => {
  await refused(false);
  const why = spoken();
  let free = nothing;
  line = new Promise((done) => {
    free = done as typeof nothing;
  });
  await retyped('later');
  assert.deepEqual([readable(), spoken()], [true, why], 'while the later words are on their way');
  free();
  await settle();
  assert.deepEqual([readable(), spoken()], [true, why], 'once the later words are saved');
  refuse = true;
  await retyped('later still');
  assert.deepEqual([readable(), spoken(), at('about-retry-save')?.textContent], [true, why, 'retry'], 'when their save fails');
  refuse = false;
  await press('about-retry-save');
  assert.deepEqual([readable(), spoken(), at('about-done')?.textContent], [true, why, 'publish'], 'after a press on retry');
});

test('the next press on publish takes the words of the failed one away', async () => {
  await refused(false);
  await press('about-done');
  assert.equal(asks.at(-1)!.what, 'publish');
  assert.doesNotMatch(spoken(), /not published/);
  await asks.at(-1)!.answer({ error: 'down' }, 500);
  assert.equal(readable(), true);
});

const discardingLater = async () => {
  await typed();
  await press('about-done');
  await asks[0]!.answer({ error: 'down' }, 500);
  await retyped('later');
  assert.match(spoken(), /^not published: /);
  asks = [];
  await press('about-discard');
  await press(`${DIALOG}-yes`);
};

test('a discard takes the words of a failed publish away', async () => {
  await discardingLater();
  await asks[0]!.answer({ ...doc('later'), changed: true, version: lastSave });
  assert.match(spoken(), /^not published: /);
  await asks[1]!.answer(doc('old'));
  assert.equal(words(), 'old');
  assert.doesNotMatch(spoken(), /not published/);
});

test('a draft of another device that comes at a discard is shown, and the later words are one undo away', async () => {
  await discardingLater();
  saves = [];
  await asks[0]!.answer({ ...doc('theirs'), changed: true, version: 'other-1' });
  await asks[1]!.answer(doc('old'));
  await until(() => !isOpen(), 'the discard dialog closed');
  assert.deepEqual([words(), desk.past.at(-1)?.blocks[0]?.md, desk.unsaved, desk.changed], ['theirs', 'later', false, true]);
  assert.match(at('about-newer-draft')!.textContent, /undo brings yours back/);
  await new Promise((done) => setTimeout(done, 800));
  await settle();
  assert.deepEqual([saves, publishes()], [[], []]);
  assert.equal(desk.step('undo')?.blocks[0]?.md, 'later');
});

test('a phone keeps the sheet of a failed publish while later words are saved, until ok', async () => {
  await refused(true);
  assert.match(at('about-status-notice')!.textContent, /not published/);
  await retyped('later');
  assert.match(at('about-status-notice')!.textContent, /not published/);
});

for (const compact of [false, true])
  test(`${compact ? 'a phone' : 'a wide screen'} says a failed save also when the page is too long`, async () => {
    barred(compact, true);
    refuse = true;
    await retyped('long');
    assert.equal(spoken(), 'not saved');
    if (compact) assert.equal(at('about-too-long')!.textContent, PART);
  });

test('the discard dialog stays until the published page is there', async () => {
  await discarding();
  assert.ok(isOpen(), 'the discard dialog closed at once, before anything was read');
  await draftIs();
  assert.ok(isOpen(), 'the discard dialog closed before the published page was there');
  assert.equal(words(), 'mine');
  await asks[1]!.answer(doc('live'));
  assert.equal(at(DIALOG), null, 'the discard dialog is still on the screen after the discard');
  assert.equal(words(), 'live', 'the editor does not show the published page');
});

test('the discard dialog closes by itself before it is taken away', async () => {
  await discarding();
  await draftIs();
  await asks[1]!.answer(doc('live'));
  assert.deepEqual(closedOnScreen, [DIALOG], 'the arrow beside done gets no focus event, so its label is missing after a discard by keyboard');
});

test('keep stops a discard that is still reading', async () => {
  await discarding();
  await draftIs();
  await press(`${DIALOG}-no`);
  assert.equal(at(DIALOG), null, 'keep did not close the discard dialog');
  await asks[1]!.answer(doc('live'));
  assert.equal(words(), 'mine', 'the page was discarded although keep was pressed');
});

test('keep stops a discard whose answer comes before the browser says the dialog closed', async () => {
  await discarding();
  await draftIs();
  let next = nothing;
  frame = new Promise((done) => {
    next = done as typeof nothing;
  });
  await press(`${DIALOG}-no`);
  assert.equal(isOpen(), false);
  await asks[1]!.answer(doc('live'));
  next();
  await settle();
  assert.equal(at(DIALOG), null);
  assert.equal(words(), 'mine', 'the page was discarded although keep was pressed');
});

test('swiping the discard sheet away stops a discard from the moment the finger lifts', async () => {
  await discarding();
  await draftIs();
  const grab = at(DIALOG)!.all().find((one) => one.attrs.has('data-sheet-grab'))!;
  const finger = (clientY: number) => ({ button: 0, pointerId: 1, clientY, timeStamp: clientY, currentTarget: grab });
  grab.props.onPointerDown!(finger(0));
  grab.props.onPointerMove!(finger(300));
  grab.props.onPointerUp!(finger(300));
  assert.ok(isOpen(), 'the sheet still slides');
  await asks[1]!.answer(doc('live'));
  assert.equal(words(), 'mine', 'the page was discarded although the sheet was swiped away');
});

test('a second press on discard asks for nothing again', async () => {
  await discarding();
  await press(`${DIALOG}-yes`);
  assert.deepEqual(asks.map((ask) => ask.what), ['draft'], 'two presses on discard read the page twice');
  await press(`${DIALOG}-no`);
  await press('about-discard');
  await press(`${DIALOG}-yes`);
  await asks[0]!.answer({ ...doc('mine'), changed: true, version: 'v2' });
  assert.equal(asks.filter((ask) => ask.what === 'page').length, 1);
  assert.ok(isOpen(), 'the first discard, stopped with keep, closed the dialog of the second');
  assert.equal(words(), 'mine');
});

test('a page that cannot be read is said, and focus goes back to discard', async () => {
  await discarding();
  at(DIALOG)!.focus();
  await asks[0]!.answer({ error: 'down' }, 500);
  assert.equal(at(`${DIALOG}-error-dialog-title`)?.textContent, 'could not load this page', 'discard failed and nothing on the screen says so');
  assert.equal(words(), 'mine');
  await press(`${DIALOG}-error-dialog-ok`);
  assert.equal(at(`${DIALOG}-error-dialog`), null, 'ok did not close the message');
  assert.ok(isOpen(), 'the discard dialog is gone after ok');
  assert.equal(page.activeElement?.id, `${DIALOG}-yes`, 'after ok a ring is drawn around the whole discard dialog');
});

test('discard looks busy only when the answer takes long, and keep still works', async () => {
  await discarding();
  const yes = at(`${DIALOG}-yes`)!;
  assert.deepEqual([yes.attrs.has('disabled'), yes.attrs.get('aria-busy')], [false, 'false'], 'discard flickers on a quick answer');
  await new Promise((done) => setTimeout(done, 350));
  await settle();
  assert.deepEqual([yes.attrs.has('disabled'), yes.attrs.get('aria-busy')], [true, 'true'], 'nothing shows that discard is working');
  assert.equal(yes.textContent, 'discard');
  await press(`${DIALOG}-no`);
  assert.equal(at(DIALOG), null, 'keep does not close the dialog while discard works');
});

test('a discard that worked for long and failed can be pressed again', async () => {
  await discarding();
  await new Promise((done) => setTimeout(done, 350));
  await asks[0]!.answer({ error: 'down' }, 500);
  await press(`${DIALOG}-error-dialog-ok`);
  assert.equal(page.activeElement?.id, `${DIALOG}-yes`, 'after ok a ring is drawn around the whole discard dialog');
  await press(`${DIALOG}-yes`);
  await asks[1]!.answer({ ...doc('mine'), changed: true, version: 'v2' });
  await asks[2]!.answer(doc('live'));
  assert.equal(words(), 'live');
});

test('the two reads of a discard share one time limit', async (t) => {
  await typed();
  await press('about-discard');
  limits = [];
  await press(`${DIALOG}-yes`);
  const now = performance.now.bind(performance);
  t.mock.method(performance, 'now', () => now() + 12_000);
  await draftIs();
  assert.equal(limits[0], 15_000);
  assert.ok(limits[1]! <= 3000 && limits[1]! > 0, `a discard on a dead connection waits ${12 + limits[1]! / 1000} s before it says so`);
});

const publishes = () => asks.filter((ask) => ask.what === 'publish');
const until = async (check: () => boolean, what: string) => {
  for (let i = 0; i < 400; i++) {
    if (check()) return;
    await new Promise((done) => setTimeout(done, 10));
  }
  assert.fail(`never: ${what}`);
};
const holdLine = () => {
  let free = nothing;
  line = new Promise((done) => {
    free = done as typeof nothing;
  });
  return async () => {
    line = null;
    free();
    await settle();
  };
};
const failedPress = async (compact = false) => {
  barred(compact, false);
  await retyped('pressed');
  refuse = true;
  await press('about-done');
  assert.deepEqual([spoken(), publishes().length, at('about-retry-save')?.textContent], ['not saved', 0, 'retry']);
};

for (const compact of [false, true]) {
  const where = compact ? 'a phone' : 'a wide screen';

  test(`${where}: a press on retry after a failed press on publish saves and publishes the page of that press, once`, async () => {
    await failedPress(compact);
    desk.edit(doc('on screen').blocks, 16, false);
    refuse = false;
    const free = holdLine();
    await press('about-retry-save');
    const button = at('about-done')!;
    assert.deepEqual([button.attrs.has('disabled'), compact ? button.attrs.get('aria-label') : button.textContent], [true, 'publishing…']);
    assert.match(at('about-draft')!.attrs.get('class')!, /sr-only/);
    await press('about-done');
    desk.edit(doc('later').blocks, 16, false);
    await free();
    await until(() => publishes().length > 0, 'the publish sent');
    await new Promise((done) => setTimeout(done, 50));
    assert.deepEqual([publishes().map((ask) => ask.sent), saves.at(-1)], [['on screen'], 'on screen']);
  });

  test(`${where}: a save that lands by itself after a failed press publishes nothing and says not published${compact ? ' without a sheet' : ''}`, async () => {
    for (const by of ['an edit', 'the page']) {
      await failedPress(compact);
      refuse = false;
      if (by === 'an edit') await retyped('edited');
      await until(() => !desk.unsaved, 'the save landed');
      await settle();
      assert.deepEqual([publishes().length, spoken(), at('about-done')?.textContent], [0, 'not published', 'publish'], by);
      assert.deepEqual([at('about-status-notice'), at('about-not-published')?.textContent], [null, compact ? 'not published' : undefined], by);
      quit();
      quit = nothing;
      asks = [];
    }
  });
}

test('a phone keeps not published under the bar while the page is too long and while later saves fail, until the next press', async () => {
  await failedPress(true);
  refuse = false;
  await until(() => !desk.unsaved && !desk.sending, 'the save landed');
  await settle();
  await retyped('long');
  assert.deepEqual([at('about-not-published')?.textContent, at('about-too-long')], ['not published', null], 'also when the page is too long');
  refuse = true;
  await retyped('later');
  assert.deepEqual([at('about-not-published')?.textContent, at('about-retry-save')?.textContent], ['not published', 'retry'], 'also when a later save fails');
  refuse = false;
  await press('about-retry-save');
  await retyped('long');
  await new Promise((done) => setTimeout(done, 1100));
  await press('about-done');
  assert.deepEqual([at('about-not-published'), at('about-too-long')?.textContent], [null, PART], 'the next press takes the words away');
});

test('a phone: a press right after the save of a failed press landed by itself publishes', async () => {
  await failedPress(true);
  refuse = false;
  await until(() => !desk.unsaved && !desk.sending, 'the save landed');
  await settle();
  assert.equal(at('about-done')!.attrs.get('aria-disabled'), undefined);
  await press('about-done');
  await until(() => publishes().length > 0, 'the publish sent');
  assert.equal(at('about-not-published'), null);
  await press('about-done');
  assert.equal(publishes().length, 1);
});

test('a phone: a press right after a failed save without a press on publish still waits a second', async () => {
  barred(true, false);
  refuse = true;
  await retyped('mine');
  refuse = false;
  await until(() => !desk.unsaved && !desk.sending, 'the save landed');
  await settle();
  await press('about-done');
  await new Promise((done) => setTimeout(done, 50));
  assert.equal(publishes().length, 0);
});

const MOVED = 'not published: the draft changed since';
const refusedPress = async (compact = false) => {
  barred(compact, false);
  await retyped('pressed');
  await press('about-done');
  await until(() => publishes().length === 1, 'the publish sent');
  await publishes()[0]!.answer({ error: 'the draft changed since', code: 'draft_moved', version: 'other-1', age: 0 }, 409);
  assert.deepEqual([spoken(), at('about-retry-save')?.textContent], [MOVED, 'retry']);
  if (compact) await okay();
  asks = [];
};

for (const compact of [false, true]) {
  const where = compact ? 'a phone' : 'a wide screen';

  test(`${where}: a retry after a publish refused for a draft saved elsewhere saves and publishes, and says why if it is refused again`, async () => {
    await refusedPress(compact);
    desk.edit(doc('on screen').blocks, 16, false);
    await press('about-retry-save');
    await until(() => publishes().length === 1, 'the publish sent');
    assert.deepEqual([publishes()[0]!.sent, saves.at(-1)], ['on screen', 'on screen']);
    await publishes()[0]!.answer({ error: 'the draft changed since', code: 'draft_moved', version: 'other-2', age: 0 }, 409);
    assert.deepEqual([spoken(), at('about-retry-save')?.textContent, at('about-status-notice') !== null], [MOVED, 'retry', compact]);
    await press('about-retry-save');
    await until(() => publishes().length === 2, 'the next publish sent');
  });

  test(`${where}: words saved by themselves after a refused publish publish nothing and keep what was said`, async () => {
    await refusedPress(compact);
    await retyped('edited');
    await until(() => !desk.unsaved, 'the save landed');
    await settle();
    assert.deepEqual([publishes().length, spoken(), at('about-done')?.textContent], [0, compact ? 'not published' : MOVED, 'publish']);
    assert.equal(at('about-status-notice'), null);
  });
}

const LOST = 'not published: could not reach the server';
const next = async (what: string) => {
  await until(() => asks.some((ask) => ask.what === what), `a look at the ${what}`);
  const ask = asks.find((one) => one.what === what)!;
  asks = asks.filter((one) => one !== ask);
  return ask;
};
const lostPress = async (compact = false) => {
  barred(compact, false);
  await retyped('pressed');
  const before = lastSave;
  await press('about-done');
  const sent = await next('publish');
  await sent.lose();
  return { stamp: sent.stamp, before };
};
const isPublic = (stamp: string) => ({ ...doc('pressed'), changed: false, version: stamp });

for (const compact of [false, true]) {
  const where = compact ? 'a phone' : 'a wide screen';

  test(`${where}: a publish whose answer is lost and that is public ends like any other`, async () => {
    const { stamp } = await lostPress(compact);
    assert.doesNotMatch(spoken(), /not published/);
    await (await next('draft')).answer(isPublic(stamp));
    assert.deepEqual([closed, at('about-status-notice')], [1, null]);
  });

  test(`${where}: a publish that lands after the words takes them away`, async () => {
    const { stamp, before } = await lostPress(compact);
    await (await next('draft')).answer({ ...doc('pressed'), changed: true, version: lastSave || before });
    assert.deepEqual([spoken(), at('about-status-notice') !== null, closed], [LOST, compact, 0]);
    await (await next('draft')).answer({ ...doc('pressed'), changed: true, version: lastSave });
    assert.equal(spoken(), LOST);
    await (await next('draft')).lose();
    assert.equal(spoken(), LOST);
    await (await next('draft')).answer(isPublic(stamp));
    assert.deepEqual([at('about-done')!.textContent, at('about-status-notice'), spoken(), closed], ['done', null, '', 0]);
  });
}

for (const [live, says] of [['pressed', 'draft'], ['old', LOST]] as const)
  test(`words saved after a lost answer: with '${live}' public the bar says ${says}`, async () => {
    await lostPress();
    await (await next('draft')).lose();
    assert.equal(spoken(), LOST);
    await retyped('later');
    await (await next('draft')).answer({ ...doc('later'), changed: true, version: lastSave });
    await (await next('page')).answer(doc(live));
    assert.deepEqual([spoken(), at('about-done')!.textContent, publishes().length], [says, 'publish', 0]);
    await new Promise((done) => setTimeout(done, 1500));
    assert.equal(asks.length, 0, 'it asks no more once it knows');
  });

test('a publish answered with a refusal asks nothing and keeps the words', async () => {
  barred(false, false);
  await retyped('pressed');
  await press('about-done');
  await (await next('publish')).answer({ error: 'too many requests' }, 429);
  await new Promise((done) => setTimeout(done, 1200));
  assert.deepEqual([spoken(), asks.length], ['not published: too many requests', 0]);
});

test('the next press on publish ends the looks for the one before', async () => {
  const { stamp } = await lostPress();
  await (await next('draft')).lose();
  const look = await next('draft');
  await press('about-done');
  await until(() => publishes().length === 1, 'the next publish');
  await look.answer(isPublic(stamp));
  assert.equal(at('about-done')!.textContent, 'publishing…');
});

test('after a log in a retry of a refused publish only saves', async () => {
  await refusedPress();
  tellLogin('in');
  await press('about-retry-save');
  await until(() => !desk.unsaved || !desk.sending, 'the retry ended');
  await settle();
  assert.equal(publishes().length, 0);
});

test('a retry after a plain failed save only saves', async () => {
  barred(false, false);
  refuse = true;
  await retyped('mine');
  refuse = false;
  await press('about-retry-save');
  await settle();
  assert.deepEqual([desk.unsaved, publishes().length, spoken()], [false, 0, 'draft']);
});

test('a retry that saves and cannot publish says why, and one that cannot save keeps retry and its meaning', async () => {
  await failedPress();
  await press('about-retry-save');
  assert.deepEqual([publishes().length, spoken(), at('about-retry-save')?.textContent], [0, 'not saved', 'retry']);
  refuse = false;
  await press('about-retry-save');
  await until(() => publishes().length === 1, 'the publish sent');
  await publishes()[0]!.answer({ error: 'down' }, 500);
  assert.match(spoken(), /^not published: (?!press)/);
  assert.equal(at('about-done')?.textContent, 'publish');
  await retyped('later');
  assert.equal(publishes().length, 1);
});

test('a retry saves at once while a picture uploads, and publishes when it is there', async () => {
  await failedPress();
  let land: (part: { file: number; video: boolean }) => void = nothing;
  void desk.carry('b', () => new Promise((done) => (land = done as typeof land)));
  refuse = false;
  const before = saves.length;
  await press('about-retry-save');
  await until(() => !desk.unsaved, 'the words saved');
  await settle();
  assert.deepEqual([saves.length > before, publishes().length, at('about-done')!.textContent], [true, 0, 'publishing…']);
  land({ file: 7, video: false });
  await until(() => publishes().length > 0, 'the publish sent');
  assert.deepEqual(publishes().map((ask) => ask.sent), ['pressed']);
});

test('a retry on the page that is live already still publishes the picture that was on its way', async () => {
  await failedPress();
  await retyped('old');
  let land: (part: { file: number; video: boolean }) => void = nothing;
  void desk.carry('b', () => new Promise((done) => (land = done as typeof land)));
  refuse = false;
  same = 'old';
  await press('about-retry-save');
  await until(() => !desk.unsaved, 'the words saved');
  land({ file: 7, video: false });
  await until(() => publishes().length > 0, 'the publish sent');
  assert.equal(publishes().length, 1);
});

test('a save that fails while a press waits for an upload shows retry as before', async () => {
  barred(false, false);
  void desk.carry('b', () => new Promise(() => undefined));
  refuse = true;
  desk.edit(doc('mine').blocks, 16, false);
  await press('about-done');
  assert.equal(at('about-done')!.textContent, 'publishing…');
  await until(() => desk.unsaved, 'the save failed');
  await settle();
  assert.equal(at('about-retry-save')!.textContent, 'retry');
  desk.dropUploads();
  await settle();
});

for (const change of ['in', 'out'] as const)
  test(`after a log ${change} a retry no longer publishes`, async () => {
    await failedPress();
    tellLogin(change);
    refuse = false;
    await press('about-retry-save');
    await until(() => !desk.unsaved || !desk.sending, 'the retry ended');
    await settle();
    assert.equal(publishes().length, 0);
  });

test('another editor of the same draft knows nothing of the failed press', async () => {
  await failedPress();
  quit();
  quit = nothing;
  const kept = desk;
  const slot = body.appendChild(new Node('main'));
  const root = createRoot(slot as unknown as Element);
  flushSync(() => root.render(createElement(AboutEditor, { name: 'ann', desk: kept, meta: doc('old'), onClose: nothing })));
  quit = () => {
    flushSync(() => root.unmount());
    body.removeChild(slot);
  };
  refuse = false;
  if (kept.unsaved) await press('about-retry-save');
  await until(() => !kept.unsaved, 'saved');
  await settle();
  assert.equal(publishes().length, 0);
  assert.doesNotMatch(spoken(), /not published/);
});

test('a discard drops the wish of the failed press: retry then only discards', async () => {
  await typed();
  refuse = true;
  await press('about-done');
  assert.equal(spoken(), 'not saved');
  asks = [];
  await press('about-discard');
  await press(`${DIALOG}-yes`);
  await draftIs();
  await asks[1]!.answer(doc('old'));
  await until(() => desk.unsaved && !desk.sending, 'the save of the discard failed');
  refuse = false;
  asks = [];
  same = 'old';
  await press('about-retry-save');
  await (await next('draft')).answer({ ...doc('mine'), changed: true, version: lastSave });
  await (await next('page')).answer(doc('old'));
  await until(() => !desk.unsaved && !desk.sending, 'the discard saved');
  await settle();
  assert.deepEqual([publishes().length, closed, at('about-done')!.textContent], [0, 0, 'done']);
  assert.doesNotMatch(spoken(), /not published/);
});

test('the words of a failed publish go once the draft is what is published', async () => {
  barred(false, false);
  await retyped('pressed');
  await press('about-done');
  await publishes()[0]!.answer({ error: 'too many requests' }, 429);
  await retyped('later');
  assert.equal(spoken(), 'not published: too many requests');
  same = 'old';
  await retyped('old');
  assert.deepEqual([spoken(), at('about-done')!.textContent], ['', 'done']);
});

test('saving… never takes the place of the words of a failed publish, also in a retry', async () => {
  await refused(false);
  const why = spoken();
  refuse = true;
  await retyped('later');
  refuse = false;
  const free = holdLine();
  await press('about-retry-save');
  const seen = [desk.unsaved, desk.sending, readable(), spoken()];
  await free();
  assert.deepEqual(seen, [true, true, true, why]);
});

test('a retry after a press on done that could not save only saves', async () => {
  barred(false, false);
  same = 'pressed';
  await retyped('pressed');
  assert.equal(at('about-done')!.textContent, 'done');
  let land: (part: { file: number; video: boolean }) => void = nothing;
  void desk.carry('b', () => new Promise((done) => (land = done as typeof land)));
  await press('about-done');
  refuse = true;
  land({ file: 7, video: false });
  await until(() => desk.unsaved && !desk.finishing, 'the save of the picture failed');
  await settle();
  refuse = false;
  await press('about-retry-save');
  await until(() => !desk.unsaved && !desk.sending, 'the retry saved');
  await new Promise((done) => setTimeout(done, 50));
  assert.deepEqual([publishes().length, closed, at('about-done')!.textContent, spoken()], [0, 0, 'publish', 'draft']);
});

test('a second press on retry in the same moment saves nothing more', async () => {
  await failedPress();
  refuse = false;
  const free = holdLine();
  const before = saves.length;
  let flushes = 0;
  const { flush } = desk;
  desk.flush = (...asked) => {
    flushes += 1;
    return flush.apply(desk, asked);
  };
  const button = at('about-retry-save')!;
  const { onClick } = button.props;
  const click = { detail: 1, target: button, currentTarget: button, timeStamp: 0 };
  onClick!(click);
  onClick!(click);
  await settle();
  const seen = [flushes, saves.length - before];
  await free();
  assert.deepEqual(seen, [1, 1]);
  await until(() => publishes().length === 1, 'the publish sent');
});

test('ok on the sheet of a failed publish takes its words away for good', async () => {
  await refused(true);
  await okay();
  assert.equal(at('about-status-notice'), null);
  await retyped('later');
  assert.deepEqual([at('about-status-notice'), spoken()], [null, 'draft']);
});

const asksNoMore = async (what: string) => {
  asks = asks.filter((ask) => ask.what !== 'draft');
  await new Promise((done) => setTimeout(done, 1500));
  assert.deepEqual(asks.filter((ask) => ask.what === 'draft'), [], what);
};

const unheard = async () => {
  await press('about-done');
  await (await next('publish')).lose();
  await (await next('draft')).lose();
  assert.equal(spoken(), LOST);
  return next('draft');
};

test('the next press on publish ends the questions about the one before', async () => {
  barred(false, false);
  await retyped('pressed');
  const look = await unheard();
  await press('about-done');
  await look.lose();
  await asksNoMore('after the next press');
});

test('a discard ends the questions about a publish without an answer', async () => {
  await typed();
  const look = await unheard();
  await press('about-discard');
  await press(`${DIALOG}-yes`);
  await (await next('draft')).answer({ ...doc('mine'), changed: true, version: lastSave });
  await (await next('page')).answer(doc('old'));
  assert.equal(words(), 'old');
  await look.lose();
  await asksNoMore('after a discard');
});

test('leaving the editor keeps looking for a publish without an answer until it is known', async () => {
  barred(false, false);
  await retyped('pressed');
  const look = await unheard();
  desk.edit(doc('last words').blocks, 16, false);
  asks = [];
  quit();
  quit = nothing;
  await until(() => saves.at(-1) === 'last words' && !desk.unsaved && !desk.sending, 'the last words saved');
  await settle();
  assert.deepEqual(asks.map((ask) => ask.what), ['draft'], 'the save on the way out asks once');
  await look.lose();
  await (await next('draft')).lose();
  assert.equal(heldPage('ann'), null);
  await (await next('draft')).answer({ ...doc('last words'), changed: true, version: lastSave });
  await (await next('page')).answer(doc('pressed'));
  assert.equal(heldPage('ann')?.blocks[0]?.md, 'pressed');
  await asksNoMore('once it is known');
});

test('a later save asks at once about a publish without an answer', async () => {
  barred(false, false);
  await retyped('pressed');
  await (await unheard()).lose();
  for (let i = 0; i < 2; i += 1) await (await next('draft')).lose();
  assert.deepEqual(asks, []);
  await retyped('later');
  assert.deepEqual(asks.map((ask) => ask.what), ['draft']);
});

test('a second press on publish in the same moment starts no second press', async () => {
  barred(false, false);
  await retyped('pressed');
  const free = holdLine();
  const { finish } = desk;
  let presses = 0;
  desk.finish = (goes) => {
    presses += 1;
    finish.call(desk, goes);
  };
  const button = at('about-done')!;
  const { onClick } = button.props;
  const click = { detail: 1, target: button, currentTarget: button, timeStamp: 0 };
  onClick!(click);
  onClick!(click);
  await settle();
  const seen = presses;
  await free();
  assert.equal(seen, 1);
  await until(() => publishes().length > 0, 'the publish sent');
  await new Promise((done) => setTimeout(done, 50));
  assert.equal(publishes().length, 1);
});

const meanwhile = (run: () => Promise<void>) => {
  const { flush } = desk;
  desk.flush = async (again) => {
    desk.flush = flush;
    const saved = await desk.flush(again);
    await run();
    return saved;
  };
};

test('a press on publish whose save fails and lands by itself before the press ends says not published', async () => {
  barred(false, false);
  await retyped('pressed');
  refuse = true;
  const before = saves.length;
  meanwhile(async () => {
    assert.deepEqual([desk.unsaved, desk.finishing], [true, true]);
    refuse = false;
    await until(() => !desk.unsaved && !desk.sending, 'the page saved by itself');
  });
  await press('about-done');
  await until(() => !desk.finishing, 'the press ended');
  await settle();
  assert.deepEqual([saves.slice(before).length > 1, saves.at(-1), spoken(), at('about-done')!.textContent, publishes().length], [true, 'pressed', 'not published', 'publish', 0]);
});

test('a press on publish that fails while the words typed after it wait to be saved is remembered by retry', async () => {
  barred(false, false);
  await retyped('pressed');
  refuse = true;
  const first = holdLine();
  let second = first;
  meanwhile(async () => {
    refuse = false;
    await second();
    await until(() => !desk.unsaved, 'the save sent as the page was hidden landed');
    assert.deepEqual([saves.at(-1), desk.sending], ['later', true]);
    refuse = true;
  });
  await press('about-done');
  desk.edit(doc('later').blocks, 16, false);
  second = holdLine();
  (desk as unknown as { gone: () => void }).gone();
  await until(() => saves.at(-1) === 'later', 'the later words sent as the page was hidden');
  const held = line;
  await first();
  line = held;
  await until(() => !desk.finishing, 'the press ended');
  line = null;
  await until(() => desk.unsaved && !desk.sending, 'the next save failed');
  await settle();
  refuse = false;
  await press('about-retry-save');
  await until(() => publishes().length === 1, 'the retry publishes');
  assert.equal(publishes()[0]!.sent, 'later');
});
