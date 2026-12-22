import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { isVpn, isVpnData, noticeVpn, onVpn, takeVpn, VPN, VPN_SHORT, VPN_WORDS, withKind } from '../src/infra/vpn.ts';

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
  if (!res.ok) {
    noticeVpn(data);
    throw new FakeApiError(data.error ?? `http ${res.status}`, res.status, data);
  }
  return data;
}

interface Composer {
  draft: string;
  notice: string;
  pending: string[];
  height: number;
}

function composer(): Composer {
  return { draft: 'hello chat', notice: '', pending: [], height: 48 };
}

test('a 403 code vpn on a send opens the modal and leaves the composer alone', async () => {
  let opened = 0;
  const off = onVpn(() => opened++);
  const box = composer();
  const before = structuredClone(box);
  try {
    await answer(403, { error: VPN_WORDS, code: VPN });
    assert.fail('the send should have been refused');
  } catch (err) {
    if (!isVpn(err)) box.notice = String(err);
  } finally {
    off();
  }
  assert.equal(opened, 1);
  assert.deepEqual(box, before, 'draft, notice slot and layout are unchanged');
});

test('a refused upload opens the modal and writes nothing inline', async () => {
  let opened = 0;
  const off = onVpn(() => opened++);
  const tiles = [{ key: 'a', error: '' }, { key: 'b', error: '' }];
  try {
    await answer(403, { error: VPN_WORDS, code: VPN });
  } catch (err) {
    if (isVpn(err)) tiles.splice(tiles.findIndex((t) => t.key === 'b'), 1);
    else tiles[1]!.error = String(err);
  } finally {
    off();
  }
  assert.equal(opened, 1);
  assert.deepEqual(tiles, [{ key: 'a', error: '' }], 'only the refused upload goes, with no text');
});

test('other refusals are not a vpn and open nothing', async () => {
  let opened = 0;
  const off = onVpn(() => opened++);
  for (const [status, body] of [
    [403, { error: 'this network is banned here', code: 'ip_banned' }],
    [429, { error: 'slow down' }],
    [500, { error: 'database error' }]
  ] as const) {
    try {
      await answer(status, body);
    } catch (err) {
      assert.equal(isVpn(err), false);
    }
  }
  off();
  assert.equal(opened, 0);
  assert.equal(isVpn(null), false);
  assert.equal(isVpn(new Error(VPN_WORDS)), true, 'a sealed send hands back the words');
  assert.equal(isVpnData({ type: 'error', error: VPN_WORDS, code: 'vpn' }), true, 'the chat socket frame');
  assert.equal(isVpnData({ type: 'nack', rid: 'r', error: VPN_WORDS, code: 'vpn' }), true, 'the rt nack');
  assert.equal(isVpnData({ type: 'error', error: 'slow down' }), false);
});

