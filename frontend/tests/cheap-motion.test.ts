import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const SRC = join(import.meta.dirname, '../src');
const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((path) => /\.(tsx?|css)$/.test(path))
  .map((path) => ({ path, text: readFileSync(join(SRC, path), 'utf8') }));
const css = readFileSync(join(SRC, 'app/globals.css'), 'utf8');
const config = readFileSync(join(SRC, '../tailwind.config.ts'), 'utf8');

function entries(block: string): [string, string][] {
  const body = config.match(new RegExp(`\\n      ${block}: \\{\\n([\\s\\S]*?)\\n      \\}`))?.[1] ?? '';
  return [...body.matchAll(/^ {8}'?([\w-]+)'?: ([\s\S]*?)(?=,?\n {8}'?[\w-]+'?: |$(?![\s\S]))/gm)].map((m) => [m[1] ?? '', m[2] ?? '']);
}
const keyframes = entries('keyframes');
const animation = entries('animation');

const CHEAP = new Set(['none', 'colors', 'opacity', 'transform', 'color', 'background-color', 'border-color', 'text-decoration-color', 'stroke', 'fill', 'visibility']);

const MOVES_LAYOUT: Record<string, string> = {
  'shared-components/UserPanel.tsx width': 'the sidebar opens over the page in 100 ms, its inside has a fixed width so only the edge is laid out',
  'shared-components/Friends.tsx height': 'a folded list pulls up the lists under it, contained in the sidebar',
  'shared-components/Friends.tsx gap': 'goes with the folded list',
  'shared-components/Friends.tsx margin-bottom': 'goes with the folded list',
  'shared-components/Friends.tsx padding': 'goes with the folded list',
  'shared-components/FriendChat.tsx height': 'the phone chat grows to full once per pull, the text box has to stay at the bottom',
  'shared-components/MediaStrip.tsx width': 'the picture you go to grows in the row under the viewer, each one stands alone',
  'shared-components/MediaStrip.tsx height': 'goes with the width',
  'shared-components/MobileSheet.tsx height': 'the phone sheet grows to full once per pull, its foot has to stay at the bottom',
  'shared-components/UploadProgress.tsx stroke-dasharray': 'the ring around one small picture while it uploads',
  'shared-components/UpdateDialog.tsx stroke-dashoffset': 'a 48 px ring in the update window',
  'shared-components/user-modal/PasswordRow.tsx width': 'three dots of 6 px, once per step'
};

const ENDLESS: Record<string, string> = {
  spin: 'something is on its way',
  pulse: 'a placeholder until the thing is here, a recording, a call that connects',
  'update-sweep': 'the update downloads',
  'update-breathe': 'the update installs',
  'update-sheen': 'the update installs'
};

const BLURS: Record<string, string> = {
  'app/explore/ExplorePage.tsx backdrop-blur-sm': 'small pills over the picture of the group on top, drawn with it and never apart from it',
  'shared-components/VideoControls.tsx backdrop-blur-sm': 'small pills over a picture or the still of a video, the controls of a playing one stand under it',
  'app/home/NewsWindow.tsx backdrop-blur-sm': 'behind a window that stands still, the page under it rests',
  'shared-components/AuthDialog.tsx backdrop-blur-sm': 'behind a window that stands still, the page under it rests',
  'shared-components/ProfilePopup.tsx backdrop-blur-sm': 'behind a window that stands still, the page under it rests',
  'shared-components/UserModal.tsx backdrop-blur-sm': 'behind a window that stands still, the page under it rests',
  'shared-components/UpdateDialog.tsx backdrop-blur-sm': 'behind a window that stands still, the page under it rests',
  'shared-components/BlurredPicture.tsx blur-xl': 'a covered picture, its own blur is drawn once and then moved along',
  'shared-components/BlurredPicture.tsx blur-[40px]': 'a covered picture, its own blur is drawn once and then moved along'
};

const HEAVY_FRAMES: Record<string, string> = {
  'feed-in backgroundColor': 'one row of 24 px flashes once when a post arrives'
};

function sorted(found: Iterable<string>): string[] {
  return [...new Set(found)].sort();
}

