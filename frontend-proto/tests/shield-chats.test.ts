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
  assert.match(settings, /import \{ TurnOffChat \} from '@\/shared-components\/shield\/TurnOffChat'/);
  const confirm = src('shared-components/shield/TurnOffChat.tsx');
  assert.match(confirm, /id="shield-chat-off-confirm"\s+title="turn off shield\?"[\s\S]*?yes="turn off"\s+no="keep"/);
  assert.match(settings, /variant="outline-danger" className="shrink-0" onClick=\{\(\) => setSure\(d\.name\)\}>\s*turn off/);
  assert.match(settings, /id="shield-chats-none"[^>]*>\s*none\s*</);
  assert.doesNotMatch(settings, /turn on shield|askShield/);
  assert.ok("new messages won't be encrypted".split(' ').length <= 8);
});

test('the dm shield lives in a popover under the header shield, with no row below the header', () => {
  const toggle = src('shared-components/shield/ShieldToggle.tsx');
  const chat = src('shared-components/FriendChat.tsx');
  assert.doesNotMatch(chat, /ShieldBar/);
  assert.doesNotMatch(toggle, /friend-chat-shield-bar|ShieldBar|PrivateBar/);
  assert.match(toggle, /<Tooltip content=\{open \? '' : status\} hideOnPress>/);
  assert.match(toggle, /aria-label=\{status\}/);
  assert.doesNotMatch(toggle, /friend-chat-shield-state|RiLock/);
  assert.match(toggle, /aria-haspopup="dialog"\s+aria-expanded=\{open\}/);
  assert.match(toggle, /<ColorPop id="friend-chat-shield-pop" label="shield" anchorId="friend-chat-shield"[^>]*align="end"/);
  assert.match(toggle, /verified \? label \+ ' · verified' : label/);
  assert.match(toggle, /verified \? <RiShieldCheckFill aria-hidden size=\{size\} \/> : <RiShieldFill aria-hidden size=\{size\} \/>/);
  assert.match(toggle, /mode === 'request' \? 'not shielded'/);
  assert.match(toggle, /id="friend-chat-safety-code"[\s\S]*?safety code/);
  assert.match(toggle, /id="friend-chat-shield-off" size="sm" variant="outline-danger"[\s\S]*?turn off/);
  assert.match(toggle, /<TurnOffChat name=\{name\} off=\{off\}/);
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
