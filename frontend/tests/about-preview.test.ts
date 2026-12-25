import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { STACK_IDS } from '../src/infra/window-stack.ts';

const src = (file: string) => readFileSync(join(import.meta.dirname, '../src', file), 'utf8');

test('preview opens a stacked modal instead of swapping the editor', () => {
  const editor = src('shared-components/about/AboutEditor.tsx');
  assert.doesNotMatch(editor, /about-preview-page/);
  assert.match(editor, /onClick=\{\(\) => setPreview\(true\)\}/);
  assert.match(editor, /onPublish=\{\(e\) => \{\s*if \(finger\.take\(e, 1\) === 'go'\) void done\(word\);/);
  const modal = src('shared-components/about/AboutPreview.tsx');
  assert.ok(STACK_IDS.includes('about-preview'));
  assert.match(modal, /useStackedWindow\(root, 'about-preview'\)/);
  assert.doesNotMatch(modal, /\btitle=|shadow|ring-|z-\d|zIndex|<select|^\s*\/\/|\{\/\*/m);
});

test('the quiet second after a retry holds back publish only', () => {
  const editor = src('shared-components/about/AboutEditor.tsx');
  assert.match(editor, /busy=\{publishing \|\| unsaved\}\s*held=\{finger\.held\}/);
  const modal = src('shared-components/about/AboutPreview.tsx');
  assert.match(modal, /const blocked = nothing \|\| busy \|\| held;/);
  assert.match(modal, /disabled=\{busy \|\| !changed\}/);
});

test('preview shows the draft through the real about and profile parts', () => {
  const modal = src('shared-components/about/AboutPreview.tsx');
  assert.match(modal, /<AboutDoc\.Provider/);
  assert.match(modal, /<ProfileCard /);
  for (const [v, l] of [
    ['profile', 'profile'],
    ['phone', 'mobile']
  ])
    assert.match(modal, new RegExp(`value: '${v}', label: '${l}'`));
  assert.match(modal, /https:\/\/nodentity\.xyz/);
  assert.match(modal, /'\/about-me\/'|\/about-me\//);
  assert.match(modal, /content="nothing to publish"/);
  assert.doesNotMatch(modal, /<div inert|\binert\b/);
  assert.doesNotMatch(modal, /stream/);
  assert.match(modal, /useState<PreviewView>\('profile'\)/);
  assert.match(modal, /onClickCapture=\{stopDead\}/);
  const about = src('shared-components/About.tsx');
  assert.match(about, /const doc = useAboutDoc\(\);/);
});
