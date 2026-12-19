import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { favoritesFirst, featuredGroup, GROUP_SORTS, sortGroups } from '../src/app/home/arrange.ts';

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8');
const home = read('app/home/HomePage.tsx');
const carousel = read('shared-components/Carousel.tsx');
const explore = read('app/explore/ExplorePage.tsx');

function block(src: string, start: string, end: string): string {
  const from = src.indexOf(start);
  assert.notEqual(from, -1, start);
  const to = src.indexOf(end, from + start.length);
  assert.notEqual(to, -1, end);
  return src.slice(from, to);
}

test('the carousel scrolls by boxed back and more buttons with tooltips, snaps, and respects reduced motion', () => {
  assert.match(carousel, /snap-x snap-mandatory/);
  assert.match(carousel, /\[&>li\]:snap-start/);
  assert.match(carousel, /prefers-reduced-motion: reduce/);
  assert.match(carousel, /behavior: still\(\) \? 'auto' : 'smooth'/);
  assert.match(carousel, /<Tooltip content="back">/);
  assert.match(carousel, /<Tooltip content="more">/);
  assert.match(carousel, /aria-label="back"/);
  assert.match(carousel, /aria-label="more"/);
  assert.equal(carousel.match(/buttonClassName\('secondary', 'h-8 w-8 p-0'\)/g)?.length, 2);
  assert.doesNotMatch(carousel, /setInterval|autoplay|title=/);
});

test('the featured group has the most members', () => {
  const g = (name: string, members: number) => ({ name, members });
  assert.equal(featuredGroup([g('a', 10), g('b', 50), g('c', 20)])?.name, 'b');
  assert.equal(featuredGroup([g('a', 10), g('b', 10)])?.name, 'a');
  assert.equal(featuredGroup([]), null);
  const sorted = [g('a', 10), g('b', 50), g('c', 20)];
  assert.deepEqual(
    sortGroups(sorted, 'members').map((s) => s.name),
    ['b', 'c', 'a']
  );
  const j = (name: string, members: number, joined_at: number | null, created_at: number, favorite = false) => ({ name, members, joined_at, created_at, favorite });
  const joined = [j('a', 5, 300, 10), j('b', 9, 100, 20), j('c', 1, null, 200), j('d', 2, 50, 5, true)];
  assert.deepEqual(
    sortGroups(joined, 'recent').map((s) => s.name),
    ['d', 'a', 'c', 'b']
  );
  assert.deepEqual(
    sortGroups(joined, 'oldest').map((s) => s.name),
    ['d', 'b', 'c', 'a']
  );
  assert.deepEqual(
    sortGroups(joined, 'members').map((s) => s.name),
    ['d', 'b', 'a', 'c']
  );
  assert.deepEqual(
    favoritesFirst(joined).map((s) => s.name),
    ['d', 'a', 'b', 'c']
  );
  assert.deepEqual(
    GROUP_SORTS.map((s) => s.label),
    ['most members', 'recently joined', 'oldest joined']
  );
});

test('groups page: featured banner, search with sort buttons, create tile first, discover, people kept', () => {
  assert.match(explore, /const featured = featuredGroup\(shownGroups\)/);
  assert.match(explore, /<FeaturedGroup group=\{featured\} \/>/);
  assert.match(explore, /GROUP_SORTS\.map/);
  assert.match(explore, /aria-pressed=\{sort === option\.id\}/);
  const yours = block(explore, '<section id="yours"', '</section>');
  assert.ok(yours.indexOf('<MakeTile') < yours.indexOf('<GroupSquare'), 'create tile first');
  assert.match(block(explore, 'function MakeTile(', '\n}\n'), /signedIn \? 'create group' : 'log in to create'/);
  assert.match(explore, /id="groups-create"/);
  assert.match(explore, /<MakeGroupDialog/);
  assert.match(explore, /<Carousel\s+id="yours-row"/);
  assert.match(explore, /<Section\s+id="public"\s+title="discover"/);
  assert.match(explore, /<section id="people"/);
  assert.doesNotMatch(explore, /online|in voice|peak|newest/);
});

