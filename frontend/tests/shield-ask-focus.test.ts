import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { body, type Box, createElement, find, mount, nothing, page, press } from './fake-dialog.ts';

const make = page.createElement as (name: string) => Box;
page.createElement = (name: string) => {
  const node = make(name);
  return Object.assign(node, {
    focus: () => !node.props.disabled && (page.activeElement = node),
    querySelector: (selector: string) => node.all().find((one) => `#${one.props.id}` === selector) ?? null
  });
};

const asks: string[] = [];
globalThis.fetch = ((path: string) => {
  asks.push(path);
  return new Promise<Response>(nothing);
}) as typeof fetch;

const { store } = await import('../src/infra/store.ts');
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts');
const { dmThreadsAtom, openShieldScreen, shieldScreenAtom } = await import('../src/infra/atoms/dm-atoms.ts');
const { shieldConfigAtom, shieldStateAtom } = await import('../src/infra/atoms/shield-state.ts');
const { ConfirmDialog } = await import('../src/shared-components/ConfirmDialog.tsx');
const { ShieldOptinScreen } = await import('../src/shared-components/shield/ShieldOptinScreen.tsx');

const focused = () => (page.activeElement as Box | null)?.props.id;
let stage: ReturnType<typeof mount> | null = null;
afterEach(async () => {
  await stage?.drop();
  stage = null;
  page.activeElement = null;
});

type Shown = { state?: 'off' | 'locked' | 'ready'; by?: string | null; on?: boolean };
const show = async ({ state = 'ready', by = null, on = false }: Shown) => {
  store.set(meAtom, 'ann');
  store.set(shieldConfigAtom, { enabled: { keys: true, dms: true, optin: true }, allowed: true } as never);
  store.set(shieldStateAtom, state);
  store.set(dmThreadsAtom, { pal1: { lines: [], shield: { on, by: null, at: null, optin: true, pending: by ? { by, at: 1 } : null } } } as never);
  openShieldScreen('pal1');
  asks.length = 0;
  stage = mount();
  await stage.draw(createElement(ShieldOptinScreen, { name: 'pal1' }));
};

for (const [state, yes] of [['off', 'set up'], ['locked', 'unlock to accept'], ['ready', 'accept']] as const)
  test(`an ask from somebody else opens on the x beside ${yes}`, async () => {
    await show({ state, by: 'pal1' });
    assert.ok(find('shield-optin-screen-yes'));
    assert.equal(focused(), 'shield-optin-screen-close');
    await press('shield-optin-screen-close');
    assert.equal(store.get(shieldScreenAtom), null);
    assert.equal(asks.filter((path) => path.includes('/shield/')).length, 0);
    assert.ok(store.get(dmThreadsAtom).pal1.shield?.pending);
  });

test('my own ask and a new ask still open on the no', async () => {
  await show({ by: 'ann' });
  assert.equal(focused(), 'shield-optin-screen-no');
  await stage!.drop();
  await show({});
  assert.equal(focused(), 'shield-optin-screen-no');
});

test('a window that opens on the x while work runs has the focus there', async () => {
  stage = mount();
  await stage.draw(createElement(ConfirmDialog, { id: 'box', title: 'shield?', yes: 'accept', no: 'decline', closable: true, stayOpen: true, busy: true, opensOn: 'close', onNoClick: nothing, onYes: nothing, onNo: nothing }));
  assert.ok(body.all().some((node) => node.open));
  assert.equal(focused(), 'box-close');
});
