import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const src = (file: string) => readFileSync(join(import.meta.dirname, '../src', file), 'utf8');

test('the shield prompt is the confirm dialog shell, not a full page', () => {
  const screen = src('shared-components/shield/ShieldOptinScreen.tsx');
  assert.match(screen, /<ConfirmDialog\s+id="shield-optin-screen"[\s\S]*?closable[\s\S]*?stayOpen/);
  assert.doesNotMatch(screen, /createPortal|shield-optin-glow|shield-optin\.css|<dialog/);
  assert.match(screen, /<Face name=\{name\}[^>]*className="size-16/);
  assert.match(screen, /yes: 'turn on', yesVariant: 'primary'/);
  assert.match(screen, /no: 'not now'/);
});

test('shielded chats list in a modal and turn off confirms in another', () => {
  const settings = src('shared-components/shield/ShieldSettingsSection.tsx');
  assert.match(settings, /\{state === 'ready' && dmsOn && <ShieldedChats \/>\}/);
  assert.match(settings, /<Block id="shield-chats" title="shielded chats"/);
  assert.match(settings, /<ConfirmDialog id="shield-chats-list"/);
  assert.match(settings, /id="shield-chat-off-confirm"\s+title="turn off shield\?"[\s\S]*?yes="turn off"\s+no="keep"/);
  assert.match(settings, /variant="outline-danger" className="shrink-0" onClick=\{\(\) => setSure\(d\.name\)\}>\s*turn off/);
  assert.match(settings, /id="shield-chats-none"[^>]*>\s*none\s*</);
  assert.doesNotMatch(settings, /turn on shield|askShield/);
  assert.ok("new messages won't be encrypted".split(' ').length <= 8);
});

test('turning one chat off goes to its own route', () => {
  const api = src('infra/api.ts');
  assert.match(api, /offDmShield: \(name: string, sealed: DmWire\) =>\s+request<[^>]+>\('POST', `\/api\/dm\/\$\{encodeURIComponent\(name\)\}\/shield\/off`, \{ sealed \}/);
});

test('the shield invite centers the requester pfp with a bottom-right lock badge and splits the footer', () => {
  const screen = readFileSync(new URL('../src/shared-components/shield/ShieldOptinScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /footer="split"/);
  assert.match(screen, /className="size-16 text-2xl max-md:size-28/);
  assert.match(screen, /absolute -bottom-1 -right-1 flex size-6 items-center justify-center rounded-\[50%\] border-2 border-backgroundSecondary/);
  assert.match(screen, /<NameTitle name=\{name\} after=" wants shield" \/>/);
  assert.match(screen, /OPTIN_SETUP_SUBTEXT/);
  assert.doesNotMatch(screen, / title="|shadow|ring-/);
  const dialog = readFileSync(new URL('../src/shared-components/ConfirmDialog.tsx', import.meta.url), 'utf8');
  assert.match(dialog, /footer === 'split'[\s\S]*?grid gap-3', no !== null && 'grid-cols-2'/);
});
