import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import ts from 'typescript';

const src = join(import.meta.dirname, '../src');
const NO_TEXT_BOX: Record<string, number> = {
  'app/explore/ManageSections.tsx': 2,
  'app/explore/VoicePip.tsx': 1,
  'app/profile/PhoneBio.tsx': 1,
  'shared-components/AttachViews.tsx': 1,
  'shared-components/CallRing.tsx': 1,
  'shared-components/ChatAudioPlayer.tsx': 1,
  'shared-components/ChatPanel.tsx': 1,
  'shared-components/MenuButton.tsx': 1,
  'shared-components/Reactions.tsx': 1,
  'shared-components/Reorderable.tsx': 1,
  'shared-components/Select.tsx': 1,
  'shared-components/Tooltip.tsx': 1,
  'shared-components/UpdateDialog.tsx': 1,
  'shared-components/about/AboutEditor.tsx': 3,
  'shared-components/about/AboutPreview.tsx': 1,
  'shared-components/peek.ts': 2,
  'shared-components/user-modal/VoiceTab.tsx': 2
};

const readsKey = (node: ts.Node): boolean =>
  ts.isBinaryExpression(node) &&
  ts.isPropertyAccessExpression(node.left) &&
  node.left.name.text === 'key' &&
  ts.isStringLiteral(node.right) &&
  (node.right.text === 'Escape' || node.right.text === 'Enter');

function open(path: string): string[] {
  const file = ts.createSourceFile(path, readFileSync(join(src, path), 'utf8'), ts.ScriptTarget.ESNext, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const handlers = new Set<ts.Node>();
  const walk = (node: ts.Node) => {
    if (readsKey(node)) handlers.add(ts.findAncestor(node, ts.isFunctionLike) ?? file);
    ts.forEachChild(node, walk);
  };
  walk(file);
  return [...handlers]
    .filter((one) => {
      const words = one.getText(file);
      return !/shouldIgnore\(e(\.nativeEvent)?\)/.test(words) && !(words.includes('isComposing') && words.includes('229'));
    })
    .map((one) => `${path}:${file.getLineAndCharacterOfPosition(one.getStart(file)).line + 1}`);
}

test('escape and enter near a text box leave a half typed word alone', () => {
  const paths = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((path) => /\.tsx?$/.test(path));
  const missed = paths.flatMap((path) => {
    const found = open(path);
    return found.length > (NO_TEXT_BOX[path] ?? 0) ? found : [];
  });
  assert.deepEqual(missed, []);
});
