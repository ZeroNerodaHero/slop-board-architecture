import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '../src');
const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f));
const src = (file: string) => readFileSync(join(root, file), 'utf8');

test('settings is drawn as the gear, never as the hexagon', () => {
  assert.ok(files.length > 100);
  for (const f of files) assert.doesNotMatch(src(f), /\bRiSettings(Line|Fill)\b/, f);
});

test('the about editor draws the gear on the phone and on the computer', () => {
  const button = src('shared-components/about/AboutSettings.tsx').match(/id="about-settings"[\s\S]*?<\/button>/)?.[0] ?? '';
  assert.match(button, />\s*<RiSettings3Line size=\{14\} aria-hidden \/>\s*<\/button>/);
});
