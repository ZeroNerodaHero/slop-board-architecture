import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  byViewers,
  favoritesFirst,
  featuredGroup,
  GROUP_SORTS,
  HOME_WALL,
  liveInGroups,
  liveOf,
  matching,
  mosaic,
  oddLast,
  sortGroups,
  tileSize,
  uptime,
  wall,
  wallSize
} from '../src/app/home/arrange.ts';

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8');
const home = read('app/home/HomePage.tsx');
const liveWall = read('app/home/LiveWall.tsx');
const activePage = read('app/home/ActivePage.tsx');
const cards = read('app/home/live-cards.tsx');
const carousel = read('shared-components/Carousel.tsx');
const explore = read('app/explore/ExplorePage.tsx');

function block(src: string, start: string, end: string): string {
  const from = src.indexOf(start);
  assert.notEqual(from, -1, start);
  const to = src.indexOf(end, from + start.length);
  assert.notEqual(to, -1, end);
  return src.slice(from, to);
}

const now = Date.parse('2026-12-03T12:00:00Z');
const at = (mins: number) => new Date(now - mins * 60_000).toISOString();
const stream = (name: string, viewers: number | null, mins: number | null) => ({ name, viewers, since: mins === null ? null : at(mins) });
const views = (list: { name: string; viewers: number | null }[]) => (name: string) => list.find((s) => s.name === name)?.viewers ?? null;

test('home is a live wall: the most watched leads, capped near one screen', () => {
  const list = [stream('a', 5, 10), stream('b', 90, 20), stream('c', null, 30), stream('d', 40, 40), stream('e', 40, 50), stream('f', 1, 60), stream('g', 2, 70)];
  const ranked = byViewers(list, views(list));
  assert.deepEqual(
    ranked.map((s) => s.name),
    ['b', 'd', 'e', 'a', 'g', 'f', 'c']
  );
  const tiles = wall(list, views(list));
  assert.equal(HOME_WALL, 6);
  assert.deepEqual(
    tiles.map((t) => [t.stream.name, t.size]),
    [
      ['b', 'lead'],
      ['d', 'large'],
      ['e', 'large'],
      ['a', 'medium'],
      ['g', 'medium'],
      ['f', 'medium']
    ]
  );
  assert.deepEqual(
    wall([], () => 0),
    []
  );
});

const SPAN: Record<string, [number, number]> = { solo: [12, 7], lead: [7, 6], tall: [5, 6], large: [5, 3], stack: [5, 2], wide: [6, 3], medium: [4, 3] };

test('the wall tiles a full rectangle on desktop for any count, and a lone last tile spans the row on phone', () => {
  for (let live = 1; live <= 12; live++) {
    const shown = Math.min(live, HOME_WALL);
    const sizes = Array.from({ length: shown }, (_, i) => wallSize(i + 1, shown));
    const area = sizes.reduce((sum, size) => sum + SPAN[size][0] * SPAN[size][1], 0);
    const rows = shown === 1 ? 7 : shown <= 4 ? 6 : 9;
    assert.equal(area, 12 * rows, `${live} live: ${sizes.join(',')}`);
    const phone = 1 + Math.ceil((shown - 1) / 2);
    const lone = Array.from({ length: shown }, (_, i) => oddLast(i + 1, shown)).filter(Boolean).length;
    assert.equal(lone, shown > 1 && (shown - 1) % 2 === 1 ? 1 : 0, `${live} live`);
    assert.ok(phone <= 4);
  }
  assert.deepEqual(
    [1, 2, 3, 4, 5].map((n) => Array.from({ length: n }, (_, i) => wallSize(i + 1, n)).join(',')),
    ['solo', 'lead,tall', 'lead,large,large', 'lead,stack,stack,stack', 'lead,large,large,wide,wide']
  );
  assert.equal(oddLast(6, 6), true);
  assert.equal(oddLast(5, 5), false);
  assert.equal(oddLast(1, 1), false);
});

