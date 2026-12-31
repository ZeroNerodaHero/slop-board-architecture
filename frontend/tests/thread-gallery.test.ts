import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

await import('./alias.ts')
const { keptSpot, spotAt, threadMedia } = await import('../src/app/board/post-media.ts')
const { heardClock, swipeStep, wheelSteps } = await import('../src/infra/media-steps.ts')

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const post = (id: number, pictures: string[], over: object = {}) => ({ id, text: '', at: id, op: id === 1, images: pictures.map((name) => ({ id: name, src: `/${name}` })), audio: null, file: null, reply: null, ...over })
const clip = { id: 'f1', kind: 'video', name: 'clip.mp4', size: 9, src: '/f1', videoId: 'v1', posterId: 'v1p' }
const pdf = { id: 'f2', kind: 'pdf', name: 'a.pdf', size: 9, src: '/f2' }
const roll = (deltas: number[], every = 16, from = 0, steps = wheelSteps()) => deltas.map((delta, i) => steps(delta, from + i * every)).filter(Boolean)
const FLICK = [1, 3, 9, 24, 48, 80, 96, 90, 84, 77, 70, 63, 57, 51, 46, 41, 37, 33, 29, 26, 23, 20, 18, 16, 14, 12, 11, 9, 8, 7, 6, 5, 4, 4, 3, 3, 2, 2, 1, 1, 1, 1]

test('the whole thread, in order, with a video in the middle and several in one post', () => {
  const shots = threadMedia([post(1, ['a']), post(2, []), post(3, ['b', 'c'], { file: clip, fileAt: 1 }), post(4, [], { file: pdf }), post(5, ['a'])] as never)
  assert.deepEqual(shots.map((shot) => (shot.item.kind === 'picture' ? shot.item.id : shot.item.video.id)), ['a', 'b', 'v1', 'c', 'a'])
  assert.deepEqual(shots.map((shot) => shot.key), ['1:0', '3:0', '3:1', '3:2', '5:0'])
  assert.deepEqual(threadMedia([post(1, [])] as never), [])
})

test('the gallery opens again at the same shot, else at the nearest one that is there', () => {
  const posts = [post(1, ['a']), post(3, ['b'], { file: clip, fileAt: 1 }), post(5, ['c', 'd']), post(8, ['e'])]
  const at = (...ids: number[]) => threadMedia(posts.filter(({ id }) => ids.includes(id)) as never)
  const left = { second: 2.5, playing: false }
  const kept = spotAt(at(1, 3, 5, 8), 2, left)
  assert.deepEqual(kept, { at: 2, key: '3:1', post: 3, left })
  assert.deepEqual(keptSpot(at(1, 3, 5, 8), kept), kept)
  assert.deepEqual(keptSpot(at(3, 5, 8), kept), { ...kept, at: 1 })
  assert.deepEqual(keptSpot(at(1, 5, 8), kept), { at: 1, key: '5:0', post: 5, left: undefined })
  assert.deepEqual(keptSpot(at(5, 8), kept), { at: 0, key: '5:0', post: 5, left: undefined })
  assert.deepEqual(keptSpot(at(1), kept), { at: 0, key: '1:0', post: 1, left: undefined })
})

test('one trackpad flick is one step, tail and all', () => {
  assert.deepEqual(roll(FLICK), [1])
  assert.deepEqual(roll(FLICK.map((delta) => -delta)), [-1])
  assert.deepEqual(roll([...FLICK, ...Array(20).fill(1)], 40), [1])
})

test('a second flick over the tail of the first steps again', () => {
  const steps = wheelSteps()
  assert.deepEqual(roll(FLICK.slice(0, 30), 16, 0, steps), [1])
  assert.deepEqual(roll(FLICK, 16, 30 * 16, steps), [1])
})

test('turning back steps back at once', () => {
  const steps = wheelSteps()
  assert.deepEqual(roll(FLICK.slice(0, 12), 16, 0, steps), [1])
  assert.deepEqual(roll(FLICK.map((delta) => -delta), 16, 12 * 16, steps), [-1])
})

test('each slow notch of a wheel is a step, small or big, and a fast spin is one', () => {
  assert.deepEqual(roll([100, 100, 100], 200), [1, 1, 1])
  assert.deepEqual(roll([4.000244140625, 4.000244140625], 300), [1, 1])
  assert.deepEqual(roll([100, 100, 100, 100, 100, 100], 60), [1])
})

