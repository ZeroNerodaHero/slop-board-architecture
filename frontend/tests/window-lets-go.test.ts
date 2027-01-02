import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import type { ReactNode } from 'react';

import { body, type Box, createElement, entries, find, mount, nothing, press, wait } from './fake-dialog.ts';

const { store } = await import('../src/infra/store.ts');
const { onePerKey } = await import('../src/infra/one-per-key.ts');
const { ipBannedAtom } = await import('../src/infra/atoms/ip-ban-atoms.ts');
const { roomAtom } = await import('../src/infra/atoms/room-atoms.ts');
const { profileForAtom, myNameAtom } = await import('../src/infra/atoms/profile-atoms.ts');
const { closeLate, lateRefusalsAtom } = await import('../src/infra/atoms/profile-refusals.ts');
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts');
const { ConfirmDialog } = await import('../src/shared-components/ConfirmDialog.tsx');
const { LinkDialog } = await import('../src/shared-components/shield/LinkDialog.tsx');
const { AvatarDialog } = await import('../src/shared-components/AvatarDialog.tsx');
const { IpBannedDialog } = await import('../src/shared-components/IpBannedDialog.tsx');
const { TurnOffChat } = await import('../src/shared-components/shield/TurnOffChat.tsx');
const { GroupShieldSection } = await import('../src/shared-components/shield/GroupShieldSection.tsx');
const { useWindowHold } = await import('../src/shared-components/window-hold.ts');

const asks: { path: string; answer: (status: number, data: unknown) => Promise<void> }[] = [];
globalThis.fetch = ((path: string) =>
  new Promise<Response>((done) => {
    asks.push({
      path,
      answer: async (status, data) => {
        done(new Response(JSON.stringify(data), { status }));
        await wait(1_000);
      }
    });
  })) as typeof fetch;

let stage: ReturnType<typeof mount> | null = null;
const draw = (what: ReactNode) => stage!.draw(what);
const open = async (what: ReactNode) => {
  stage = mount();
  await draw(what);
};
const drop = async () => {
  await stage?.drop();
  stage = null;
  asks.length = 0;
};
afterEach(drop);

const off = (id: string) => find(id)!.props.disabled;
const back = async () => {
  history.back();
  await wait(50);
};
const escape = () => {
  let stopped = false;
  const dialog = body.all().find((node) => node.nodeName === 'DIALOG')!;
  (dialog.props.onCancel as (e: unknown) => void)({ target: dialog, currentTarget: dialog, preventDefault: () => (stopped = true) });
  return !stopped;
};
const outside = async (dialog: Box) => {
  const e = { target: dialog, currentTarget: dialog };
  (dialog.props.onPointerDown as (e: unknown) => void)(e);
  (dialog.props.onClick as (e: unknown) => void)(e);
  await wait(50);
};

const WINDOWS = {
  confirm: (busy: boolean, onClose: () => void) => createElement(ConfirmDialog, { id: 'box', title: 'leave?', yes: 'leave', closable: true, stayOpen: true, busy, onYes: nothing, onNo: onClose }),
  link: (busy: boolean, onClose: () => void) => createElement(LinkDialog, { id: 'box', title: 'new device', busy, onClose } as unknown as Parameters<typeof LinkDialog>[0])
};

for (const [name, make] of Object.entries(WINDOWS)) {
  for (const way of ['back', 'cross', 'outside', 'no'] as const) {
    if (way === 'no' && name === 'link') continue;
    test(`${name}: work with no answer lets the window go after ten seconds, by ${way}`, async () => {
      let closed = 0;
      const onClose = () => (closed += 1);
      const leave = () => (way === 'back' ? back() : way === 'outside' ? outside(find('box')!) : press(way === 'no' ? 'box-no' : 'box-close'));
      await open(make(false, onClose));
      await draw(make(true, onClose));
      await wait(9_000);
      assert.equal(off('box-close'), true);
      assert.equal(escape(), false);
      await leave();
      assert.equal(closed, 0);
      assert.equal(entries.length, 2);
      await wait(1_500);
      assert.equal(off('box-close'), false);
      assert.equal(escape(), true);
      if (name === 'confirm') {
        assert.equal(off('box-no'), false);
        assert.equal(off('box-yes'), true);
      }
      await leave();
      assert.equal(closed, 1);
    });
  }

  test(`${name}: every new work gets its own ten seconds`, async () => {
    await open(make(false, nothing));
    await draw(make(true, nothing));
    await wait(10_500);
    assert.equal(off('box-close'), false);
    await draw(make(false, nothing));
    await draw(make(true, nothing));
    assert.equal(off('box-close'), true);
    await wait(10_500);
    assert.equal(off('box-close'), false);
  });

  test(`${name}: a window opened while older work still runs can be left at once`, async () => {
    await open(make(true, nothing));
    assert.equal(off('box-close'), false);
    if (name === 'confirm') assert.equal(off('box-yes'), true);
  });
}

test('a no that does work of its own stays off with the yes', async () => {
  const make = (busy: boolean) => createElement(ConfirmDialog, { id: 'box', title: 'shield?', yes: 'accept', no: 'decline', closable: true, stayOpen: true, busy, onNoClick: nothing, onYes: nothing, onNo: nothing });
  await open(make(false));
  await draw(make(true));
  await wait(10_500);
  assert.equal(off('box-no'), true);
  assert.equal(off('box-close'), false);
});

