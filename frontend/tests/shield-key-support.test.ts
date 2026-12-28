import assert from 'node:assert/strict';
import { test } from 'node:test';

type Keys = typeof import('../src/infra/shield/keys.ts');

const real = crypto.subtle.generateKey.bind(crypto.subtle);
let loads = 0;

const engine = async (t: { after: (fn: () => void) => void }, answers: (name: string, ask: number) => boolean) => {
  const asked: Record<string, number> = { X25519: 0, Ed25519: 0 };
  const generateKey = (async (algorithm: { name: string }, extractable: boolean, usages: KeyUsage[]) => {
    const { name } = algorithm;
    asked[name] = (asked[name] ?? 0) + 1;
    if (!answers(name, asked[name])) throw new DOMException('no', 'OperationError');
    return real(algorithm as AlgorithmIdentifier, extractable, usages);
  }) as typeof crypto.subtle.generateKey;
  Object.defineProperty(crypto.subtle, 'generateKey', { value: generateKey, configurable: true });
  t.after(() => Reflect.deleteProperty(crypto.subtle, 'generateKey'));
  const { webCryptoSupport } = (await import(`../src/infra/shield/keys.ts?load=${++loads}`)) as Keys;
  return { asked, webCryptoSupport };
};

test('an engine that makes both keys at once is asked once for each', async (t) => {
  const { asked, webCryptoSupport } = await engine(t, () => true);
  assert.deepEqual(await webCryptoSupport(), { x25519: true, ed25519: true });
  assert.deepEqual(asked, { X25519: 1, Ed25519: 1 });
});

for (const failing of [['X25519'], ['Ed25519'], ['X25519', 'Ed25519']])
  test(`${failing.join(' and ')} failing the first time and working the second is full support`, async (t) => {
    const { asked, webCryptoSupport } = await engine(t, (name, ask) => ask > 1 || !failing.includes(name));
    assert.deepEqual(await webCryptoSupport(), { x25519: true, ed25519: true });
    for (const name of ['X25519', 'Ed25519']) assert.equal(asked[name], failing.includes(name) ? 2 : 1);
  });

for (const missing of [['X25519'], ['Ed25519'], ['X25519', 'Ed25519']])
  test(`${missing.join(' and ')} failing every time is no support, after two asks and no more on that page`, async (t) => {
    const { asked, webCryptoSupport } = await engine(t, (name) => !missing.includes(name));
    const support = { x25519: !missing.includes('X25519'), ed25519: !missing.includes('Ed25519') };
    assert.deepEqual(await Promise.all([webCryptoSupport(), webCryptoSupport()]), [support, support]);
    assert.deepEqual(await webCryptoSupport(), support);
    for (const name of ['X25519', 'Ed25519']) assert.equal(asked[name], missing.includes(name) ? 2 : 1);
  });
