import assert from 'node:assert/strict';
import { test } from 'node:test';

import { thumbSrc } from '../src/infra/thumb.ts';

test('a posted picture asks for its thumbnail', () => {
  assert.equal(thumbSrc('/api/chat-images/f4f2f46d-8eed-4920-9675-eacb774a5a65', 160), '/api/chat-images/f4f2f46d-8eed-4920-9675-eacb774a5a65?thumb=160');
  assert.equal(thumbSrc('/api/chat-images/abc', 320), '/api/chat-images/abc?thumb=320');
});

test('anything else is left as it is', () => {
  assert.equal(thumbSrc('/api/chat-images/abc?show=1', 160), '/api/chat-images/abc?show=1');
  assert.equal(thumbSrc('blob:https://nodentity.xyz/abc', 160), 'blob:https://nodentity.xyz/abc');
  assert.equal(thumbSrc('/api/groups/x/banner?v=1', 160), '/api/groups/x/banner?v=1');
  assert.equal(thumbSrc('https://example.com/api/chat-images/abc', 160), 'https://example.com/api/chat-images/abc');
});
