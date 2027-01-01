import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, test } from 'node:test';

import { leave, openPage, says, setStage, settle, stage } from './fake-page.ts';

const showsWords = (name: string) => `export const ${name} = ({ id, text }) => shows(text ? id + ': ' + text : '')`;
await setStage(
  [
    [/\/NoticeDialog\.tsx$/, showsWords('TextNotice')],
    [/\/ConfirmDialog\.tsx$/, 'export const ConfirmDialog = ({ children }) => children'],
    [/\/Skeleton\.tsx$/, 'export const Skeleton = ({ id }) => shows(id); export const Bone = () => null'],
    [/\/GroupShareCopy\.tsx$/, "export const GroupShareCopy = ({ url }) => shows('link: ' + url)"]
  ],
  '/groups/garden',
  /\/(ServerRoom|ModLists|room-parts)\.tsx$/
);
registerHooks({
  load(url, context, next) {
    const module = next(url, context);
    return url.endsWith('/ServerRoom.tsx') ? { ...module, source: `${String(module.source)}\nexport { GroupShareDialog }` } : module;
  }
});

const { createElement, useEffect } = await import('react');
const { api, messageOf, request, statusOf } = await import('../src/infra/api.ts');
const { usePaged } = await import('../src/app/explore/ModLists.tsx');
const { GroupShareDialog } = (await import('../src/app/explore/ServerRoom.tsx')) as unknown as { GroupShareDialog: (props: object) => null };

const WEB_PAGE = () => new Response('<!doctype html><title>log in</title>', { status: 200, headers: { 'content-type': 'text/html' } });
const LOADING = 'group-share-dialog-loading';

afterEach(() => leave());

for (const [what, answer, end] of [
  ['a web page', WEB_PAGE, [502, 'could not reach the server']],
  ['a web page as something new', () => new Response('<h1>hello</h1>', { status: 201 }), [502, 'could not reach the server']],
  ['a cut off answer', () => new Response('{"name":"gar', { status: 200 }), [502, 'could not reach the server']],
  ['an empty answer', () => new Response('', { status: 200 }), null],
  ['an answer without a body', () => new Response(null, { status: 204 }), null],
  ['null', () => says(200, null), null],
  ['an answer', () => says(200, { name: 'garden' }), { name: 'garden' }],
  ['a refusal as a web page', () => new Response('<h1>no</h1>', { status: 403 }), [403, 'the server said no']]
] as const)
  for (const method of ['GET', 'POST', 'DELETE'])
    test(`${method} gets ${what}`, async () => {
      let sent = 0;
      stage.answer = () => {
        sent += 1;
        return answer();
      };
      const got = await request(method, '/api/groups/garden/anything').catch((err: unknown) => [statusOf(err), messageOf(err)]);
      assert.deepEqual([got, sent], [end, 1]);
    });

const shareWindow = () => createElement(GroupShareDialog, { server: 'garden', room: { name: 'garden', color: '#3fb950', public: false, shield: { id: 's1', keepers: [], keeper: true } }, onClose: () => undefined });

for (const [what, answer, told] of [
  ['the link', () => says(200, { code: 'share', url: '/join/share' }), ['link: http://local/join/share']],
  ['a refusal', () => says(403, { error: 'not allowed' }), [LOADING, 'group-share-error: link not made: not allowed']],
  ['a web page in place of the link', WEB_PAGE, [LOADING, 'group-share-error: link not shown: open the window again']]
] as const)
  test(`the share window of a private group gets ${what}`, async () => {
    stage.answer = answer;
    await openPage('/groups/garden', { '/groups/garden': shareWindow });
    await settle();
    assert.deepEqual([...stage.shown].sort(), [...told].sort());
  });

let list = '';
function Bans() {
  const bans = usePaged((ask) => api.groupBans('garden', ask), '', (ban) => ban.name, 'garden');
  useEffect(() => {
    list = [bans.items?.map((ban) => ban.name).join(' ') ?? 'none', bans.failed && 'failed'].filter(Boolean).join(', ');
  });
  return null;
}

for (const [what, answer, told] of [
  ['its people', () => says(200, { items: [{ name: 'pal1' }], next_cursor: null, total: 1 }), 'pal1'],
  ['a web page', WEB_PAGE, 'none, failed']
] as const)
  test(`a list of the group settings gets ${what}`, async () => {
    stage.answer = answer;
    await openPage('/groups/garden', { '/groups/garden': Bans });
    await new Promise((done) => setTimeout(done, 0));
    await settle();
    assert.equal(list, told);
  });