function busyPage(blocks: [from: number, to: number][]) {
  let now = 0
  let due: { at: number; run: () => void }[] = []
  const free = (at: number) => blocks.reduce((t, [from, to]) => (t >= from && t < to ? to : t), at)
  const pass = (to: number) => {
    for (;;) {
      const [next] = due.sort((a, b) => a.at - b.at)
      if (!next || free(next.at) > to) break
      due = due.slice(1)
      now = Math.max(now, free(next.at))
      next.run()
    }
    now = Math.max(now, to)
  }
  const heard = heardClock(() => now, (run, ms) => due.push({ at: now + ms, run }))
  const steps = wheelSteps()
  return (deltas: number[], every: number, from: number, merged = false) => {
    const got: { heardAt: number; delta: number; made: number }[] = []
    deltas.forEach((delta, i) => {
      const made = from + i * every
      const heardAt = free(made)
      const last = got.at(-1)
      if (merged && last?.heardAt === heardAt) Object.assign(last, { delta: last.delta + delta, made })
      else got.push({ heardAt, delta, made })
    })
    return got.map(({ heardAt, delta, made }) => (pass(heardAt), steps(delta, heard(), made))).filter(Boolean)
  }
}

test('a page that stands still after the step does not take the tail for a second flick', () => {
  for (const merged of [true, false])
    for (const busy of [160, 200, 260, 330, 420, 600]) {
      const wheel = busyPage([[50, 50 + busy], [60 + busy, 60 + busy + 170]])
      assert.deepEqual(wheel(FLICK, 16, 0, merged), [1], `${busy} ms, ${merged ? 'one event' : 'many events'}`)
      assert.deepEqual(wheel(FLICK, 16, 2000, merged), [1], `the next flick after ${busy} ms`)
    }
})

test('a second flick while the page stands still, or just after it wakes, steps again', () => {
  for (const from of [400, 500, 640, 660, 720]) {
    const wheel = busyPage([[50, 650]])
    assert.deepEqual(wheel(FLICK.slice(0, Math.ceil(from / 16)), 16, 0), [1], `the first flick, then one at ${from} ms`)
    assert.deepEqual(wheel(FLICK, 16, from), [1], `the second flick at ${from} ms`)
  }
})

test('the tail of one flick through a long stall is one step', () => {
  for (const merged of [true, false]) assert.deepEqual(busyPage([[50, 650]])(FLICK, 16, 0, merged), [1])
})

test('turning back while the page stands still steps back', () => {
  const wheel = busyPage([[50, 650]])
  assert.deepEqual(wheel(FLICK.slice(0, 25), 16, 0), [1])
  assert.deepEqual(wheel(FLICK.map((delta) => -delta), 16, 400), [-1])
})

test('an event time that is missing or from another clock does not hold the wheel', () => {
  for (const odd of [0, 1e12]) {
    const notches = wheelSteps()
    assert.deepEqual([100, 300, 500, 700].map((at) => notches(100, at, at === 300 ? odd : at)), [1, 1, 1, 1], `one notch at ${odd}`)
    const all = wheelSteps()
    assert.deepEqual([100, 300, 500].map((at) => all(100, at, odd)), [1, 1, 1], `every notch at ${odd}`)
    const flicks = wheelSteps()
    const flick = (from: number) => FLICK.map((delta, i) => flicks(delta, from + i * 16, i === 3 ? odd : from + i * 16)).filter(Boolean)
    assert.deepEqual([...flick(100), ...flick(100 + FLICK.length * 16)], [1, 1], `a flick over a tail, its step at ${odd}`)
  }
})

test('slow notches on a slow page are still a step each', () => {
  assert.deepEqual(busyPage([[1, 180], [201, 380]])([100, 100, 100], 200, 0), [1, 1, 1])
  assert.deepEqual(busyPage([])([100, 100, 100], 200, 0), [1, 1, 1])
  assert.deepEqual(busyPage([[1, 200]])([100, 100, 100, 100, 100], 60, 0, true), [1])
})

test('a swipe steps by its length or its speed, a wobble does not', () => {
  assert.equal(swipeStep(-120, 400), 1)
  assert.equal(swipeStep(120, 400), -1)
  assert.equal(swipeStep(-30, 60), 1)
  assert.equal(swipeStep(-30, 400), 0)
  assert.equal(swipeStep(12, 10), 0)
})

test('both headers get the button, only on a thread with pictures', () => {
  const stage = read('app/board/stage.tsx')
  assert.match(stage, /const pictures = shots\.length > 0 && <PicturesButton/)
  assert.match(stage, /<PhoneThreadBar board=\{board\} place=\{place\}>\{late && pictures\}\{star\}\{!late && pictures\}<\/PhoneThreadBar>/)
  assert.match(stage, /<ThreadCounts [^\n]+\n\s*\{star \|\| <span aria-hidden className=\{RAIL_BUTTON\} \/>\}\n\s*\{pictures \|\| picturesPlace\}\n/)
  assert.match(stage, /aside=\{aside \|\| tools\(/)
})