test('progress keeps the hold, and ten seconds without any ends it', async () => {
  const Probe = ({ sent }: { sent: number }) => createElement('i', { id: 'probe', 'data-held': useWindowHold(sent >= 0, sent) });
  const held = () => stageNode('probe').props['data-held'];
  await open(createElement(Probe, { sent: -1 }));
  for (let sent = 0; sent < 6; sent += 1) {
    await draw(createElement(Probe, { sent: sent / 10 }));
    await wait(8_000);
    assert.equal(held(), true);
  }
  await wait(2_500);
  assert.equal(held(), false);
});

test('the picture window lets go, and a late failure is said on the page', async () => {
  store.set(meAtom, 'ann');
  store.set(profileForAtom, 'ann');
  assert.equal(store.get(myNameAtom), 'ann');
  let closed = 0;
  await open(createElement(AvatarDialog, { name: 'ann', version: 3, custom: 3, onClose: () => (closed += 1) }));
  (find('avatar-dialog-generated')!.props.onChange as () => void)();
  await wait(50);
  await press('avatar-dialog-save');
  assert.equal(off('avatar-dialog-cancel'), true);
  await wait(10_500);
  assert.equal(off('avatar-dialog-cancel'), false);
  assert.equal(off('avatar-dialog-save'), true);
  await press('avatar-dialog-cancel');
  assert.equal(closed, 1);
  await draw(null);
  await asks.find((ask) => ask.path.endsWith('/avatar/use'))!.answer(400, { error: 'no' });
  assert.deepEqual(store.get(lateRefusalsAtom), { picture: 'no' });
  closeLate('picture');
});

test('ip ban: a late yes leaves another group alone, and a late no is said', async () => {
  store.set(ipBannedAtom, 'one');
  await open(createElement(IpBannedDialog));
  await press('ip-banned-yes');
  await wait(10_500);
  await press('ip-banned-no');
  assert.equal(store.get(ipBannedAtom), null);
  store.set(ipBannedAtom, 'one');
  await wait(50);
  assert.equal(off('ip-banned-yes'), true);
  await press('ip-banned-no');
  store.set(ipBannedAtom, 'two');
  await wait(50);
  await asks[0]!.answer(202, { pending: true });
  assert.equal(store.get(ipBannedAtom), 'two');
  await press('ip-banned-yes');
  await wait(10_500);
  await press('ip-banned-no');
  await asks[1]!.answer(400, { error: 'no' });
  assert.equal(store.get(ipBannedAtom), null);
  assert.ok(Boolean(find('ip-banned-late-error')));
  assert.equal(asks.length, 2);
});

test('turn off shield: a late answer closes nothing and a late failure is handed on', async () => {
  for (const failed of [null, 'no']) {
    let answer: (failed: string | null) => void = nothing;
    const done: boolean[] = [];
    const late: string[] = [];
    await open(createElement(TurnOffChat, { name: 'ben', off: () => new Promise((yes) => (answer = yes)), onLate: (words: string) => late.push(words), onDone: (is: boolean) => done.push(is) }));
    await press('shield-chat-off-confirm-yes');
    await wait(10_500);
    await press('shield-chat-off-confirm-no');
    await draw(null);
    answer(failed);
    await wait(50);
    assert.deepEqual(done, [false]);
    assert.deepEqual(late, failed ? ['not turned off: no'] : []);
    if (!failed) await drop();
  }
});

test('keepers: a late yes leaves the reopened window up, and a late no is said', async () => {
  const room = { name: 'one', owner: true, members: 1, roster: [], shield: { id: 'x', epoch: 1, rotate_since: null, keeper: true, keepers: [], pending_count: 0 } };
  store.set(roomAtom, room as never);
  await open(createElement(GroupShieldSection, { server: 'one', room: room as never, run: async (work) => void (await work?.()) }));
  const reopen = async () => {
    const editor = stageNode('group-keepers-edit');
    (editor.props.onClick as () => void)();
    await wait(50);
  };
  await reopen();
  await press('group-shield-keepers-yes');
  await wait(10_500);
  await press('group-shield-keepers-no');
  assert.equal(Boolean(find('group-shield-keepers')), false);
  await reopen();
  await asks[0]!.answer(200, { keepers: [] });
  assert.ok(Boolean(find('group-shield-keepers')));
  await press('group-shield-keepers-yes');
  await wait(10_500);
  await press('group-shield-keepers-no');
  await asks[1]!.answer(400, { error: 'no' });
  assert.ok(Boolean(find('group-shield-error-dialog')));
});

function stageNode(id: string) {
  return stage!.root.all().find((node) => node.props.id === id)!;
}

test('the same work for the same person runs once at a time', async () => {
  let runs = 0;
  let done: () => void = nothing;
  let who = 1;
  const work = onePerKey(
    () => who,
    (name: string) => {
      runs += 1;
      return new Promise<string>((yes) => (done = () => yes(name)));
    }
  );
  const first = work('ben');
  assert.equal(work('ben'), first);
  assert.equal(runs, 1);
  void work('cat');
  assert.equal(runs, 2);
  who = 2;
  void work('ben');
  assert.equal(runs, 3);
  done();
  await new Promise((go) => setImmediate(go));
  void work('ben');
  assert.equal(runs, 4);
});
