import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '../src/shared-components');
const src = (file: string) => readFileSync(join(root, file), 'utf8');

test('the shared modal body centers and stretches inputs and lists', () => {
  const sheet = src('MobileSheet.tsx');
  assert.match(sheet, /export const MODAL_BODY =/);
  assert.match(sheet, /items-center justify-center/);
  assert.match(sheet, /:is\(input,textarea,ul,ol,form,fieldset,label,table\)\]:self-stretch/);
});

test('confirm and link dialogs use the shared modal body', () => {
  assert.match(src('ConfirmDialog.tsx'), /data-modal-body="" className=\{cn\('mt-5', MODAL_BODY\)\}/);
  assert.match(src('shield/LinkDialog.tsx'), /data-modal-body="" className=\{cn\('mt-5', MODAL_BODY\)\}/);
});

test('the face id hero is shared, not copied', () => {
  assert.match(src('shield/FaceIdHero.tsx'), /size-\[72px\]/);
  for (const f of ['shield/ShieldUnlockSheet.tsx', 'user-modal/SecurityTab.tsx']) {
    assert.match(src(f), /<FaceIdHero( className="[^"]*")? \/>/, f);
    assert.doesNotMatch(src(f), /const CORNERS/, f);
  }
});

test('link a phone body content is not pinned left', () => {
  const all = src('shield/LinkGiver.tsx');
  const giver = all.slice(all.indexOf('<LinkDialog'));
  assert.doesNotMatch(giver, /self-start/);
  assert.doesNotMatch(giver, /flex-wrap items-center justify-between/);
});

test('add passkey sits at the footer start of the last unlocked device modal', () => {
  const dialog = src('ConfirmDialog.tsx');
  assert.match(dialog, /footerStart\?: ReactNode/);
  assert.match(dialog, /footerStart && 'flex-wrap justify-between'/);
  const sec = src('user-modal/SecurityTab.tsx');
  const warn = sec.slice(sec.indexOf('function LogoutWarning'), sec.indexOf('function LoggedIn'));
  assert.match(warn, /footerStart=\{\s*words\.add && \(\s*<Button id="sec-add-passkey" size="sm" variant="outline"/);
  assert.equal(warn.match(/sec-add-passkey/g)?.length, 1);
});

test('the unlock sheet centers a big hero and pins its actions to the bottom', () => {
  const sheet = src('shield/ShieldUnlockSheet.tsx');
  assert.match(sheet, /const SHEET = 'open:flex flex-col h-\[25rem\] max-h-\[calc\(100dvh-2rem\)\] max-md:h-\[29.5rem\]'/);
  assert.match(sheet, /SHEET_DIALOG,\s*SHEET,\s*SHIELD_REMEMBER && REMEMBER_SHEET,\s*SHEET_PINNED\n/);
  assert.match(sheet, /const REMEMBER_SHEET = 'h-\[27.25rem\] max-md:h-\[31.75rem\]'/);
  assert.match(sheet, /const BODY = 'mt-4 flex min-h-0 flex-1 flex-col'/);
  assert.match(
    sheet,
    /id="shield-sheet-hero" className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden py-8 max-md:\[container-type:size\]">\s*<FaceIdHero className="size-28 max-md:size-\[min\(8rem,100cqh\)\]" \/>/
  );
  assert.match(src('shield/FaceIdHero.tsx'), /size-\[27%\][\s\S]*size-\[56%\]/);
});

test('phone shield sheets pin their actions to the bottom with safe-area padding', () => {
  const mobile = src('MobileSheet.tsx');
  assert.match(mobile, /export const SHEET_PINNED = 'max-md:px-4 max-md:pb-\[max\(16px,env\(safe-area-inset-bottom\)\)\]'/);
  assert.match(mobile, /export const SHEET_ACTIONS = 'flex shrink-0 flex-col gap-2'/);
  assert.match(src('shield/ShieldSetupModal.tsx'), /SHEET_DIALOG,\s*SHEET_PINNED\n/);
  const sheet = src('shield/ShieldUnlockSheet.tsx');
  const hero = sheet.slice(sheet.indexOf('id="shield-sheet-hero"'), sheet.indexOf('id="shield-sheet-words-slot"'));
  assert.match(hero, /<div className=\{SHEET_ACTIONS\}>\s*\{passkey\}\s*\{scan\}[\s\S]*use secret phrase\s*<\/button>\s*\{remember\}\s*<\/div>/);
  const nudge = sheet.slice(sheet.indexOf('id="shield-nudge-zone"'), sheet.indexOf('id="shield-sheet-hero"'));
  assert.match(nudge, /id="shield-nudge-status" role="status" className="absolute inset-x-0 bottom-0/);
  assert.match(nudge, /<div className=\{SHEET_ACTIONS\}>\s*<Button id="shield-nudge-on"[\s\S]*\{remember\}\s*<\/div>/);
  const scan = sheet.slice(sheet.indexOf('id="shield-sheet-scan-zone"'), sheet.indexOf('id="shield-nudge-zone"'));
  assert.match(scan, /className=\{cn\(ZONE, 'justify-end max-md:justify-center'\)\}/);
  assert.match(scan, /<div className=\{SHEET_ACTIONS\}>[\s\S]*id="shield-sheet-back"[\s\S]*\{remember\}/);
  assert.match(sheet, /const remember = SHIELD_REMEMBER && <RememberCheck id="shield-remember" className="mt-1" \/>/);
  assert.match(sheet, /SHIELD_REMEMBER && !scanning && !nudge && !centered && <RememberCheck id="shield-remember" className="mt-3" \/>/);
  assert.equal(sheet.match(/<RememberCheck /g)?.length, 2);
});

test('the recovery words view swaps the passkey button for a back button in the footer row', () => {
  const sheet = src('shield/ShieldUnlockSheet.tsx');
  const words = sheet.slice(sheet.indexOf('id="shield-sheet-words-slot"'));
  assert.doesNotMatch(words, /\{passkey\}/);
  assert.match(words, /onBack=\{view === 'passkey' \? back : undefined\}/);
  const unlock = src('shield/WordsUnlock.tsx');
  assert.match(unlock, /'mt-auto flex items-center gap-1.5 max-md:mt-0', onBack \|\| start \? 'justify-between' : 'justify-end'/);
  assert.match(unlock, /const PHONE_TALL =\s*'max-md:flex-1 [^']*max-md:content-between'/);
  assert.doesNotMatch(unlock, /my-auto/);
  assert.match(unlock, /-words-back`\} size="sm"/);
});

test('scan stands at the start of the words row, and above the words link in the passkey view', () => {
  const sheet = src('shield/ShieldUnlockSheet.tsx');
  const unlock = src('shield/WordsUnlock.tsx');
  assert.match(sheet, /start=\{view === 'words' && scan\}/);
  assert.equal(sheet.match(/id="shield-sheet-scan"/g)?.length, 1);
  const scan = sheet.slice(sheet.indexOf('id="shield-sheet-scan"'), sheet.indexOf('const box = (\n    <dialog'));
  assert.match(scan, /aria-label="scan qr code"/);
  assert.match(scan, /<RiQrCodeLine aria-hidden size=\{row \? 16 : 18\} \/>\s*scan\s*<\/Button>/);
  assert.doesNotMatch(scan, /variant=/);
  assert.match(unlock, /\{start\}\s*\{onBack && \(/);
});

test('the camera gives way when the sheet is short', () => {
  assert.match(src('shield/LinkReceiver.tsx'), /id="shield-receive" data-phase=\{phase\} className="flex min-h-0 flex-col gap-3"/);
  assert.match(src('shield/LinkScanner.tsx'), /id="shield-scan" data-state=\{state\} className="flex min-h-0 flex-col gap-2"/);
});
