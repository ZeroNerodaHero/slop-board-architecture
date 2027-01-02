import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { FAILURES, hold, leave, openPage, release, says, setStage, settle, stage } from './fake-page.ts';

await setStage(
  [
    [/\/Button\.tsx$/, "export const Button = ({ id, disabled, onClick, children }) => { stage.buttons[id] = onClick; return shows(id === 'manage-invites-retry' ? (disabled ? 'asking' : children) : id.startsWith('invite-revoke-') ? id : '') }"],
    [/\/Segmented\.tsx$/, 'export const Segmented = () => null']
  ],
  '/groups/garden',
  /\/InvitesSection\.tsx$/
);
const buttons: Record<string, () => void> = {};
Object.assign(stage, { buttons });

const { createElement } = await import('react');
const { flushSync } = await import('react-dom');
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts');
const { revokedInvitesAtom, roomAtom } = await import('../src/infra/atoms/room-atoms.ts');
const { store } = await import('../src/infra/store.ts');
const { InvitesSection } = await import('../src/shared-components/shield/InvitesSection.tsx');

const LINK = { code: 'abc', url: '/join/abc', uses: 0, max_uses: null, expires_at: null, revoked: false, auto_approve: false, created_at: 1, created_by: 'ann' };
const rest = async () => {
  await new Promise((done) => setTimeout(done, 0));
  await settle();
};
const open = async () => {
  stage.asks.length = 0;
  await openPage('/groups/garden', { '/groups/garden': () => createElement(InvitesSection, { server: 'garden', run: async () => undefined } as never) });
  await rest();
};
const asked = () => stage.asks.filter(({ path }) => path === '/api/groups/garden/invites').length;

afterEach(() => leave());

for (const [what, fails] of FAILURES)
  test(`invites that answer with ${what} are not "none": the tab offers try again, which brings them`, async () => {
    stage.answer = fails;
    await open();
    assert.deepEqual([stage.shown, asked()], [['try again'], 1]);
    flushSync(() => buttons['manage-invites-retry']!());
    await rest();
    assert.deepEqual([stage.shown, asked()], [['try again'], 2]);
    stage.answer = () => says(200, [LINK]);
    flushSync(() => buttons['manage-invites-retry']!());
    await rest();
    assert.deepEqual([stage.shown, asked()], [['invite-revoke-abc'], 3]);
  });

test('a group without invites offers no second try', async () => {
  stage.answer = () => says(200, []);
  await open();
  assert.deepEqual([stage.shown, asked()], [[], 1]);
});

for (const [what, after, kept] of [
  ['another tab of the settings is open', () => undefined, ['old']],
  ['the group is left', () => store.set(roomAtom, null), []],
  ['the account leaves', () => store.set(meAtom, null), []]
] as const)
  test(`invites that come once ${what} ${kept.length > 0 ? 'are' : 'are not'} noted for the visit`, async () => {
    store.set(meAtom, 'ann');
    store.set(roomAtom, { name: 'garden' } as never);
    store.set(revokedInvitesAtom, new Set<string>());
    stage.answer = () => says(200, [LINK, { ...LINK, code: 'old', revoked: true }]);
    const held = hold();
    await open();
    leave();
    after();
    await release(held);
    await rest();
    assert.deepEqual([...store.get(revokedInvitesAtom)], kept);
    store.set(roomAtom, null);
  });
