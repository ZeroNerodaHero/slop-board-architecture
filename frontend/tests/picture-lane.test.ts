import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import './alias.ts';

const { oneAtATime } = await import('../src/infra/picture.ts');

setFlagsFromString('--expose-gc');
const collect = runInNewContext('gc') as () => void;

const made: WeakRef<object>[] = [];
const ends: Record<string, () => Promise<void>> = {
  'the last picture made smaller is let go': async () => {
    made.push(new WeakRef(await oneAtATime(async () => new Blob([new Uint8Array(1000)]))));
  },
  'the last picture that could not be made smaller is let go': async () => {
    const work = async () => {
      const failed = new Error('too big');
      made.push(new WeakRef(failed));
      throw failed;
    };
    await assert.rejects(oneAtATime(work));
  }
};

for (const [name, end] of Object.entries(ends))
  test(name, async () => {
    made.length = 0;
    await end();
    for (let i = 0; i < 20 && made.some((one) => one.deref()); i += 1) {
      await new Promise((next) => setImmediate(next));
      collect();
    }
    assert.equal(made.length, 1);
    assert.equal(made[0]!.deref(), undefined);
  });

test('pictures are made smaller one after the other, also after one that fails', async () => {
  const log: string[] = [];
  const work = (name: string, fails = false) => async () => {
    log.push(`${name} starts`);
    await new Promise((next) => setImmediate(next));
    log.push(`${name} ends`);
    if (fails) throw new Error(name);
    return name;
  };
  const all = await Promise.allSettled([oneAtATime(work('a')), oneAtATime(work('b', true)), oneAtATime(work('c'))]);
  assert.deepEqual(all.map((one) => one.status), ['fulfilled', 'rejected', 'fulfilled']);
  assert.deepEqual(log, ['a starts', 'a ends', 'b starts', 'b ends', 'c starts', 'c ends']);
});