test('uploads say where they are going', () => {
  assert.equal(withKind('/api/chat-images', 'group'), '/api/chat-images?kind=group');
  assert.equal(withKind('/api/chat-videos', 'group'), '/api/chat-videos?kind=group');
  assert.equal(withKind('/api/chat-audio?peaks=0.1,0.2', 'dm'), '/api/chat-audio?peaks=0.1,0.2&kind=dm');
  const api = src('infra/api.ts');
  assert.match(api, /uploadChatImage: \(picture: Blob, kind: UploadKind,[\s\S]{0,200}withKind\('\/api\/chat-images', kind\)/);
  assert.match(api, /uploadChatVideo: \(video: Blob, kind: UploadKind,[\s\S]{0,250}withKind\('\/api\/chat-videos', kind\)/);
  assert.match(api, /uploadChatAudio: \(audio: Blob, peaks: readonly number\[\] \| undefined, kind: UploadKind,[\s\S]{0,200}withKind\(`\/api\/chat-audio\$\{peaksQuery\(peaks\)\}`, kind\)/);
  const attach = src('infra/chat-attach.ts');
  assert.match(attach, /api\.uploadChatImage\(blob, this\.kind\(\),/);
  assert.match(attach, /uploadVideo\(clip\.file, this\.kind\(\),/);
  assert.match(attach, /uploadVoice\(voice\.blob, voice\.peaks, this\.kind\(\),/);
  assert.match(attach, /api\.uploadChatVideo\(file, kind, onProgress\)/);
  assert.match(attach, /api\.uploadChatAudio\(blob, peaks, kind, onProgress\)/);
  const chat = src('infra/atoms/chat-atoms.ts');
  assert.match(chat, /new Attachments\(\s*\(\) => 'group',/, 'group chat is group');
  const dm = src('infra/atoms/dm-atoms.ts');
  assert.match(dm, /new Attachments\(\(\) => 'dm', showDmNotice/, 'a dm is a dm');
  const root = join(import.meta.dirname, '../src');
  const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && f !== join('infra', 'api.ts'));
  const callers = files.filter((f) => /api\.uploadChat(Image|Video|Audio)\(|\buploadVideo\(|\buploadVoice\(/.test(readFileSync(join(root, f), 'utf8')));
  assert.deepEqual(callers, [join('infra', 'chat-attach.ts')], 'every chat upload goes through Attachments and its kind');
});

test('the api sees every vpn refusal, on fetch and on uploads', () => {
  const api = src('infra/api.ts');
  assert.match(api, /if \(!res\.ok\) \{\s*noticeVpn\(data\);\s*throw new ApiError/);
  assert.match(api, /noticeVpn\(data\);\s*reject\(new ApiError\([^;]*xhr\.status, data\)\)/, 'an upload keeps the code');
  const atoms = src('infra/atoms/vpn-atoms.ts');
  assert.match(atoms, /onVpn\(showVpn\);/);
});

test('a refused send keeps the draft with no inline notice and no failed line', () => {
  const chat = src('infra/atoms/chat-atoms.ts');
  const keep = chat.slice(chat.indexOf('private keepForVpn('), chat.indexOf('private restore('));
  assert.match(keep, /this\.dropPending\(lost\.key\);/);
  assert.match(keep, /this\.putBack\(lost\.text, lost\.sending\);/);
  assert.match(chat, /private putBack\(text: string, sending: SendKey\) \{[^}]+store\.set\(this\.draftAtom, text\);/);
  assert.match(keep, /this\.attach\.restore\(lost\);/);
  assert.doesNotMatch(keep, /showNotice|failPending|flashNotice/);
  assert.match(chat, /if \(noticeVpn\(answer\)\) \{\s*this\.keepForVpn\(lost\);\s*return;\s*\}/, 'the rt nack');
  assert.match(chat, /\} else if \(msg\.type === 'error' && noticeVpn\(msg\)\) \{\s*this\.keepForVpn\(this\.inFlight\.shift\(\)\);/, 'the chat socket frame');
  assert.match(chat, /if \(error !== VPN_WORDS\) this\.showNotice\(error\);/, 'a sealed group send');
  const attach = src('infra/chat-attach.ts');
  assert.match(attach, /isVpn\(err\) \? this\.removePicture\(key\) :/);
  assert.match(attach, /isVpn\(err\) \? this\.dropVideo\(key\) :/);
  assert.match(attach, /isVpn\(err\) \? this\.dropVoice\(key\) :/);
});

test('the vpn modal is one ConfirmDialog in the shell with a big shield', () => {
  const dialog = src('shared-components/VpnDialog.tsx');
  assert.match(dialog, /<ConfirmDialog id="vpn" title="vpn detected" closable alone yes="ok"/);
  assert.match(dialog, /<RiShieldKeyholeLine aria-hidden className="size-12 max-md:size-24" \/>/);
  assert.match(dialog, /max-md:flex-1/, 'the hero takes the free space on a phone');
  assert.match(dialog, /\{VPN_WORDS\}/);
  assert.match(dialog, /if \(!open\) return null;/);
  assert.doesNotMatch(dialog, /\btitle=\{|Tooltip|shadow|ring-|z-\[|zIndex|self-start|justify-between/);
  const router = src('router.tsx');
  assert.match(router, /<IpBannedDialog \/>\s*<VpnDialog \/>/);
  const confirm = src('shared-components/ConfirmDialog.tsx');
  assert.match(confirm, /aria-label="close"/);
  for (const words of ['vpn detected', VPN_WORDS, 'ok']) assert.equal(words, words.toLowerCase());
});

test('the new thread box takes a vpn refusal for its footer, then gives it back', async () => {
  let opened = 0;
  let taken = 0;
  const off = onVpn(() => opened++);
  const release = takeVpn(() => taken++);
  try {
    assert.equal(noticeVpn({ error: VPN_WORDS, code: VPN }), true);
    assert.equal(taken, 1);
    assert.equal(opened, 0);
    release();
    assert.equal(noticeVpn({ error: VPN_WORDS, code: VPN }), true);
    assert.equal(taken, 1);
    assert.equal(opened, 1);
    const stale = takeVpn(() => taken++);
    const fresh = takeVpn(() => taken++);
    stale();
    noticeVpn({ code: VPN });
    assert.equal(taken, 2, 'an old release leaves the newer taker in place');
    fresh();
  } finally {
    off();
  }
  assert.equal(VPN_SHORT, VPN_SHORT.toLowerCase());
  assert.ok(VPN_SHORT.split(/\s+/).length <= 8);
});
