import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { SECTION_TITLE } from '../src/shared-components/section.ts';

const read = (path: string) => readFileSync(join(import.meta.dirname, '../src', path), 'utf8');
const home = read('app/home/HomePage.tsx');
const frame = read('shared-components/PageFrame.tsx');
const explore = read('app/explore/ExplorePage.tsx');

function block(src: string, start: string, end: string): string {
  const from = src.indexOf(start);
  assert.notEqual(from, -1, start);
  const to = src.indexOf(end, from + start.length);
  assert.notEqual(to, -1, end);
  return src.slice(from, to);
}

test('the home groups heading pill is the link, with a trailing arrow and a tooltip', () => {
  assert.doesNotMatch(home, /MoreLink|aside=/);
  assert.match(home, /to="\/groups"\s+label="all groups"\s+linkId="home-groups-more"/);
  const part = block(home, 'function Part(', '\n}\n');
  assert.match(part, /<Tooltip content=\{label\}>\s*<Link id=\{linkId\} to=\{to\} className=\{cn\(SECTION_TITLE, line, 'text-sm', TITLE_LINK\)\}>/);
  assert.match(part, /<RiArrowRightSLine aria-hidden size=\{14\} className=\{TITLE_ARROW\} \/>/);
  assert.doesNotMatch(part, /\stitle=/);
  const link = block(home, 'const TITLE_LINK', ';\n');
  assert.match(link, /bubble:hover:bg-secondaryStroke/);
  assert.match(link, /hover:border-textPrimary/);
  assert.doesNotMatch(link, /shadow|ring-|translate|active:scale|transition-/);
  const arrow = block(home, 'const TITLE_ARROW', ';\n');
  assert.match(arrow, /group-hover\/title:text-textPrimary/);
  assert.doesNotMatch(arrow, /translate|transition-/);
  assert.match(part, /flex h-12 w-fit bubble:h-14 bubble:pt-2 items-center gap-2 max-md:static/);
});

test('only the heading pill links out to /groups', () => {
  assert.doesNotMatch(home, /id="active-home"|id="groups-home"/);
  assert.doesNotMatch(home, /to="\/active"/);
  assert.equal(home.match(/to="\/groups"/g)?.length, 1);
  assert.match(home, /heading="trending groups"/);
  assert.doesNotMatch(home, /id="groups-count"/);
});

test('the home groups section says create group only in the link of its empty list', () => {
  const groups = block(home, 'function Groups(', '\n}\n');
  assert.doesNotMatch(groups, /home-groups-create|setMaking|MakeGroupDialog/);
  const link = block(block(groups, '{data && groups.length === 0 && (', '\n      )}\n'), '<Link id="home-groups-make"', '</Link>');
  assert.match(link, />\s*create group\s*$/);
  assert.doesNotMatch(groups.replace(link, ''), /create group/);
  assert.doesNotMatch(home, /MakeGroupDialog|mayMakeGroup/);
  assert.match(explore, /id="groups-create"/);
  assert.match(explore, /<MakeGroupDialog/);
});

test('home and the section header share one section title module', () => {
  assert.doesNotMatch(home, /const (SECTION_TITLE|NEW_LINE|OFFLINE_LINE|SECTION_COUNT) =/);
  assert.match(home, /from '@\/shared-components\/section'/);
  assert.match(frame, /from '@\/shared-components\/section'/);
  assert.match(SECTION_TITLE, /border-b-4/);
  assert.match(SECTION_TITLE, /bubble:rounded-control/);
});

test('home, groups and a group room share one page container and header row', () => {
  assert.match(frame, /const SHELL = 'mx-auto w-full max-w-\[1600px\] px-6 pb-10 max-md:px-4';/);
  assert.match(frame, /const SHELL_ROW = 'sticky top-\[var\(--banner-h,0px\)\] z-30 flex h-12 items-center gap-4 bg-background bubble:h-14 bubble:pt-2';/);
  const row = block(frame, 'function ShellRow(', '\n}\n');
  assert.match(row, /<div className="ml-auto flex shrink-0 items-center gap-2">\s*\{end\}\s*<TopActions \/>/);
  assert.doesNotMatch(block(frame, '  if (shell) {', '\n  }\n'), /BUBBLE_HEADER|flex-wrap|min-h-12|border-b /);
  assert.match(home, /<PageFrame wide shell fit fitMin="md:min-h-\[40rem\]">/);
  const room = read('app/explore/ServerRoom.tsx');
  assert.equal(room.match(/<PageFrame\s+wide\s+fluid\s+shell\b/g)?.length, 2);
  assert.doesNotMatch(frame, /max-w-\[1360px\] px-5/);
});

test('groups opts into the section header', () => {
  assert.match(explore, /section="offline"/);
  for (const page of ['app/admin/AdminPage.tsx', 'app/people/PeoplePage.tsx']) assert.doesNotMatch(read(page), /<PageFrame\b[^>]*\ssection=/, page);
});

