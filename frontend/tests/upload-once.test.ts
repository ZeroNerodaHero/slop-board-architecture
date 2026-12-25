import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { dropUpload, finishUpload, forgetUploads, hasUpload, leaveUpload, startUpload, subscribeUploads, UploadLeft, uploadMoved, uploadWord, wentUnanswered } = await import('../src/app/board/upload-once.ts')
const { ApiError, CutShort } = await import('../src/infra/api.ts')
const { NoAnswer } = await import('../src/infra/ask-beside.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')

const compose = readFileSync(join(import.meta.dirname, '../src/app/board/compose.tsx'), 'utf8')

function server(answers: ('ok' | 'broken')[]) {
  let calls = 0
  return {
    calls: () => calls,
    run: async () => {
      const n = ++calls
      await new Promise((done) => setTimeout(done, 5))
      if (answers[n - 1] === 'broken') throw new Error(`broken ${n}`)
      return `id-${n}`
    }
  }
}

test('autosave and send share one upload while it runs and after it ends', async () => {
  const api = server([])
  const saved = startUpload('a', api.run)
  const sent = finishUpload('a', api.run)
  assert.deepEqual(await Promise.all([saved, sent]), ['id-1', 'id-1'])
  assert.equal(await finishUpload('a', api.run), 'id-1')
  assert.equal(await startUpload('a', api.run), 'id-1')
  assert.equal(api.calls(), 1)
})

test('two pictures upload on their own', async () => {
  const api = server([])
  assert.notEqual(await startUpload('b', api.run), await startUpload('c', api.run))
  assert.equal(api.calls(), 2)
})

test('send tries again when the autosave upload fails', async () => {
  const api = server(['broken'])
  const saved = startUpload('d', api.run)
  const sent = finishUpload('d', api.run)
  await assert.rejects(saved, /broken 1/)
  assert.equal(await sent, 'id-2')
  assert.equal(api.calls(), 2)
})

test('an upload that failed for send can be tried again', async () => {
  const api = server(['broken'])
  await assert.rejects(finishUpload('e', api.run), /broken 1/)
  assert.equal(hasUpload('e'), false)
  assert.equal(await finishUpload('e', api.run), 'id-2')
})

test('an upload that never got an answer is not sent again until send is pressed again', async () => {
  let calls = 0
  let giveUp: (err: Error) => void = () => {}
  const run = () => {
    calls += 1
    return calls === 1 ? new Promise<string>((_, failed) => (giveUp = failed)) : Promise.resolve(`id-${calls}`)
  }
  const saved = startUpload('g', run)
  const sent = finishUpload('g', run)
  giveUp(new NoAnswer())
  await assert.rejects(saved, NoAnswer)
  await assert.rejects(sent, NoAnswer)
  assert.equal(calls, 1)
  assert.equal(wentUnanswered('g'), true)
  assert.equal(hasUpload('g'), false)
  assert.equal(await finishUpload('g', run), 'id-2')
  assert.equal(wentUnanswered('g'), false)
})

const settled = () => new Promise((done) => setTimeout(done, 5))

function line() {
  const tries: { again?: AbortSignal; done: (id: string) => void; fail: (err: Error) => void }[] = []
  const run = (again?: AbortSignal) =>
    new Promise<string>((done, fail) => {
      tries.push({ again, done, fail })
      if (!again) uploadMoved('cut', 1)
    })
  return { tries, run, cut: () => tries.at(-1)!.fail(new CutShort('could not reach the server')) }
}

