import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

const { setStage, settle, stage, says } = await import('./fake-page.ts');

await setStage([], '/news', /user-modal\/(SecurityTab|PasswordRow|parts)\.tsx|(ConfirmDialog|NoticeDialog|NoticeRoom)\.tsx/);
const turned = new Set<() => void>();
Object.assign(globalThis, {
  CSS: { escape: (id: string) => id },
  matchMedia: () => ({
    get matches() {
      return stage.phone;
    },
    addEventListener: (_: string, run: () => void) => turned.add(run),
    removeEventListener: (_: string, run: () => void) => turned.delete(run)
  })
});

type Props = Record<string, unknown>;
type FakeNode = Record<string, unknown> & { nodeName: string };
let nodes: FakeNode[] = [];
const page = document as unknown as { createElement: (name: string) => FakeNode };
const make = page.createElement;
page.createElement = (name) => {
  const node = make(name);
  if (name === 'dialog')
    Object.assign(node, {
      open: false,
      showModal: () => (node.open = true),
      close: () => {
        node.open = false;
        setImmediate(() => propsOf(node).onClose && run(propsOf(node), 'onClose'));
      }
    });
  nodes.push(node);
  return node;
};

const { createElement } = await import('react');
const { flushSync } = await import('react-dom');
const { createRoot } = await import('react-dom/client');
const auth = await import('../src/infra/atoms/auth-atoms.ts');
const { store } = await import('../src/infra/store.ts');
const { SecurityTab } = await import('../src/shared-components/user-modal/SecurityTab.tsx');

const OLD = 'teapot42!';
const NOW = 'kettle7!';
const propsOf = (node: FakeNode): Props => (node[Object.keys(node).find((key) => key.startsWith('__reactProps$')) ?? ''] ?? {}) as Props;
const find = (is: (props: Props) => boolean): Props => {
  const props = nodes.map(propsOf).filter(is).at(-1);
  assert.ok(props);
  return props;
};
const byId = (id: string) => find((props) => props.id === id);
const run = (props: Props, what: string, event: object = {}) => flushSync(() => (props[what] as (event: object) => void)({ preventDefault: () => undefined, stopPropagation: () => undefined, ...event }));
const type = (key: string, value: string) => run(byId(`sec-${key}`), 'onChange', { target: { value } });
const send = () => run(find((props) => !!props.onSubmit), 'onSubmit');

let root: ReturnType<typeof createRoot> | null = null;
let answers: ((response: Response) => void)[] = [];
const told = () => store.get(auth.passwordStatusAtom);
const openSettings = async () => {
  nodes = [];
  root = createRoot(make('div') as unknown as Element);
  flushSync(() => root?.render(createElement(SecurityTab)));
  await settle();
};
const closeSettings = async () => {
  flushSync(() => root?.unmount());
  root = null;
  await settle();
};
const turn = async () => {
  stage.phone = !stage.phone;
  flushSync(() => [...turned].forEach((run) => run()));
  await settle();
};
const isUp = (id: string) => nodes.some((node) => propsOf(node).id === id);
const rowSays = (word: string) => nodes.some((node) => [propsOf(node).children].flat().includes(word));
const NOTICE = 'sec-status-dialog';
const closeNotice = async () => {
  const notice = nodes.filter((node) => propsOf(node).id === NOTICE).at(-1);
  assert.ok(notice);
  (notice.close as () => void)();
  await settle();
};
const become = async (name: string) => {
  flushSync(() => store.set(auth.meAtom, name));
  await settle();
};
const rename = async (name: string) => {
  globalThis.fetch = (async (input: string | URL | Request) => (String(input) === '/api/me' ? says(200, { id: 'a1', name }) : says(404, {}))) as typeof fetch;
  await auth.nameChanged(name);
  await settle();
};
const fill = async (phone: boolean) => {
  stage.phone = phone;
  flushSync(() => {
    store.set(auth.meAtom, 'ann');
    store.set(auth.hasPasswordAtom, true);
  });
  await openSettings();
  if (phone) run(byId('sec-password'), 'onClick');
  await settle();
  for (const [key, value] of [['old', OLD], ['new', NOW], ['again', NOW]]) {
    type(key!, value!);
    if (phone && key !== 'again') send();
  }
};
const nothingLeft = (phone: boolean) => {
  assert.equal(isUp('sec-password-sheet'), false);
  assert.equal(isUp(NOTICE), false);
  assert.equal(told(), '');
  assert.equal(rowSays('changed'), false);
  if (phone) run(byId('sec-password'), 'onClick');
  assert.deepEqual(['old', 'new', 'again'].map((key) => byId(`sec-${key}`).value), ['', '', '']);
};
const answer = async (status: number) => {
  answers.shift()?.(status === 204 ? new Response(null, { status }) : says(status, { error: 'internal error' }));
  await settle();
};
const save = async (phone: boolean, has = true) => {
  stage.phone = phone;
  flushSync(() => {
    store.set(auth.meAtom, 'ann');
    store.set(auth.hasPasswordAtom, has);
  });
  await openSettings();
  if (phone) run(byId('sec-password'), 'onClick');
  await settle();
  for (const [key, value] of [['old', OLD], ['new', NOW], ['again', NOW]].slice(has ? 0 : 1)) {
    type(key!, value!);
    if (phone && key !== 'again') send();
  }
  send();
  await settle();
  assert.equal(answers.length, 1);
};

