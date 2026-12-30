import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { IP_BANNED, errorCodeOf, isIpBanned, routeIpBan } from '../src/infra/ip-ban.ts';

const src = (file: string) => readFileSync(join(import.meta.dirname, '../src', file), 'utf8');

class FakeApiError extends Error {
  readonly status: number;
  readonly data: unknown;
  constructor(message: string, status: number, data: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

async function answer(status: number, body: unknown): Promise<unknown> {
  const res = new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const data = (await res.json()) as { error?: string };
  if (!res.ok) throw new FakeApiError(data.error ?? `http ${res.status}`, res.status, data);
  return data;
}

test('a 403 ip_banned on join opens the ip ban modal for that group', async () => {
  const opened: string[] = [];
  let inline = '';
  try {
    await answer(403, { error: 'this network is banned here', code: IP_BANNED });
    assert.fail('the join should have been refused');
  } catch (err) {
    if (!routeIpBan(err, 'lounge', (group) => opened.push(group))) inline = String(err);
  }
  assert.deepEqual(opened, ['lounge']);
  assert.equal(inline, '', 'nothing is written inline in the page');
});

test('other refusals are not an ip ban and open nothing', async () => {
  const opened: string[] = [];
  for (const [status, body] of [
    [403, { error: 'you are banned' }],
    [409, { error: 'you can be in up to 100 groups', code: 'group_limit' }],
    [500, { error: 'database error' }]
  ] as const) {
    try {
      await answer(status, body);
    } catch (err) {
      assert.equal(routeIpBan(err, 'lounge', (group) => opened.push(group)), false);
    }
  }
  assert.deepEqual(opened, []);
  assert.equal(isIpBanned(new Error('plain')), false);
  assert.equal(isIpBanned(null), false);
  assert.equal(errorCodeOf(new FakeApiError('x', 403, { code: 7 })), null);
  assert.equal(errorCodeOf(new FakeApiError('x', 403, { code: 'ip_banned' })), 'ip_banned');
});

test('every join path sends an ip ban to the modal instead of an inline line', () => {
  const room = ['app/explore/ServerRoom.tsx', 'app/explore/ManageSections.tsx', 'app/explore/room-parts.tsx'].map(src).join('\n');
  assert.match(room, /await presses\.join\(server\);[\s\S]{0,200}catch \(err\) \{\s*if \(same\(\) && !showIpBan\(err, server\)\) tellEnd\(server, 'joined'/);
  const invite = src('app/join/JoinPage.tsx');
  assert.match(invite, /catch \(err\) \{\s*if \(same\(\) && !showIpBan\(err, preview\.group, preview\.title\)\) setError\(messageOf\(err\)\);/);
  const atoms = src('infra/atoms/groups-atoms.ts');
  assert.match(atoms, /if \(!same\(\) \|\| !showIpBan\(err, name, title\)\) throw err;\s*banned = true;/);
  assert.match(atoms, /return ok && !banned \? \{ pending \} : null;/, 'a banned join does not navigate');
});

test('the ip ban modal is a ConfirmDialog with the agreed words, a big hero and ask keepers', () => {
  const dialog = src('shared-components/IpBannedDialog.tsx');
  assert.match(dialog, /<ConfirmDialog\s/);
  assert.match(dialog, /title="this network is banned here"/);
  assert.match(dialog, />\s*ask the keepers to let you in\.\s*</);
  assert.match(dialog, /yes="ask keepers"/);
  assert.match(dialog, /no="ok"/);
  assert.match(dialog, /closable/);
  assert.match(dialog, /stayOpen/);
  assert.match(dialog, /error=\{error\}/, 'a failed ask goes to the follow-up notice, not the page');
  assert.match(dialog, /api\.askPastIpBan\(group\)/);
  assert.match(dialog, /<RiForbidLine aria-hidden className="size-10 max-md:size-24" \/>/);
  assert.match(dialog, /max-md:flex-1/, 'the hero takes the free space on a phone');
  assert.doesNotMatch(dialog, /\btitle=\{/);
  assert.doesNotMatch(dialog, /shadow|z-\[|zIndex|self-start|justify-between/);
  for (const words of ['this network is banned here', 'ask the keepers to let you in.', 'ask keepers']) {
    assert.ok(words.split(' ').length <= 8, words);
    assert.equal(words, words.toLowerCase());
  }
});

test('the modal lives once in the shell, so the page under it does not move', () => {
  const router = src('router.tsx');
  assert.match(router, /<ShieldUnlockWhenUsed \/>\s*<IpBannedDialog \/>/);
  const dialog = src('shared-components/IpBannedDialog.tsx');
  assert.match(dialog, /if \(group === null\) return null;/, 'nothing is drawn until a join is refused');
  const confirm = src('shared-components/ConfirmDialog.tsx');
  assert.match(confirm, /createPortal\(<ConfirmBox/, 'drawn in the top layer, outside the page');
});

test('keepers see the possible alt and ip banned chips without anyone being dropped', () => {
  const chips = src('shared-components/FlagChip.tsx');
  assert.match(chips, /<Tooltip content="shares a network with a banned account">/);
  assert.match(chips, /possible alt/);
  assert.match(chips, /ip banned/);
  assert.doesNotMatch(chips, /\btitle=|shadow|ring-/);
  const room = ['app/explore/ServerRoom.tsx', 'app/explore/ManageSections.tsx', 'app/explore/room-parts.tsx'].map(src).join('\n');
  assert.match(room, /\{member\.possible_alt && <AltChip id=\{`member-alt-\$\{member\.name\}`\} \/>\}/);
  assert.match(room, /item\.possible_alt\s*\?/);
  const asks = src('shared-components/shield/JoinRequests.tsx');
  assert.match(asks, /\{ask\.ip_banned && <IpBannedChip/);
  assert.match(asks, /\{ask\.possible_alt && <AltChip/);
});