test('featured banner: amber chip, the whole card opens the group, join stays the only button', () => {
  const banner = block(explore, 'function FeaturedGroup(', '\n}\n');
  assert.match(banner, /id="featured-chip"[^>]*bg-amber-400[^>]*text-neutral-900/);
  assert.match(banner, /<RiStarFill aria-hidden size=\{14\}/);
  assert.match(banner, /featured group/);
  assert.match(
    banner,
    /<Link id="featured-open" to=\{groupPath\(group\.name\)\} aria-label=\{`open \$\{words\.title\}`\} className="absolute inset-0 outline-none" \/>/
  );
  assert.match(
    banner,
    /join\s*<\/Button>\s*\)\}\s*<span\s+aria-hidden\s+className="box-border flex h-9 w-9 items-center justify-center rounded-control border border-white\/30 bg-black\/80 text-white[^"]*"\s*>\s*<RiArrowRightLine size=\{18\} \/>\s*<\/span>\s*<\/div>/
  );
  assert.doesNotMatch(banner, />\s*open\s*</);
  assert.doesNotMatch(banner, /buttonClassName|active:scale|scale-\[/);
  assert.match(banner, /bg-clip-padding/);
  assert.match(banner, /has-\[>a:focus-visible\]:outline-2/);
  assert.match(banner, /has-\[>a:focus-visible\]:outline has-/);
  assert.doesNotMatch(banner, /className=\{cn\('[^']*has-\[>a:focus-visible\]:outline /);
  assert.match(banner, /group-has-\[>a:hover\]\/featured:decoration-current/);
  assert.match(banner, /<div className="pointer-events-none absolute bottom-\[19px\] right-4 z-10 flex items-center gap-2 max-md:bottom-\[15px\] max-md:right-3">/);
  assert.match(banner, /className="pointer-events-auto relative z-10 box-border h-9 min-h-0 border px-5 py-0 text-sm leading-none max-md:min-h-0"/);
  assert.match(banner, /group-has-\[>a:focus-visible\]\/featured:opacity-100 max-md:opacity-100 \[@media\(hover:none\)\]:opacity-100"/);
  assert.doesNotMatch(banner, /title=|shadow|ring-/);
});

test('featured banner: channel chips sit in the pill row', () => {
  const banner = block(explore, 'function FeaturedGroup(', '\n}\n');
  assert.match(explore, /const FEATURED_CHANNELS = 3;/);
  assert.match(explore, /const FEATURED_CHANNELS_PHONE = 2;/);
  assert.doesNotMatch(banner, /channels' : 'channel'|'channel' : 'channels'|aspect-video flex-col/);
  assert.match(banner, /<span id="featured-channels" className="contents">/);
  assert.match(banner, /group\.mine \? 'max-md:pr-8' : 'max-md:pr-28', 'md:pr-36'/);
  assert.match(banner, /<span className="max-w-\[160px\] truncate">\{channel\.name\}<\/span>/);
  assert.match(banner, /\+\{more\} more<\/span>/);
  assert.match(banner, /\+\{morePhone\}<\/span>/);
  assert.match(banner, /cn\(PILL, 'max-w-full', i >= FEATURED_CHANNELS_PHONE && 'max-md:hidden'\)/);
});

test('the redesign keeps the repo rules', () => {
  for (const [name, src] of [
    ['home', home],
    ['carousel', carousel],
    ['explore', explore]
  ]) {
    assert.doesNotMatch(src, /shadow|ring-|<select|z-\[|\/\/ |\/\*/, name);
    assert.doesNotMatch(src, /rounded-(sm|md|lg|xl|2xl|full)\b|rounded-\[/, name);
  }
});
