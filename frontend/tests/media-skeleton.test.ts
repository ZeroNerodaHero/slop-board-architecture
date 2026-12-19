import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock, test } from 'node:test';

import { fromWire } from '../src/infra/chat-wire.ts';
import { keepLoaded, wasLoaded } from '../src/infra/media-cache.ts';
import { boxStyle, FALLBACK_SIZE, fitSize, sizeOf, sizesOf, withSize } from '../src/infra/picture-size.ts';
import { dropSealed, holdSealed, SEALED_GRACE_MS, sealedOpened, sealedUrl } from '../src/infra/sealed-urls.ts';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const box = read('shared-components/MediaBox.tsx');
const panel = read('shared-components/ChatPanel.tsx');
const friend = read('shared-components/FriendChat.tsx');
const sealed = read('shared-components/shield/SealedMedia.tsx');
const embed = read('shared-components/LinkEmbed.tsx');
const emote = read('shared-components/Emote.tsx');
const shown = read('infra/shield/shown.ts');
const ID = '6b1e0c3a-7c2d-4e5f-9a10-11b12c13d14e';
const OTHER = '7c2d0c3a-7c2d-4e5f-9a10-11b12c13d14e';

class FakeImage {
  decoding = '';
  src = '';
}

test('sizes from the wire keep only positive sides', () => {
  assert.deepEqual(sizeOf([640, 240]), [640, 240]);
  assert.equal(sizeOf([0, 240]), null);
  assert.equal(sizeOf([640]), null);
  assert.equal(sizeOf(['640', 240]), null);
  assert.equal(sizeOf([640, 100_000]), null);
  assert.deepEqual(sizesOf({ [ID]: [640, 240], [OTHER]: [-1, 2], bad: 'x' }), { [ID]: [640, 240] });
  assert.equal(sizesOf({ [ID]: [0, 0] }), undefined);
  assert.equal(sizesOf([[640, 240]]), undefined);
  assert.equal(sizesOf(null), undefined);
});

test('withSize adds a sealed ref only when it has both sides', () => {
  assert.deepEqual(withSize(undefined, ID, 320, 200), { [ID]: [320, 200] });
  assert.equal(withSize(undefined, ID, undefined, 200), undefined);
  assert.deepEqual(withSize({ [ID]: [1, 1] }, OTHER, 0, 5), { [ID]: [1, 1] });
});

test('a stored size scales down into the max box and never up', () => {
  assert.deepEqual(fitSize([640, 240], [448, 120]), [320, 120]);
  assert.deepEqual(fitSize([1000, 100], [448, 120]), [448, 45]);
  assert.deepEqual(fitSize([100, 50], [448, 120]), [100, 50]);
  assert.deepEqual(fitSize([1, 4000], [448, 120]), [1, 120]);
});

test('an old row with no size gets the fallback shape filling the max box', () => {
  assert.deepEqual(FALLBACK_SIZE, [4, 3]);
  assert.deepEqual(fitSize(undefined, [448, 120]), [160, 120]);
  assert.deepEqual(fitSize(null, [256, 80]), [107, 80]);
});

test('the box style reserves width and ratio, and shrinks with a narrow phone', () => {
  assert.deepEqual(boxStyle({ size: [640, 240], max: [448, 120] }), { width: 320, maxWidth: '100%', aspectRatio: '320 / 120' });
  assert.deepEqual(boxStyle({ size: [300, 600], max: [240, 320], wide: true }), { width: '100%', aspectRatio: '0.75' });
  assert.deepEqual(boxStyle({ size: [640, 240], max: [240, 320], wide: true }), { width: '100%', aspectRatio: `${240 / 90}` });
  assert.equal(boxStyle({ size: [640, 240] }), undefined, 'no max fills a parent that already holds the box');
});

test('fromWire keeps the sizes the api sends and drops bad ones', () => {
  const line = fromWire({ id: '1-0', from: 'a', text: '', images: [ID, OTHER], sizes: { [ID]: [640, 240], [OTHER]: [0, 1] } } as Parameters<typeof fromWire>[0]);
  assert.deepEqual(line.sizes, { [ID]: [640, 240] });
  assert.equal(fromWire({ id: '1-0', from: 'a', text: '', images: [ID] } as Parameters<typeof fromWire>[0]).sizes, undefined);
});

