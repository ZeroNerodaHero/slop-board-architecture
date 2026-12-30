import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { type AboutBlock, blankBlock } from '../src/infra/about-blocks.ts';
import {
  asksToReplace,
  EMPTY_PRESETS,
  liveOf,
  PRESET_NOT_CLEARED,
  PRESET_NOT_SAVED,
  PRESET_SLOTS,
  type PresetDoc,
  presetSnap,
  presetWord,
  pushed,
  type Snap,
  slotsOf,
  stepped,
  thumbOf
} from '../src/infra/about-presets.ts';

const src = (file: string) => readFileSync(join(import.meta.dirname, '../src', file), 'utf8');

const at = (id: string, col: number, row: number, w: number, h: number): AboutBlock => blankBlock('text', { id, col, row, w, h });

const doc = (blocks: AboutBlock[], cols = 16): PresetDoc => ({ cols, blocks });

function editor(start: Snap) {
  let now = start;
  let past: Snap[] = [];
  let future: Snap[] = [];
  return {
    now: () => now,
    change(next: Snap) {
      past = pushed(past, now, 50);
      future = [];
      now = next;
    },
    undo() {
      const moved = stepped(past, future, now, 50);
      if (!moved) return;
      past = moved.from;
      future = moved.to;
      now = moved.next;
    },
    redo() {
      const moved = stepped(future, past, now, 50);
      if (!moved) return;
      future = moved.from;
      past = moved.to;
      now = moved.next;
    }
  };
}

test('presets are always three slots', () => {
  assert.equal(EMPTY_PRESETS.length, PRESET_SLOTS);
  assert.deepEqual(slotsOf(null), [null, null, null]);
  assert.deepEqual(slotsOf({ slots: [] }), [null, null, null]);
  assert.deepEqual(slotsOf({ slots: 'x' }), [null, null, null]);
  const four = slotsOf({ slots: [null, { cols: 8, blocks: [at('a', 1, 1, 2, 2)] }, 7, { cols: 16, blocks: [] }] });
  assert.equal(four.length, PRESET_SLOTS);
  assert.equal(four[0], null);
  assert.equal(four[1]?.cols, 8);
  assert.equal(four[2], null);
  assert.equal(slotsOf({ slots: [{ cols: 99, blocks: [] }] })[0]?.cols, 16);
  assert.deepEqual([0, 1, 2].map(presetWord), ['preset 1', 'preset 2', 'preset 3']);
});

test('a thumbnail draws each block on the layout grid', () => {
  const t = thumbOf(doc([at('a', 1, 1, 4, 2), at('b', 5, 3, 12, 20)]));
  assert.equal(t.cols, 16);
  assert.equal(t.rows, 22);
  assert.deepEqual(t.rects, [
    { col: 1, row: 1, w: 4, h: 2 },
    { col: 5, row: 3, w: 12, h: 20 }
  ]);
  assert.deepEqual(thumbOf(doc([], 8)), { cols: 8, rows: 4, rects: [] });
});

test('loading a preset copies it and undo brings the old blocks back', () => {
  const before: Snap = { blocks: [at('old', 1, 1, 3, 3)], cols: 16 };
  const slot = doc([at('p1', 1, 1, 2, 2), at('p2', 3, 1, 2, 2)], 8);
  const e = editor(before);
  const loaded = presetSnap(slot);
  e.change(loaded);
  assert.equal(e.now().cols, 8);
  assert.deepEqual(
    e.now().blocks.map((b) => b.id),
    ['p1', 'p2']
  );
  assert.notEqual(loaded.blocks[0], slot.blocks[0]);
  e.undo();
  assert.equal(e.now(), before);
  e.redo();
  assert.equal(e.now(), loaded);
});

test('remove all clears the draft and undo restores it', () => {
  const before: Snap = { blocks: [at('a', 1, 1, 2, 2), at('b', 3, 1, 2, 2)], cols: 16 };
  const e = editor(before);
  e.change({ blocks: [], cols: 16 });
  assert.equal(e.now().blocks.length, 0);
  e.undo();
  assert.equal(e.now(), before);
  e.undo();
  assert.equal(e.now(), before);
});

test('history keeps at most its limit and steps nothing when empty', () => {
  assert.deepEqual(pushed([1, 2, 3], 4, 3), [2, 3, 4]);
  assert.equal(stepped([], [], 1, 3), null);
  assert.deepEqual(stepped([1, 2], [9], 3, 2), { from: [1], to: [9, 3], next: 2 });
});