const starts = { 'while writing': startUpload, 'by post': finishUpload }
for (const [when, begin] of Object.entries(starts)) {
  test(`an upload started ${when} and cut short goes up once more and still says converting`, async () => {
    const { tries, run, cut } = line()
    const words = new Set<string | null>()
    const made = begin('cut', run)
    const stop = subscribeUploads(() => words.add(uploadWord('cut')))
    assert.equal(uploadWord('cut'), 'converting...')
    cut()
    await settled()
    assert.equal(tries.length, 2)
    assert.equal(uploadWord('cut'), 'converting...')
    assert.deepEqual([...words], [])
    const waiting = finishUpload('cut', run)
    tries[1]!.done('id')
    assert.deepEqual(await Promise.all([made, waiting]), ['id', 'id'])
    assert.equal(tries.length, 2)
    assert.equal(uploadWord('cut'), null)
    stop()
    forgetUploads(['cut'])
  })

  for (const [what, err] of Object.entries({ 'is cut too': new CutShort('gone'), 'is refused': new ApiError('busy', 503), 'gets no answer': new NoAnswer() })) {
    test(`an upload started ${when} whose second try ${what} is not sent a third time`, async () => {
      const { tries, run, cut } = line()
      const made = begin('cut', run)
      const waiting = finishUpload('cut', run)
      cut()
      await settled()
      tries.at(-1)!.fail(err)
      await assert.rejects(made, err)
      await assert.rejects(waiting, err)
      assert.equal(tries.length, 2)
      assert.equal(wentUnanswered('cut'), true)
      const pressed = finishUpload('cut', run)
      tries[2]!.done('id')
      assert.equal(await pressed, 'id')
      forgetUploads(['cut'])
    })
  }

  for (const [what, stop] of Object.entries({ 'its draft is thrown away': () => leaveUpload('cut'), 'the account changes': () => store.set(meAtom, `someone ${Math.random()}`) })) {
    test(`an upload started ${when} is not sent again once ${what}`, async () => {
      const { tries, run, cut } = line()
      const made = begin('cut', run)
      const waiting = finishUpload('cut', run)
      stop()
      cut()
      await assert.rejects(made, CutShort)
      await assert.rejects(waiting, CutShort)
      assert.equal(tries.length, 1)
    })

    test(`the second try of an upload started ${when} is stopped when ${what}`, async () => {
      const { tries, run, cut } = line()
      const made = begin('cut', run)
      cut()
      await settled()
      assert.equal(tries[1]!.again?.aborted, false)
      stop()
      assert.equal(tries[1]!.again?.aborted, true)
      tries[1]!.fail(new NoAnswer())
      await assert.rejects(made, NoAnswer)
    })
  }
}

test('a waiting post that already sent the file again does not do so for a cut as well', async () => {
  const { tries, run, cut } = line()
  startUpload('cut', run).catch(() => undefined)
  const waiting = finishUpload('cut', run)
  tries[0]!.fail(new ApiError('busy', 503))
  await settled()
  assert.equal(tries.length, 2)
  cut()
  await assert.rejects(waiting, CutShort)
  assert.equal(tries.length, 2)
})

for (const second of [false, true]) {
  test(`an upload whose file is taken out ${second ? 'during its second try ' : ''}stops at once for everybody who waits`, async () => {
    const signals: AbortSignal[] = []
    let cut: (err: Error) => void = () => undefined
    const hangs = (_: AbortSignal | undefined, gone: AbortSignal) =>
      new Promise<string>((_done, fail) => {
        signals.push(gone)
        cut = fail
      })
    const saved = startUpload('h', hangs)
    const waiting = finishUpload('h', hangs)
    if (second) {
      cut(new CutShort('gone'))
      await settled()
    }
    dropUpload('h')
    await assert.rejects(saved, UploadLeft)
    await assert.rejects(waiting, UploadLeft)
    assert.equal(signals.length, second ? 2 : 1)
    assert.equal(signals.at(-1)?.aborted, true)
    assert.deepEqual([hasUpload('h'), wentUnanswered('h')], [false, false])
    dropUpload('h')
    assert.equal(await startUpload('h', async () => 'id-2'), 'id-2')
    forgetUploads(['h'])
  })
}

test('a draft thrown away lets the first try of an upload go on', () => {
  const signals: AbortSignal[] = []
  void startUpload('i', (_, gone) => new Promise<string>(() => signals.push(gone)))
  leaveUpload('i')
  assert.deepEqual([signals[0]?.aborted, hasUpload('i')], [false, true])
  forgetUploads(['i'])
})

test('a forgotten upload starts over', async () => {
  const api = server([])
  await startUpload('f', api.run)
  assert.equal(hasUpload('f'), true)
  forgetUploads(['f'])
  assert.equal(await finishUpload('f', api.run), 'id-2')
})

test('a video says how far it is, then that it is converting', () => {
  const seen: (string | null)[] = []
  const stop = subscribeUploads(() => seen.push(uploadWord('v')))
  assert.equal(uploadWord('v'), null)
  for (const part of [0, 0.426, 0.999, 1, null]) uploadMoved('v', part)
  stop()
  uploadMoved('v', 0.5)
  assert.deepEqual(seen, ['0%', '42%', '99%', 'converting...', null])
  uploadMoved('v', null)
})

test('the compose box uploads files only through the shared upload', () => {
  assert.equal(compose.match(/uploadImage\(/g)?.length, 1)
  assert.equal(compose.match(/uploadFile\(/g)?.length, 1)
  assert.match(compose, /startUpload\(item\.key, /)
  assert.match(compose, /finishUpload\(item\.key, /)
})
