import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const stem = 't' + 'rip';
const forms = [stem + 'code', stem + '_code', stem + 'Code', stem];
const body = forms.map((word) => `\\b${word}\\b`).join('|');
const root = fileURLToPath(new URL('../..', import.meta.url));
const hit = new RegExp('(?<![A-Za-z0-9_])(?:' + forms.join('|') + ')(?![A-Za-z0-9_])', 'gi');

function allowed(line: string, index: number, prev: string): boolean {
  const before = line.slice(Math.max(0, index - 6), index).toLowerCase();
  if (before.endsWith('round ') || before.endsWith('round-')) return true;
  return index <= 2 && prev.trimEnd().toLowerCase().endsWith('round');
}

function badLines(text: string): number[] {
  const lines = text.split('\n');
  const found: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const prev = i > 0 ? (lines[i - 1] ?? '') : '';
    hit.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = hit.exec(line))) {
      if (!allowed(line, match.index, prev)) found.push(i + 1);
    }
  }
  return found;
}

test('tracked files omit the removed post-signature feature', () => {
  let raw = '';
  try {
    raw = execFileSync('git', ['grep', '-I', '-l', '-i', '-E', body], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 20_000_000
    });
  } catch (err) {
    const failed = err as { status?: number; stdout?: string };
    if (failed.status === 1) return;
    raw = typeof failed.stdout === 'string' ? failed.stdout : '';
    if (!raw) throw err;
  }
  const hits: string[] = [];
  for (const file of raw.split('\n')) {
    if (!file) continue;
    let text = '';
    try {
      text = readFileSync(`${root}/${file}`, 'utf8');
    } catch {
      hits.push(file);
      continue;
    }
    for (const line of badLines(text)) hits.push(`${file}:${line}`);
  }
  assert.deepEqual(hits, []);
});
