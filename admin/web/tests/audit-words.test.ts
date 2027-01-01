import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { AuditEntry } from '../src/api.ts';
import { actionWords } from '../src/audit-words.ts';

const words = (method: string, path: string) => actionWords({ action: `boards.${method}`, path, body: { bytes: 2048, type: 'png' } } as unknown as AuditEntry);

test('an added news picture has words of its own', () => {
  assert.equal(words('post', 'news-images'), 'added news image');
  assert.equal(words('post', 'news'), 'added news');
  assert.equal(words('patch', 'news/0b9e-11'), 'edited news');
});