test('home renders the mosaic as a wall under the active streams header, with the hero caption on the lead', () => {
  const page = block(home, 'export function HomePage(', '\n}\n');
  assert.match(page, /<LiveColumn live=\{live\} \/>/);
  assert.doesNotMatch(page, /<LiveWall/);
  assert.doesNotMatch(home, /HomeLive|splitHero|UP_NEXT|HERO_ROW|id="up-next"|id="everyone-live"|<Hero /);
  assert.doesNotMatch(cards, /export function Hero\(/);
  const mosaicFn = block(liveWall, 'export function LiveWall(', '\n}\n');
  assert.match(mosaicFn, /wallTiles\(shown \?\? \[\], \(\) => null, cap\)/);
  assert.match(mosaicFn, /cap = HOME_WALL/);
  assert.doesNotMatch(mosaicFn, /homeViewersAtom/);
  assert.match(mosaicFn, /cn\(MOSAIC, WALL_GAP\)/);
  assert.match(liveWall, /const WALL_GAP = 'gap-3';/);
  assert.match(liveWall, /const ODD_LAST = 'max-md:col-span-6 max-md:row-span-3';/);
  const tile = block(liveWall, 'function MosaicTile(', '\n}\n');
  assert.match(tile, /<HeroCaption stream=\{stream\} idPrefix="hero-" follow fold=\{fold\} \/>/);
  assert.doesNotMatch(tile, /ShareBar|\bwall\b/);
  assert.match(tile, /cn\(place \?\? cn\(WALL\[size\], oddLast\(rank, total\) && ODD_LAST\), 'relative min-w-0'\)/);
  assert.match(tile, /block line-clamp-2 font-semibold leading-tight \[overflow-wrap:anywhere\] max-md:text-sm/);
  const caption = block(cards, 'export function HeroCaption(', '\n}\n');
  assert.match(caption, /bg-gradient-to-t from-black\/90/);
  assert.match(caption, /up <Uptime since=\{stream\.since\} \/>/);
  assert.match(caption, /<FollowButton id=\{`\$\{idPrefix\}follow-/);
  assert.match(caption, /buttonClassName\('primary', 'h-10 px-5 py-0 text-sm'\)\}>\s*watch\s*<\/Link>/);
  assert.match(caption, /compact \? 'truncate' : 'line-clamp-2 \[overflow-wrap:anywhere\]'/);
});

test('uptime reads like the mock', () => {
  assert.equal(uptime(null, now), '');
  assert.equal(uptime(at(0), now), 'now');
  assert.equal(uptime(at(52), now), '52m');
  assert.equal(uptime(at(65), now), '1h 05m');
  assert.equal(uptime(at(192), now), '3h 12m');
  assert.equal(uptime(at(60 * 26), now), '1d 2h');
});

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

test('mosaic tiles follow viewer rank with each share of all viewers', () => {
  const list = [stream('a', 10, 5), stream('b', 60, 5), stream('c', 30, 5), stream('d', 0, 5), stream('e', null, 5), stream('f', 0, 5), stream('g', 0, 5)];
  const tiles = mosaic(list, views(list));
  assert.deepEqual(
    tiles.map((t) => [t.stream.name, t.rank, t.size]),
    [
      ['b', 1, 'lead'],
      ['c', 2, 'large'],
      ['a', 3, 'large'],
      ['d', 4, 'medium'],
      ['e', 5, 'medium'],
      ['f', 6, 'medium'],
      ['g', 7, 'small']
    ]
  );
  assert.equal(tiles[0].share, 0.6);
  assert.equal(tiles[1].share, 0.3);
  assert.equal(tiles[4].share, 0);
  assert.ok(Math.abs(tiles.reduce((sum, t) => sum + t.share, 0) - 1) < 1e-9);
  assert.deepEqual(
    mosaic([stream('x', 0, 1), stream('y', 0, 1)], () => 0).map((t) => t.share),
    [0, 0]
  );
  assert.equal(tileSize(1, 1), 'solo');
  assert.equal(tileSize(2, 2), 'tall');
  const tile = block(liveWall, 'function MosaicTile(', '\n}\n');
  assert.doesNotMatch(tile, /rank-|data-rank|\{rank\}/);
});

test('active streams is the home wall with every stream, a search box in the header and no just started rail', () => {
  const list = 'abcdefgh'.split('').map((name, i) => stream(name, 8 - i, 5));
  assert.deepEqual(
    wall(list, views(list), Infinity).map((t) => t.size),
    ['lead', 'large', 'large', 'medium', 'medium', 'medium', 'medium', 'medium']
  );
  assert.deepEqual(
    wall(list.slice(0, 5), views(list), Infinity).map((t) => t.size),
    ['lead', 'large', 'large', 'wide', 'wide']
  );
  const named = [
    { name: 'Mango', bio: 'late night' },
    { name: 'pixel', bio: 'PEPPER talk' },
    { name: 'disco', bio: '' }
  ];
  assert.deepEqual(matching(named, ' mAn ')?.map((s) => s.name), ['Mango']);
  assert.deepEqual(matching(named, 'pepper')?.map((s) => s.name), ['pixel']);
  assert.equal(matching(named, ''), named);
  assert.deepEqual(matching(named, 'zzz'), []);
  assert.equal(matching(undefined, 'a'), undefined);
  const active = block(activePage, 'export function ActivePage(', '\n}\n');
  assert.match(active, /titleEnd=\{<ActiveSearch \/>\}/);
  assert.match(active, /<LiveWall live=\{live\} streams=\{shown\} cap=\{Infinity\} \/>/);
  assert.match(active, /matching\(ranked, query\)/);
  const search = block(activePage, 'function ActiveSearch(', '\n}\n');
  assert.match(search, /<SearchInput\s+id="active-search"/);
  assert.match(search, /params\.get\('q'\)/);
  assert.match(search, /\{ replace: true \}/);
  assert.match(search, /event\.key !== 'Escape'/);
  assert.match(search, /window\.setTimeout\(\(\) => put\(next\), SEARCH_MS\)/);
  assert.match(activePage, /const SEARCH_MS = 100;/);
  assert.match(block(liveWall, 'function NoMatches(', '\n}\n'), /<p>no streams found<\/p>/);
  for (const src of [home, liveWall, activePage]) assert.doesNotMatch(src, /JustStartedRail|just-started|ActiveStats|active-stats|MiniCard|ShareBar/);
  assert.doesNotMatch(activePage, /from '@\/app\/home\/HomePage'/);
  assert.doesNotMatch(cards, /export function MiniCard\(/);
});

test('the featured group has the most live members, then the most members', () => {
  const g = (name: string, members: number, live: string[] = []) => ({ name, members, live });
  assert.equal(featuredGroup([g('a', 10, ['x']), g('b', 5, ['y', 'z']), g('c', 900)])?.name, 'b');
  assert.equal(featuredGroup([g('a', 10, ['x']), g('b', 50, ['y'])])?.name, 'b');
  assert.equal(featuredGroup([g('a', 10), g('b', 50), g('c', 20)])?.name, 'b');
  assert.equal(featuredGroup([]), null);
  const live = [{ name: 'y' }, { name: 'x' }, { name: 'q' }];
  assert.deepEqual(
    liveInGroups([g('a', 1, ['x']), g('b', 1, ['y', 'x'])], live).map(({ stream, group }) => `${stream.name}@${group.name}`),
    ['y@b', 'x@a']
  );
  assert.deepEqual(
    liveOf(g('b', 1, ['x', 'q']), live).map((s) => s.name),
    ['x', 'q']
  );
  const sorted = [g('a', 10, ['x']), g('b', 50), g('c', 20, ['y', 'z'])];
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

test('groups page: featured banner, search with sort buttons, create tile first, live now in groups, discover, people kept', () => {
  assert.match(explore, /const featured = featuredGroup\(shownGroups\)/);
  assert.match(explore, /<FeaturedGroup group=\{featured\} streams=\{liveOf\(featured, live\)\} \/>/);
  assert.match(explore, /GROUP_SORTS\.map/);
  assert.match(explore, /aria-pressed=\{sort === option\.id\}/);
  const yours = block(explore, '<section id="yours"', '</section>');
  assert.ok(yours.indexOf('<MakeTile') < yours.indexOf('<GroupSquare'), 'create tile first');
  assert.match(block(explore, 'function MakeTile(', '\n}\n'), /signedIn \? 'create group' : 'log in to create'/);
  assert.match(explore, /id="groups-create"/);
  assert.match(explore, /<MakeGroupDialog/);
  assert.match(explore, /<Carousel\s+id="live-groups-row"/);
  assert.match(explore, /corner=\{<GroupChip group=\{group\} \/>\}/);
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
  assert.match(banner, /join\s*<\/Button>\s*\)\}\s*<span\s+aria-hidden\s+className="box-border flex h-9 w-9 items-center justify-center rounded-control border border-white\/30 bg-black\/80 text-white[^"]*"\s*>\s*<RiArrowRightLine size=\{18\} \/>\s*<\/span>\s*<\/div>/);
  assert.doesNotMatch(banner, />\s*open\s*</);
  assert.doesNotMatch(banner, /buttonClassName|active:scale|scale-\[/);
  assert.match(banner, /bg-clip-padding/);
  assert.match(banner, /has-\[>a:focus-visible\]:outline-2/);
  assert.match(banner, /has-\[>a:focus-visible\]:outline has-/);
  assert.doesNotMatch(banner, /className=\{cn\('[^']*has-\[>a:focus-visible\]:outline /);
  assert.match(banner, /group-has-\[>a:hover\]\/featured:decoration-current/);
  assert.match(banner, /<div className="pointer-events-none absolute bottom-4 right-4 z-10 flex items-center gap-2 max-md:bottom-3 max-md:right-3">/);
  assert.match(banner, /className="pointer-events-auto relative z-10 box-border h-9 min-h-0 border px-5 py-0 leading-none max-md:min-h-0"/);
  assert.match(banner, /group-has-\[>a:focus-visible\]\/featured:opacity-100 max-md:opacity-100 \[@media\(hover:none\)\]:opacity-100"/);
  assert.match(banner, /className="pointer-events-auto relative z-10 aspect-video/);
  assert.doesNotMatch(banner, /title=|shadow|ring-/);
});

test('featured banner: channel chips sit in the pill row, the right column is only for live streams', () => {
  const banner = block(explore, 'function FeaturedGroup(', '\n}\n');
  assert.match(explore, /const FEATURED_CHANNELS = 3;/);
  assert.match(explore, /const FEATURED_CHANNELS_PHONE = 2;/);
  assert.doesNotMatch(banner, /channels' : 'channel'|'channel' : 'channels'|aspect-video flex-col/);
  assert.match(banner, /<span id="featured-channels" className="contents">/);
  assert.match(banner, /!group\.mine && 'max-md:pr-\[84px\]', shown\.length === 0 && 'md:pr-36'/);
  assert.match(banner, /<span className="max-w-\[160px\] truncate">\{channel\.name\}<\/span>/);
  assert.match(banner, /\+\{more\} more<\/span>/);
  assert.match(banner, /\+\{morePhone\}<\/span>/);
  assert.match(banner, /i >= FEATURED_CHANNELS_PHONE && 'max-md:hidden'/);
  assert.match(banner, /\{shown\.length > 0 && \(\s*<div className="pointer-events-none relative grid grid-cols-2/);
  assert.match(banner, /\$\{shown\.length > 0 \? 'md:grid-cols-\[minmax\(0,1fr\)_minmax\(0,520px\)\]' : ''\}/);
});

test('the redesign keeps the repo rules', () => {
  for (const [name, src] of [
    ['home', home],
    ['cards', cards],
    ['carousel', carousel],
    ['explore', explore]
  ]) {
    assert.doesNotMatch(src, /shadow|ring-|<select|z-\[|\/\/ |\/\*/, name);
    assert.doesNotMatch(src, /rounded-(sm|md|lg|xl|2xl|full)\b|rounded-\[/, name);
  }
});

test('home above the fold: trending groups on the left fit whole 56px rows, the streams column snaps to them', () => {
  const page = block(home, 'export function HomePage(', '\n}\n');
  assert.match(page, /id="home-top"/);
  assert.match(page, /md:grid-cols-\[3fr_7fr\] min-\[1100px\]:grid-cols-\[1fr_2fr\]/);
  assert.match(page, /style=\{phone \|\| !livePublic \? undefined : \{ height: fit\.height \}\}/);
  assert.match(page, /\{livePublic && \(/);
  assert.ok(page.indexOf('<LiveColumn') < page.indexOf('<Groups rows={fit.rows} />'));
  assert.doesNotMatch(home, /Carousel|GroupSquare|HOME_WALL|sortGroups|overflow-y-auto/);
  const column = block(liveWall, 'export function LiveColumn(', '\n}\n');
  assert.match(liveWall, /const COLUMN_COUNT = 3;/);
  assert.match(column, /wallTiles\(ranked \?\? \[\], \(\) => null, COLUMN_COUNT\)/);
  assert.match(column, /empty=\{<ColumnEmpty \/>\}/);
  const groups = block(home, 'function Groups(', '\n}\n');
  assert.match(groups, /queryKey: \['trending'\], queryFn: homeGroups/);
  assert.match(groups, /className="flex min-w-0 flex-col md:order-first"/);
  assert.match(groups, /groups\.slice\(0, phone \? GROUPS_PHONE : fit\)/);
  assert.match(groups, /gridTemplateRows: \x60repeat\(\$\{fit\}, minmax\(\$\{ROW_H\}px, 1fr\)\)\x60/);
  assert.doesNotMatch(home, /MakeCell|home-groups-make-cell|\bspare\b|function Followed|followingAtom|id="followed/);
  assert.match(page, /<PageFrame wide shell>/);
  assert.match(groups, /id="home-groups-all"[^>]*md:hidden/);
  assert.match(groups, /RiCompass3Line aria-hidden size=\{32\}[\s\S]*no groups yet[\s\S]*make a group/);
  const row = block(home, 'function GroupRow(', '\n}\n');
  assert.doesNotMatch(row, /RiArrowRightSLine|title=|shadow|ring-/);
  assert.match(row, /groupBanner\(server\.name, server\.banner, 'wide'\)/);
  assert.match(row, /\{live > 0 && \(/);
  assert.match(row, /\{server\.mine && <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-primaryBlue" \/>\}/);
  assert.match(row, /compactCount\(server\.members\)/);
  assert.match(home, /const GROUP_ROW =\s*'group relative flex h-16 [^']*md:h-full md:min-h-\[56px\][^']*md:pl-4[^']*active:scale-\[0\.97\]/);
  assert.match(liveWall, /const COLUMN = 'grid grid-cols-2 gap-3 md:h-full md:grid-rows-\[minmax\(0,1fr\)_auto\]';/);
  assert.match(explore, /const makeName = making \?\? \(wantsMake && canMake \? '' : null\);/);
});

test('fitRows fills the viewport and counts whole 56px rows with 6px gaps', async () => {
  const { fitRows } = await import('../src/app/home/fit-rows.ts');
  assert.deepEqual(fitRows(640, 0), { rows: 9, height: 640 });
  assert.deepEqual(fitRows(800, 0), { rows: 11, height: 800 });
  assert.deepEqual(fitRows(900, 0), { rows: 13, height: 900 });
  assert.deepEqual(fitRows(1080, 0), { rows: 16, height: 1080 });
  assert.deepEqual(fitRows(1400, 0), { rows: 21, height: 1400 });
  assert.deepEqual(fitRows(300, 0), { rows: 7, height: 520 });
  assert.equal(fitRows(800, 40).rows, 10);
  assert.equal(fitRows(800, 40).height, 760);
  assert.equal(fitRows(2400, 0).height, 1600);
});
