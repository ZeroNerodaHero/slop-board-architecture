import assert from 'node:assert/strict';
import { Session } from 'node:inspector/promises';
import { test } from 'node:test';

import { markdownToHtml } from '../src/infra/markdown.ts';

const LETTERS = 5_000;
const PAIRS = ['()', '[]', '{}', '„“', '„”', '‚‘', '‚’', '«»', '»«', '‹›', '›‹', '“”', '‘’', '「」', '『』', '【】', '《》', '〈〉', '（）', '［］', '｛｝', '……', '。。', '、、', '，，', '．．', '！！', '？？', '：：', '；；'];
const UNITS = PAIRS.flatMap(([open, close]) => [`${close})http://(`, `${open}${close})http://(`, `${close}1${open})http://(`, `${close}http://x`, `${open}http://x${close}`]).concat('http://x](', '](', '‹›');
const SIZED = ['http://x{lg|.}', 'http://x{lg|', 'http://({2xl|a}', '{http://x{{lg|a}}', '\\{lg|http://x\\'];
const DEPTHS = [0, 4, 30];
const OPENS = ['{lg|', 'http://x/“{lg|'];
const SIGNS = '“”’»«›‹‘」』】》〉）］｝)]}';

function text(unit: string, deep: number, open = '{lg|'): string {
  const ends = `http://(${SIGNS} }`.repeat(deep);
  const start = open.repeat(deep);
  return start + unit.repeat(Math.floor((LETTERS - start.length - ends.length) / unit.length)) + ends;
}

const TEXTS = UNITS.flatMap((unit, at) => (at % 6 ? [0] : DEPTHS).map((deep) => ({ unit, deep, md: text(unit, deep) }))).concat(
  SIZED.flatMap((unit) => DEPTHS.flatMap((deep) => OPENS.map((open) => ({ unit, deep, md: text(unit, deep, open) }))))
);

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
    for (const { unit, deep, md } of TEXTS) {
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
      assert.ok(calls + letters < LETTERS * 15, `${calls} calls and ${letters} letters for ${unit} ${deep} deep`);
    }
  } finally {
    String.prototype.search = search;
    await session.post('Profiler.stopPreciseCoverage');
    session.disconnect();
  }
});
