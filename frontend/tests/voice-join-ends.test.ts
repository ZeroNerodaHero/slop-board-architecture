import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { afterEach, test } from 'node:test'

registerHooks({
  resolve(specifier, context, next) {
    return next(/^\.{1,2}\/(?:[\w-]+\/)*[\w-]+$/.test(specifier) && context.parentURL?.includes('/src/') ? `${specifier}.ts` : specifier, context)
  },
  load(url, context, next) {
    if (/\.wasm\?url|worklet\.js\?url/i.test(url)) return { format: 'module', source: 'export default ""', shortCircuit: true }
    return next(url, context)
  }
})
await import('./alias.ts')

const heard = new EventTarget()
Object.assign(globalThis, {
  window: globalThis,
  document: Object.assign(new EventTarget(), { visibilityState: 'visible' }),
  innerHeight: 800,
  location: new URL('http://local/groups/garden'),
  addEventListener: heard.addEventListener.bind(heard),
  removeEventListener: heard.removeEventListener.bind(heard)
})
const limits: number[] = []
AbortSignal.timeout = (ms) => {
  limits.push(ms)
  return new AbortController().signal
}
let mics = 0
Object.defineProperty(navigator, 'mediaDevices', {
  value: Object.assign(new EventTarget(), {
    enumerateDevices: () => Promise.resolve([]),
    getUserMedia: () => {
      mics += 1
      return Promise.reject(new DOMException('no', 'NotAllowedError'))
    }
  }),
  configurable: true
})

let asks: { path: string; answer: (body: Response) => void; fail: (err: Error) => void }[] = []
globalThis.fetch = ((path: string) =>
  new Promise<Response>((answer, fail) => {
    if (path === '/api/errors') return answer(new Response(null, { status: 204 }))
    if (path.includes('/voice/')) asks.push({ path, answer, fail })
  })) as typeof fetch

const { joinVoice, leaveVoice } = await import('../src/infra/atoms/voice-atoms.ts')
const { voiceCallAtom } = await import('../src/infra/atoms/voice-state.ts')
const { voiceFailWords } = await import('../src/infra/voice-mic.ts')
const { store } = await import('../src/infra/store.ts')

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((done) => setImmediate(done))
}
const call = () => {
  const { phase, channel, error } = store.get(voiceCallAtom)
  return { phase, channel, says: error && voiceFailWords(error) }
}
const late = () => new DOMException('The operation timed out.', 'TimeoutError')
const grant = () => Response.json({ url: '/voice', grant: 'a'.repeat(64), ttl: 30 })
const JOINING = { phase: 'joining', channel: 'talk', says: '' }
const NOBODY = { phase: 'idle', channel: '', says: '' }

afterEach(async () => {
  leaveVoice()
  await settle()
  asks = []
  limits.length = 0
  mics = 0
})

test('a join without an answer ends after 20 seconds, asked once, and says so', async () => {
  void joinVoice('garden', 'talk', 'ann')
  await settle()
  assert.deepEqual([asks.map(({ path }) => path), limits, call()], [['/api/groups/garden/voice/talk/join'], [20000], JOINING])
  asks[0]!.fail(late())
  await settle()
  assert.deepEqual([asks.length, mics, call()], [1, 0, { phase: 'failed', channel: 'talk', says: "the voice server didn't answer." }])
})

test('a join that lost its connection is still tried again by itself', async () => {
  void joinVoice('garden', 'talk', 'ann')
  await settle()
  asks[0]!.fail(new TypeError('Failed to fetch'))
  await settle()
  assert.equal(call().phase, 'joining')
})

test('a refused join is told as before', async () => {
  void joinVoice('garden', 'talk', 'ann')
  await settle()
  asks[0]!.answer(Response.json({ error: 'channel full' }, { status: 409 }))
  await settle()
  assert.deepEqual([asks.length, call()], [1, { phase: 'failed', channel: 'talk', says: 'this channel is full.' }])
})

for (const [how, end] of [
  ['is granted', (n: number) => asks[n]!.answer(grant())],
  ['gets no answer', (n: number) => asks[n]!.fail(late())]
] as const) {
  test(`someone who left while joining stays out when the join ${how}`, async () => {
    void joinVoice('garden', 'talk', 'ann')
    await settle()
    leaveVoice()
    end(0)
    await settle()
    assert.deepEqual([asks.length, mics, call()], [1, 0, NOBODY])
  })

  test(`a join left for another channel stays with the other one when the first ${how}`, async () => {
    void joinVoice('garden', 'talk', 'ann')
    await settle()
    void joinVoice('garden', 'music', 'ann')
    await settle()
    end(0)
    await settle()
    assert.deepEqual([asks.length, mics, call()], [2, 0, { ...JOINING, channel: 'music' }])
  })
}