test('a picture seen once is known loaded, and the cache stays bounded', () => {
  const was = (globalThis as { Image?: unknown }).Image;
  (globalThis as { Image?: unknown }).Image = FakeImage;
  try {
    const src = `/api/chat-images/${ID}`;
    assert.equal(wasLoaded(src), false);
    keepLoaded(src);
    assert.equal(wasLoaded(src), true);
    for (let i = 0; i < 500; i++) keepLoaded(`/api/chat-images/x${i}`);
    assert.equal(wasLoaded(src), false, 'the oldest falls out');
    assert.equal(wasLoaded('/api/chat-images/x499'), true);
  } finally {
    (globalThis as { Image?: unknown }).Image = was;
  }
});

test('a sealed picture stays open for a quick group switch, then is let go', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const revoked: string[] = [];
  const revoke = mock.method(URL, 'revokeObjectURL', (url: string) => void revoked.push(url));
  try {
    let opens = 0;
    const open = () => {
      opens += 1;
      return Promise.resolve({ state: 'ok' as const, url: 'blob:one', sensitive: false });
    };
    await holdSealed(ID, open);
    assert.equal(sealedUrl(ID), 'blob:one');
    dropSealed(ID);
    mock.timers.tick(SEALED_GRACE_MS - 1);
    assert.equal(sealedUrl(ID), 'blob:one', 'still there inside the grace');
    await holdSealed(ID, open);
    assert.equal(opens, 1, 'not opened again');
    mock.timers.tick(SEALED_GRACE_MS * 2);
    assert.equal(sealedUrl(ID), 'blob:one', 'held again, so kept');
    dropSealed(ID);
    mock.timers.tick(SEALED_GRACE_MS);
    assert.equal(sealedOpened(ID), null);
    assert.deepEqual(revoked, ['blob:one']);
  } finally {
    revoke.mock.restore();
    mock.timers.reset();
  }
});

test('one shared MediaBox draws every chat picture, with a flat skeleton and an opacity fade', () => {
  assert.ok(box.includes("export const SKELETON = 'bg-backgroundTertiary';"));
  assert.ok(box.includes('motion-safe:animate-pulse'));
  assert.ok(box.includes('transition-opacity duration-150'));
  assert.ok(box.includes("phase === 'ok' ? 'opacity-100' : 'opacity-0'"));
  assert.ok(box.includes('<RiFileDamageLine aria-hidden'), 'a flat broken picture icon on error');
  assert.ok(box.includes('wasLoaded(src)'), 'seen pictures skip the skeleton');
  assert.ok(!/gradient|shimmer/.test(box), 'no shimmer');
  const images = panel.slice(panel.indexOf('export function ChatImages'), panel.indexOf('const BOT_BADGE'));
  assert.ok(!images.includes('<img'), 'ChatImages draws no bare img');
  assert.ok(images.includes('<MediaBox'));
  assert.ok(embed.includes('<MediaBox src={embedImageSrc(picture)}'));
  assert.ok(emote.includes("'data-emote': id"), 'emotes keep img[data-emote] with its alt');
});

test('group chat and dms hand the stored sizes to the pictures and hold the box while sealed media opens', () => {
  for (const src of [panel, friend]) {
    assert.ok(src.includes('<ChatImages ids={line.images} sizes={line.sizes} />') || src.includes('<ChatMedia ids={line.images} sizes={line.sizes} video={line.video} />'));
    assert.match(src, /ids=\{line\.video \? \[\.\.\.line\.images, line\.video\.id, line\.video\.poster\] : line\.images\} shaped>/);
  }
  assert.ok(sealed.includes("if (state === 'pending' && shaped) return <MediaPending>{children}</MediaPending>;"));
  assert.ok(shown.includes('withSize(all, r.id, r.w, r.h)'), 'sealed sizes come from the encrypted refs');
});

test('house rules hold in the media skeleton files', () => {
  for (const src of [box, read('infra/picture-size.ts'), read('infra/media-cache.ts'), read('infra/sealed-urls.ts'), sealed]) {
    assert.ok(!/^\s*\/\/|\/\*|\{\/\*/m.test(src), 'no comments');
    assert.ok(!/\btitle=/.test(src), 'tooltips, not title');
    assert.ok(!/shadow-|\bring-/.test(src), 'no shadow or ring');
    assert.ok(!/\bz-\[?\d/.test(src) && !/zIndex/.test(src), 'no hardcoded z-index');
  }
});
