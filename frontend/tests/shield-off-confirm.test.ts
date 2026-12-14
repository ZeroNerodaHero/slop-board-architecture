import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const src = (file: string) => readFileSync(join(import.meta.dirname, '../src/shared-components', file), 'utf8');

test('turn off shield has no title icon and a broken shield hero in the danger bracket frame', () => {
  const confirm = src('shield/TurnOffChat.tsx');
  assert.doesNotMatch(confirm, /icon=|RiLock/);
  assert.match(confirm, /footer="split"/);
  assert.match(confirm, /hero=\{\s*<div id="shield-chat-off-hero" className="flex items-center justify-center max-md:min-h-0 max-md:flex-1">\s*<BracketFrame className="size-28 text-decrease max-md:size-32">\s*<BrokenShield /);
  assert.match(confirm, /max-md:pb-\[max\(16px,env\(safe-area-inset-bottom\)\)\]/);
  assert.match(confirm, /message=\{error \?\? TURN_OFF_LINE\}/);
});

test('the broken shield is a stroked two-half icon split around the bottom point', () => {
  const icon = src('icons/BrokenShield.tsx');
  assert.match(icon, /export function BrokenShield/);
  assert.match(icon, /fill="none"/);
  assert.match(icon, /stroke="currentColor"/);
  assert.match(icon, /strokeWidth=\{2\}/);
  assert.match(icon, /translate\(-3 0\) rotate\(-6 24 52\)/);
  assert.match(icon, /translate\(3 0\) rotate\(6 24 52\)/);
  assert.doesNotMatch(icon, /animate|transition|shadow/);
});

test('the bracket frame is shared by the fingerprint and the broken shield', () => {
  const hero = src('shield/FaceIdHero.tsx');
  assert.match(hero, /export function BracketFrame/);
  assert.match(hero, /<BracketFrame className=\{cn\('text-primaryBlue', className\)\}>/);
  assert.doesNotMatch(src('shield/TurnOffChat.tsx'), /const CORNERS/);
});

test('confirm dialog puts the hero above the message inside the modal body', () => {
  const dialog = src('ConfirmDialog.tsx');
  assert.match(dialog, /hero\?: ReactNode/);
  assert.match(dialog, /\{hero\}\s*\{message && \(/);
});