test('the section header is a segmented pill: a back to home segment, a divider and the static page label, actions at the right', () => {
  const variant = block(frame, '  if (section) {', '\n  }\n');
  assert.doesNotMatch(variant, /HomeLink|BUBBLE_HEADER|border-b |border-l-4|text-\[1\.75rem\]|shadow|ring-|z-\[/);
  assert.match(variant, /<ShellRow\s+headerRef=\{headerRef\}\s+className="mb-2"/);
  assert.match(variant, /<main ref=\{mainRef\} className=\{cn\(SHELL,/);
  assert.match(variant, /<SectionCrumb titleId=\{titleId\} title=\{title\} \/>/);
  assert.match(variant, /end=\{aside\}/);
  const crumb = block(frame, 'function SectionCrumb(', '\n}\n');
  assert.match(crumb, /<nav aria-label="breadcrumb" className=\{cn\(CRUMB, className\)\}>/);
  assert.match(crumb, /<Tooltip content="back to home">\s*<Link id="home" to="\/" aria-label="back to home" className=\{CRUMB_HOME\}>/);
  assert.match(crumb, /<RiArrowLeftLine aria-hidden size=\{RAIL_ICON\}/);
  assert.match(block(frame, 'const CRUMB_HOME =', 'const CRUMB_DIVIDER'), /gap-1\.5 rounded-l-control pl-2\.5 pr-3 text-lg font-semibold leading-tight text-textSecondary/);
  assert.match(crumb, /<h1 id=\{titleId\} aria-current="page" className="[^"]*text-lg font-semibold leading-tight"/);
  assert.match(crumb, /<span className="max-md:hidden">home<\/span>/);
  assert.match(crumb, /<span aria-hidden className=\{CRUMB_DIVIDER\} \/>\s*<h1 id=\{titleId\} aria-current="page"/);
  assert.doesNotMatch(crumb, /SECTION_DOT|rounded-control', |gap-2/);
  assert.doesNotMatch(crumb, /shadow|ring-|title=|SECTION_TITLE|SECTION_LINE|font-normal text-textTertiary">\s*\//);
  const crumbCss = block(frame, 'const CRUMB =', 'function SectionCrumb(');
  assert.match(crumbCss, /h-8 w-fit[^']*rounded-control border border-primaryStroke[^']*bubble:border-transparent bubble:bg-backgroundTertiary/);
  assert.match(crumbCss, /rounded-l-control[^"]*hover:bg-backgroundTertiary[^"]*active:scale-\[0\.97\][^"]*focus-visible:outline-primaryBlue[^"]*bubble:hover:bg-secondaryStroke/);
  assert.match(crumbCss, /max-md:w-8[^"]*max-md:after:-inset-x-1\.5 max-md:after:-inset-y-\[7px\]/);
  assert.match(crumbCss, /const CRUMB_DIVIDER = 'my-1\.5 w-px[^']*bg-primaryStroke[^']*group-has-\[#home:hover\]\/crumb:opacity-0/);
  assert.doesNotMatch(crumbCss, /shadow|ring-|cursor-pointer|scale-(?!\[0\.97\]|100)/);
  const mobile = block(frame, '  if (mobile) {', '\n  if (person) {');
  assert.match(mobile, /\{title && !section && !homeInActions && !homeByEnd && <MobileHomeLink \/>\}/);
  assert.match(mobile, /<SectionCrumb titleId=\{titleId\} title=\{title\} className="ml-1" \/>/);
  assert.match(mobile, /home=\{homeInActions && !section\}/);
  assert.match(mobile, /<\/div>\s*\{titleEnd && <div className="mb-3">\{titleEnd\}<\/div>\}\s*\{children\}/);
  assert.match(variant, /<SectionCrumb titleId=\{titleId\} title=\{title\} \/>\}\s*\{titleEnd\}\s*<\/>\s*}\s*end=\{aside\}/);
});

test('the phone header finds home sections at any depth', () => {
  const part = block(frame, 'function useCurrentPart(', '\n}\n');
  assert.match(part, /querySelectorAll<HTMLElement>\('section\[data-title\]'\)/);
  assert.doesNotMatch(part, /:scope >/);
  assert.match(part, /const foot = top \+ \(window\.innerHeight - top\) \* lift;/);
  assert.match(part, /observe\(page, \{ childList: true, subtree: true \}\)/);
  assert.match(home, /<div id="home-top"[^>]*>\s*<div[^>]*>\s*<Part/);
  assert.match(home, /data-title=\{title\}/);
  for (const path of ['app/home/bulletin-terminal.tsx', 'app/home/bulletin-classifieds.tsx']) {
    assert.match(read(path), /aria-labelledby="home-bulletin-title" data-title="bulletin"/);
  }
  const feed = read('app/home/boards-feed.tsx');
  assert.match(feed, /aria-labelledby="home-news-title" data-title="site news"/);
  assert.match(feed, /aria-labelledby="new-title" data-title="new posts"/);
});

test('the site news heading is the link to every news post', () => {
  const feed = read('app/home/boards-feed.tsx');
  assert.match(feed, /<h2 className="flex min-h-9 items-center">\s*<Link id="home-news-title" to="\/news" className=\{cn\(SECTION_TITLE, OFFLINE_LINE, 'text-sm', NEWS_LINK\)\}>\s*site news\s*<\/Link>\s*<\/h2>/);
  assert.match(feed, /const NEWS_LINK =\s*'[^']*hover:border-textPrimary focus-visible:border-textPrimary/);
  assert.doesNotMatch(feed, /all news|home-news-all/);
});

test('a fitted desktop page leaves room for the update banner', () => {
  assert.match(frame, /md:h-\[calc\(100dvh-var\(--banner-h,0px\)\)\] md:max-h-\[calc\(100dvh-var\(--banner-h,0px\)\)\]/);
  assert.doesNotMatch(frame, /md:h-dvh|md:max-h-dvh/);
});