function moved(text: string): string[] {
  const classes = [...text.matchAll(/\btransition-(\[[^\]]+\]|[a-z]+)/g)].map((m) => m[1] ?? '');
  const named = classes.flatMap((name) => (name.startsWith('[') ? name.slice(1, -1).split(',') : [name]));
  const lists = [...text.matchAll(/\btransition(?:: ?|:|\s*=\s*)([^;\]\n]+)/g)].flatMap((m) => [...(m[1] ?? '').matchAll(/(?:^|[,`'"_ ])(all|[a-z]+(?:-[a-z]+)*)[ _](?=\$\{|[\d.]+m?s)/g)].map((one) => one[1] ?? ''));
  return [...named, ...lists];
}

function blurs(text: string): string[] {
  return [...text.matchAll(/\bbackdrop-blur(?:-(?:\[[^\]]+\]|\w+))?|\bbackdrop-?[fF]ilter\b|(?<![\w.-])blur-(?:\[[^\]]+\]|\w+)|(?<![\w.])blur\((?=[\d.$v])/g)].map(([name]) => name);
}

test('no transition of everything at once', () => {
  for (const { path, text } of files) {
    assert.doesNotMatch(text, /\btransition-all\b|transition(-property)?:\s*all\b/, path);
    assert.ok(!moved(text).includes('all'), path);
  }
});

test('a transition moves only what is cheap, or stands in the list with its reason', () => {
  const found = files.flatMap(({ path, text }) => moved(text).filter((name) => !CHEAP.has(name)).map((name) => `${path} ${name}`));
  assert.deepEqual(sorted(found), Object.keys(MOVES_LAYOUT).sort());
});

test('an animation without an end tells something, and the faces rest out of sight', () => {
  assert.ok(animation.length > 5);
  for (const [name, value] of animation) if (/infinite/.test(value)) assert.ok(name in ENDLESS, `${name} never ends`);
  for (const { path, text } of files) {
    if (path === 'app/globals.css') continue;
    for (const [, name = ''] of text.matchAll(/animate-\[([\w-]+?)_[^\]]*infinite[^\]]*\]/g)) assert.ok(name in ENDLESS, `${path}: ${name} never ends`);
    assert.doesNotMatch(text, /iterations:\s*(Infinity|Number\.)/, path);
  }
  for (const [, name = ''] of css.matchAll(/animation:\s*([\w-]+)[^;]*infinite/g)) assert.match(name, /^mood-/, `${name} never ends`);
  assert.match(css, /\.mood \* \{\s*animation-play-state: var\(--mood-play\) !important;/);
  assert.match(css, /\.mood\[data-off\] \{\s*--mood-play: paused;/);
  assert.deepEqual(keyframes.map(([name]) => name).sort(), animation.map(([name]) => name).sort());
});

test('keyframes change only transform and opacity, and none is left over', () => {
  const all = files.map(({ text }) => text).join('\n');
  const heavy: string[] = [];
  for (const [, name = '', body = ''] of css.matchAll(/@keyframes ([\w-]+) \{([\s\S]*?)\n\}/g)) {
    for (const [, prop = ''] of body.matchAll(/^\s+([a-z-]+):/gm)) if (prop !== 'transform' && prop !== 'opacity') heavy.push(`${name} ${prop}`);
    assert.match(all, new RegExp(`animation:[^;]*\\b${name}\\b|animate-\\[${name}_`), `${name} is not used`);
  }
  for (const [name, frames] of keyframes) {
    for (const [, prop = ''] of frames.matchAll(/[{,] (\w+): /g)) if (prop !== 'transform' && prop !== 'opacity') heavy.push(`${name} ${prop}`);
    assert.match(all, new RegExp(`animate-${name}\\b`), `${name} is not used`);
  }
  assert.deepEqual(sorted(heavy), Object.keys(HEAVY_FRAMES));
});

test('no blur on what slides or scrolls, and each one left stands in the list with its reason', () => {
  const found = files.flatMap(({ path, text }) => blurs(text).map((name) => `${path} ${name}`));
  assert.deepEqual(sorted(found), Object.keys(BLURS).sort());
  assert.doesNotMatch(config, /blur|backdropFilter/i);
});

test('the search for blurs finds every way to write one', () => {
  for (const [text, name] of [
    ["'absolute backdrop-blur w-4'", 'backdrop-blur'],
    ["'backdrop-blur-[3px]'", 'backdrop-blur-[3px]'],
    ["'md:backdrop:backdrop-blur-sm'", 'backdrop-blur-sm'],
    ["'absolute md:blur-xl'", 'blur-xl'],
    ["'[backdrop-filter:saturate(2)]'", 'backdrop-filter'],
    ['  backdrop-filter: blur(8px);', 'backdrop-filter'],
    ['  filter: blur(8px);', 'blur('],
    ["style={{ backdropFilter: 'blur(8px)' }}", 'backdropFilter']
  ] as const) assert.ok(blurs(text).includes(name), text);
  assert.deepEqual(blurs("at.blur(); on('blur', stop); input?.blur(); blur(e: FocusEvent) {}"), []);
});

test('will-change is set only on the block in the hand, the 6 px bar under the phone tabs and the pictures of a swipe', () => {
  assert.deepEqual(sorted(files.filter(({ text }) => /will-change|willChange/.test(text)).map(({ path }) => path)), ['app/home/PhoneHome.tsx', 'infra/media-glide.ts', 'shared-components/about/AboutEditor.tsx']);
});

test('an animation nobody sees rests', () => {
  assert.match(readFileSync(join(SRC, 'main.tsx'), 'utf8'), /\ndropLoopEnds\(\);\nrestUnseen\(\);\n/);
  for (const one of ['.mood', '.animate-pulse', '.motion-safe\\:animate-pulse', '.motion-safe\\:animate-spin']) assert.ok(css.includes(`html:has(dialog:modal, [data-drawer-open], [data-sheet-open]) ${one}:not(`), `${one} rests under a window`);
});

test('nothing listens for the end of a loop, which would wake the page once per loop of every endless animation', () => {
  assert.deepEqual(files.filter(({ text }) => /onAnimationIteration|animationiteration/.test(text)).map(({ path }) => path), ['infra/loop-ends.ts']);
});
