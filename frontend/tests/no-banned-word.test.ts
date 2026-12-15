import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const stem = 't' + 'rip';
const needles = [...new Set(['', 'code', '_code', 'Code'].map((tail) => (stem + tail).toLowerCase()))];
const round = 'r' + 'ound';

function wordChar(ch: string | undefined): boolean {
  return !!ch && ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch === '_');
}

function roundBefore(text: string, at: number): boolean {
  let i = at;
  while (i > 0) {
    const ch = text[i - 1];
    if (ch !== ' ' && ch !== '\t' && ch !== '\n' && ch !== '\r' && ch !== '-') break;
    i -= 1;
  }
  const start = i - round.length;
  if (start < 0) return false;
  if (text.slice(start, i).toLowerCase() !== round) return false;
  return start === 0 || !wordChar(text[start - 1]);
}

function bannedHits(text: string): number[] {
  const lower = text.toLowerCase();
  const found: number[] = [];
  for (const needle of needles) {
    const want = needle.toLowerCase();
    let from = 0;
    while (from <= lower.length - want.length) {
      const at = lower.indexOf(want, from);
      if (at < 0) break;
      const end = at + want.length;
      const left = at === 0 ? undefined : text[at - 1];
      const right = end >= text.length ? undefined : text[end];
      if (!wordChar(left) && !wordChar(right) && !roundBefore(text, at)) found.push(at);
      from = at + want.length;
    }
  }
  return found;
}

function lineOf(text: string, at: number): number {
  return text.slice(0, at).split('\n').length;
}

test('the removed post-signature name stays out of tracked files', () => {
  const listed = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' });
  const bad: string[] = [];
  for (const rel of listed.split('\0')) {
    if (!rel) continue;
    let text: string;
    try {
      text = readFileSync(path.join(root, rel), 'utf8');
    } catch {
      continue;
    }
    if (text.includes('\0')) continue;
    const hits = bannedHits(text);
    if (hits.length) bad.push(`${rel}:${lineOf(text, hits[0])}`);
  }
  assert.deepEqual(bad, []);
});

test('the guard matches the name and skips lookalikes', () => {
  const alone = `a ${stem} b`;
  const joined = stem + 'code';
  const snake = stem + '_code';
  const camel = stem + 'Code';
  const glued = 'round' + stem;
  const spaced = 'round ' + stem;
  const dashed = 'round-' + stem;
  const underscored = 'round_' + stem;
  const strip = 's' + stem;
  const triple = stem + 'le';
  assert.deepEqual(bannedHits(alone).length, 1);
  assert.deepEqual(bannedHits(joined).length, 1);
  assert.deepEqual(bannedHits(snake).length, 1);
  assert.deepEqual(bannedHits(camel).length, 1);
  assert.deepEqual(bannedHits(glued), []);
  assert.deepEqual(bannedHits(spaced), []);
  assert.deepEqual(bannedHits(dashed), []);
  assert.deepEqual(bannedHits(underscored), []);
  assert.deepEqual(bannedHits(strip), []);
  assert.deepEqual(bannedHits(triple), []);
  assert.deepEqual(bannedHits('Round\n' + stem), []);
});