beforeEach(() => {
  answers = [];
  globalThis.fetch = ((input: string | URL | Request) => (String(input) === '/api/password' ? new Promise<Response>((done) => answers.push(done)) : Promise.resolve(says(404, {})))) as typeof fetch;
});
afterEach(async () => {
  if (root) await closeSettings();
  store.set(auth.passwordStatusAtom, '');
});

for (const [has, word] of [[true, 'password changed'], [false, 'password set']] as const) {
  test(`the phone is turned while it saves: ${word}`, async () => {
    await save(true, has);
    await turn();
    await answer(204);
    assert.equal(told(), word);
  });
}

test('turned there and back while it saves', async () => {
  await save(true);
  await turn();
  await turn();
  await answer(204);
  assert.equal(told(), 'password changed');
});

test('turned to a phone while it saves', async () => {
  await save(false);
  await turn();
  await answer(204);
  assert.equal(told(), 'password changed');
});

for (const phone of [true, false]) {
  for (const [status, words] of [[204, 'password changed'], [500, 'not changed: internal error']] as const) {
    const where = `${phone ? 'phone' : 'desktop'}, ${status}`;
    test(`settings are closed while it saves and opened after the answer (${where})`, async () => {
      await save(phone);
      await closeSettings();
      await answer(status);
      await openSettings();
      assert.equal(told(), words);
      await closeSettings();
      await openSettings();
      assert.equal(told(), '');
    });
    test(`settings are closed and opened again before the answer (${where})`, async () => {
      await save(phone);
      await closeSettings();
      await openSettings();
      assert.equal(told(), '');
      await answer(status);
      assert.equal(told(), words);
    });
    test(`another account never reads it (${where})`, async () => {
      await save(phone);
      await closeSettings();
      store.set(auth.meAtom, null);
      store.set(auth.meAtom, 'bob');
      store.set(auth.hasPasswordAtom, false);
      await answer(status);
      await openSettings();
      assert.equal(told(), '');
      assert.equal(store.get(auth.hasPasswordAtom), false);
    });
    test(`an answer that waits is gone with its account (${where})`, async () => {
      await save(phone);
      await closeSettings();
      await answer(status);
      store.set(auth.meAtom, null);
      store.set(auth.meAtom, 'bob');
      await openSettings();
      assert.equal(told(), '');
    });
  }
}

test('a sheet that is still open tells it itself', async () => {
  await save(true);
  await answer(204);
  assert.equal(told(), '');
});

for (const phone of [true, false]) {
  const where = phone ? 'phone' : 'desktop';
  test(`what was typed is gone when the account changes (${where})`, async () => {
    await fill(phone);
    await become('bob');
    nothingLeft(phone);
  });
  test(`an own rename keeps what was typed (${where})`, async () => {
    await fill(phone);
    const account = store.get(auth.accountAtom);
    await rename('anna');
    assert.equal(store.get(auth.meAtom), 'anna');
    assert.equal(store.get(auth.accountAtom), account);
    assert.deepEqual(['old', 'new', 'again'].map((key) => byId(`sec-${key}`).value), [OLD, NOW, NOW]);
    assert.equal(isUp('sec-password-sheet'), phone);
  });
  for (const status of [204, 403, 500]) {
    test(`the account changes while it saves: nobody is told (${where}, ${status})`, async () => {
      await save(phone);
      await become('bob');
      await answer(status);
      nothingLeft(phone);
    });
  }
  for (const [status, words] of [[204, 'password changed'], [500, 'not changed: internal error']] as const) {
    test(`a closed notice stays closed after a turn (${where}, ${status})`, async () => {
      await save(phone);
      if (phone) await turn();
      await answer(status);
      assert.equal(isUp(NOTICE), true);
      await closeNotice();
      assert.equal(isUp(NOTICE), false);
      await turn();
      assert.equal(isUp(NOTICE), false);
      await turn();
      assert.equal(isUp(NOTICE), false);
    });
    test(`an open notice stays through a turn (${where}, ${status})`, async () => {
      await save(phone);
      if (phone) await turn();
      await answer(status);
      await turn();
      assert.equal(isUp(NOTICE), true);
      assert.equal(told(), words);
      await turn();
      assert.equal(isUp(NOTICE), true);
      await closeNotice();
      await turn();
      assert.equal(isUp(NOTICE), false);
    });
  }
}

test('the changed word on the row is gone when the account changes', async () => {
  await save(true);
  await answer(204);
  assert.equal(rowSays('changed'), true);
  await become('bob');
  nothingLeft(true);
});

test('the same result of a later change is told again', async () => {
  await save(false);
  for (let i = 0; i < 2; i += 1) {
    await answer(500);
    assert.equal(isUp(NOTICE), true);
    await closeNotice();
    assert.equal(isUp(NOTICE), false);
    send();
    await settle();
  }
  await answer(500);
  assert.equal(isUp(NOTICE), true);
});
