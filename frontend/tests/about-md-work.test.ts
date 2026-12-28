import assert from 'node:assert/strict';
import { Session } from 'node:inspector/promises';
import { test } from 'node:test';

import { markdownToHtml } from '../src/infra/markdown.ts';

const LETTERS = 5_000;
const PAIRS = ['()', '[]', '{}', '„“', '„”', '‚‘', '‚’', '«»', '»«', '‹›', '›‹', '“”', '‘’', '「」', '『』', '【】', '《》', '〈〉', '（）', '［］', '｛｝', '……', '。。', '、、', '，，', '．．', '！！', '？？', '：：', '；；'];
const UNITS = PAIRS.flatMap(([open, close]) => [`${close})http://(`, `${open}${close})http://(`, `${close}1${open})http://(`, `${close}http://x`, `${open}http://x${close}`]).concat('http://x](');

test('the work for one text stays under a limit', async () => {
  const session = new Session();
  session.connect();
  await session.post('Profiler.enable');
  await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: false });
  const search = String.prototype.search;
  let read = 0;
  String.prototype.search = function (words: RegExp) {
    const at = search.call(this, words);
    read += at < 0 ? this.length : at;
    return at;
  };
  try {
    for (const unit of UNITS) {
      const md = unit.repeat(Math.floor(LETTERS / unit.length));
      await session.post('Profiler.takePreciseCoverage');
      read = 0;
      markdownToHtml(md);
      const letters = read;
      const { result } = await session.post('Profiler.takePreciseCoverage');
      const calls = result
        .filter(({ url }) => url.endsWith('/src/infra/markdown.ts'))
        .flatMap(({ functions }) => functions)
        .reduce((sum, { ranges }) => sum + (ranges[0]?.count ?? 0), 0);
      assert.ok(calls > 0);
      assert.ok(calls + letters < LETTERS * 10, `${calls} calls and ${letters} letters for ${unit}`);
    }
  } finally {
    String.prototype.search = search;
    await session.post('Profiler.stopPreciseCoverage');
    session.disconnect();
  }
});