test('the editor wires reset, presets and the split publish', () => {
  const ed = src('shared-components/about/AboutEditor.tsx');
  const desk = src('infra/about-desk.ts');
  assert.match(desk, /pushed\(this\.past, this\.now\(\), HISTORY\)/);
  assert.match(desk, /stepped\(back \? this\.past : this\.future, back \? this\.future : this\.past, this\.now\(\), HISTORY\)/);
  assert.match(ed, /desk\.remember\(/);
  assert.match(ed, /desk\.step\(way\)/);
  assert.match(ed, /const removeAll = \(\) => \{[\s\S]*?record\(\);\s*apply\(\[\]\);/);
  assert.match(ed, /const loadPreset = [\s\S]*?presetSnap\(slot\);[\s\S]*?record\(\);\s*apply\(next\.blocks, next\.cols\);/);
  assert.match(ed, /const blocks = latest\.current\.map\(wireBlock\);\s*const \{ current \} = latestCols;\s*desk\s*\.asOwner\(\(\) => api\.saveAboutPreset\(name, i \+ 1, blocks, current, keptPcols\)\)/);
  assert.match(ed, /<SplitPublish\s+id="about-save-preset"/);
  assert.match(ed, /onDiscard=\{\(\) => setAsking\(desk\.turns\)\}/);
  const settings = src('shared-components/about/AboutSettings.tsx');
  assert.doesNotMatch(settings, />\s*reset\s*<\/h3>|about-remove-all|onRemoveAll|ConfirmDialog/);
  assert.match(settings, />\s*presets\s*<\/h3>/);
  assert.match(ed, /title="remove all blocks\?"/);
  assert.match(ed, /yes="remove all"/);
  assert.match(ed, /no="cancel"/);
  assert.match(settings, /<Tooltip content="clear preset">/);
  assert.match(settings, /aria-label="clear preset"/);
  assert.match(settings, /e\.stopPropagation\(\);\s*onClearPreset\(i\);/);
  assert.match(settings, /border-dashed/);
  const parts = src('shared-components/about/PresetParts.tsx');
  assert.match(parts, /RiArrowDownSLine/);
  assert.match(parts, /<PresetSlotMenu/);
  assert.doesNotMatch(parts, /height: string|border-l-background/);
  const menu = src('shared-components/about/PresetSlotMenu.tsx');
  assert.match(menu, /label=\{items\.length > 0 \? 'save to preset or discard draft' : 'save to preset'\}/);
  assert.match(menu, /id=\{`\$\{id\}-\$\{i \+ 1\}`\}/);
  assert.match(menu, /role="menuitem"/);
  assert.match(menu, /<Tooltip content=\{label\}>/);
  assert.match(menu, /aria-label=\{label\}/);
  assert.match(menu, /RiSaveLine size=\{16\}/);
  assert.match(menu, /if \(slot\) setReplacing\(i\);\s*else onSave\(i\);/);
  assert.match(menu, /<ReplacePresetConfirm[\s\S]*?slot=\{replacing\}[\s\S]*?onConfirm=\{\(\) => \{\s*setReplacing\(null\);\s*onSave\(replacing\);/);
  const preview = src('shared-components/about/AboutPreview.tsx');
  assert.match(preview, /id="about-preview-discard"[\s\S]*?variant="outline-danger"/);
  assert.match(preview, /<SplitPublish id="about-preview-save-preset"/);
  for (const f of ['AboutSettings.tsx', 'PresetParts.tsx', 'AboutPreview.tsx', 'PresetSlotMenu.tsx'])
    assert.doesNotMatch(src(`shared-components/about/${f}`), /\btitle=\{|\stitle="(?!remove all)|shadow|ring-|z-\d|zIndex|<select|^\s*\/\/|\{\/\*/m, f);
});

test('a failed preset save or clear opens the error modal, not the draft chip', () => {
  assert.equal(PRESET_NOT_SAVED, 'preset not saved');
  assert.equal(PRESET_NOT_CLEARED, 'preset not cleared');
  const ed = src('shared-components/about/AboutEditor.tsx');
  assert.doesNotMatch(ed, /setStatus\([^)]*preset/i);
  assert.doesNotMatch(ed, /'preset not (saved|cleared)'/);
  assert.match(ed, /saveAboutPreset\([\s\S]*?\.catch\(\(\) => setPresetError\(PRESET_NOT_SAVED\)\)/);
  assert.match(ed, /clearAboutPreset\([\s\S]*?\.catch\(\(\) => setPresetError\(PRESET_NOT_CLEARED\)\)/);
  assert.match(ed, /\{presetError && <NoticeDialog id="about-preset-error" title=\{presetError\} keeps=\{keepsPreset\} onClose=\{\(\) => setPresetError\(''\)\} \/>\}/);
  const notice = src('shared-components/NoticeDialog.tsx');
  assert.match(notice, /heroIcon=\{hero\}/);
  assert.match(notice, /closable\s+alone/);
  assert.doesNotMatch(notice, /\btitle="|zIndex|z-\d|shadow/);
});

test('a saved preset thumbnail renders its real text and picture blocks', () => {
  const text = blankBlock('text', { id: 't', col: 1, row: 1, w: 8, h: 2, md: 'hello **there**', fill: 'card', accent: '#ff0066', font: 'serif' });
  const pic = blankBlock('image', { id: 'p', col: 9, row: 1, w: 8, h: 4, file: 42, title: 'cat' });
  const live = liveOf(doc([text, pic]), 0);
  assert.ok(live);
  assert.equal(live.cols, 16);
  assert.equal(live.rows, 4);
  assert.deepEqual(
    live.blocks.map((b) => [b.kind, b.md, b.file, b.accent, b.font]),
    [
      ['text', 'hello **there**', 0, '#ff0066', 'serif'],
      ['image', '', 42, '', 'geist']
    ]
  );
  assert.notEqual(live.blocks[0], text);
  const parts = src('shared-components/about/PresetParts.tsx');
  assert.match(parts, /import \{ BlockView, type PageMeta \} from '\.\/BlockView';/);
  assert.match(parts, /<BlockView b=\{b\} name=\{name\} meta=\{meta\} still \/>/);
  assert.match(parts, /<GridFrame rows=\{live\.rows\} cols=\{live\.cols\} width=\{PHONE_AT\}>/);
  assert.match(parts, /transform: `scale\(\$\{width \/ PHONE_AT\}\)`/);
  const view = src('shared-components/about/BlockView.tsx');
  assert.match(view, /loading=\{still \? 'lazy' : undefined\}/);
  assert.match(view, /<Picture b=\{b\} name=\{name\} edit=\{edit\} still=\{still\} \/>/);
  const settings = src('shared-components/about/AboutSettings.tsx');
  assert.match(settings, /<PresetLive doc=\{slot\} name=\{name\} meta=\{meta\} className="h-11 w-full" \/>/);
});

test('a legacy or broken preset falls back to the block outline', () => {
  assert.equal(liveOf(doc([]), 0), null);
  assert.equal(liveOf(doc([blankBlock('text', { id: 'e' })]), 0), null);
  assert.equal(liveOf(doc([blankBlock('socials', { id: 's' })]), 0), null);
  assert.ok(liveOf(doc([blankBlock('socials', { id: 's' })]), 2));
  const legacy = { cols: 16, blocks: [{ id: 'x', kind: 'text', col: 1, row: 1, w: 4, h: 2 }] } as unknown as PresetDoc;
  assert.equal(liveOf(legacy, 0), null);
  assert.deepEqual(thumbOf(legacy).rects, [{ col: 1, row: 1, w: 4, h: 2 }]);
  assert.equal(liveOf(doc([blankBlock('text', { id: 'k', md: 'hi', kind: 'nope' as never })]), 0), null);
  assert.equal(liveOf(doc([null as never]), 0), null);
  const parts = src('shared-components/about/PresetParts.tsx');
  assert.match(parts, /if \(!live\) return <PresetThumb doc=\{doc\} className=\{className\} \/>;/);
  assert.match(parts, /static getDerivedStateFromError\(\)/);
  assert.match(parts, /this\.state\.failed \? <PresetThumb doc=\{this\.props\.doc\} className=\{this\.props\.className\} \/>/);
});

test('a preset thumbnail is inert and plays nothing', () => {
  const parts = src('shared-components/about/PresetParts.tsx');
  assert.match(
    parts,
    /<div ref=\{setFrame\} inert aria-hidden data-preset-live="" className=\{cn\('pointer-events-none relative select-none overflow-hidden', className\)\}>/
  );
  assert.match(parts, /export const PresetLive = memo\(/);
  assert.match(parts, /useMemo\(\(\) => liveOf\(doc, socials\), \[doc, socials\]\)/);
  assert.doesNotMatch(parts.slice(parts.indexOf('class ThumbCatch')), /<Tooltip|tabIndex|onClick|autoPlay/);
  const view = src('shared-components/about/BlockView.tsx');
  assert.match(view, /if \(still\)\s*return \(\s*<div className=\{cn\('flex w-full items-center justify-center[^']*', className\)\}>\s*<PlayGlyph size=\{40\} className="\[&&&\]:text-white" \/>/);
  assert.match(view, /<Picture b=\{b\} name=\{name\} edit=\{edit\} still=\{still\} \/>/);
});

test('the replace preset confirm shows the slot preview with cancel and replace', () => {
  const confirm = src('shared-components/about/ReplacePresetConfirm.tsx');
  assert.match(confirm, /export function ReplacePresetConfirm\(/);
  assert.match(confirm, /title=\{`replace \$\{presetWord\(slot\)\}\?`\}/);
  assert.equal(`replace ${presetWord(2)}?`, 'replace preset 3?');
  assert.match(confirm, /<ConfirmDialog\b/);
  assert.match(confirm, /footer="split"/);
  assert.match(confirm, /stayOpen/);
  assert.match(confirm, /closable/);
  assert.match(confirm, /yes="replace"/);
  assert.match(confirm, /yesVariant="primary"/);
  assert.match(confirm, /no="cancel"/);
  assert.doesNotMatch(confirm, /danger|message=|<p\b|<Tooltip|\btitle="/);
  assert.match(confirm, /<PresetLive doc=\{doc\} name=\{name\} meta=\{meta\}/);
  assert.match(confirm, /className="flex w-full items-center justify-center max-md:flex-1 max-md:py-6"/);
  assert.match(confirm, /max-md:open:flex max-md:flex-col/);
  const yes = confirm.slice(confirm.indexOf('onYes={'), confirm.indexOf('onNo={'));
  assert.match(yes, /onConfirm\(\);/);
  assert.doesNotMatch(yes, /onCancel/);
  const no = confirm.slice(confirm.indexOf('onNo={'), confirm.indexOf('>', confirm.indexOf('onNo={') + 30));
  assert.match(no, /if \(!said\.current\) onCancel\(\);/);
  assert.doesNotMatch(no, /onConfirm/);
  const dialog = src('shared-components/ConfirmDialog.tsx');
  const close = dialog.match(/<button id=\{`\$\{id\}-close`\}[^>]*>/)?.[0] ?? '';
  assert.match(close, /aria-label="close"/);
  assert.doesNotMatch(close, /\btitle=/);
  assert.match(dialog, /stayOpen && footer === 'split'[\s\S]*?id=\{`\$\{id\}-yes`\}[\s\S]*?onClick=\{onYes\}/);
});

test('card save writes empty slots at once and asks before replacing', () => {
  const filled = doc([at('a', 1, 1, 2, 2)]);
  assert.equal(asksToReplace(EMPTY_PRESETS, 0), false);
  assert.equal(asksToReplace([null, filled, null], 1), true);
  assert.equal(asksToReplace([null, filled, null], 2), false);
  const settings = src('shared-components/about/AboutSettings.tsx');
  assert.match(settings, /id=\{`about-preset-\$\{i \+ 1\}-save`\}/);
  assert.match(settings, /id=\{`about-preset-\$\{i \+ 1\}-load`\}/);
  assert.match(settings, /<Tooltip content="save to preset">\s*<button\s+id=\{`about-preset-\$\{i \+ 1\}-save`\}\s+type="button"\s+aria-label=/);
  assert.match(settings, /<Tooltip content="load preset">\s*<button\s+id=\{`about-preset-\$\{i \+ 1\}-load`\}\s+type="button"\s+aria-label=/);
  assert.match(settings, /e\.stopPropagation\(\);\s*if \(asksToReplace\(presets, i\)\) setReplacing\(i\);\s*else onSavePreset\(i\);/);
  assert.match(settings, /id=\{`about-preset-\$\{i \+ 1\}-load`\}[\s\S]{0,200}disabled=\{!slot\}[\s\S]*?e\.stopPropagation\(\);\s*onLoadPreset\(i\);/);
  assert.match(settings, /<ReplacePresetConfirm\s+slot=\{replacing\}[\s\S]*?onConfirm=\{\(\) => \{\s*setReplacing\(null\);\s*onSavePreset\(replacing\);/);
  assert.match(settings, /onCancel=\{\(\) => setReplacing\(null\)\}/);
  assert.match(settings, /<span aria-hidden className="size-6" \/>/);
  const grid = settings.slice(settings.indexOf('id="about-presets"'), settings.indexOf('<ReplacePresetConfirm'));
  const opened = [...grid.matchAll(/<\/?button\b/g)].map((m) => m[0]);
  let depth = 0;
  for (const tag of opened) {
    depth += tag === '<button' ? 1 : -1;
    assert.ok(depth <= 1, 'no button inside a button');
  }
  const ed = src('shared-components/about/AboutEditor.tsx');
  assert.match(ed, /onSavePreset=\{savePreset\}\s*onClearPreset=\{clearPreset\}/);
  assert.match(ed, /<SplitPublish\s+id="about-save-preset"\s+slots=\{presets\}\s+onSave=\{savePreset\}/);
});
