import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

await import('./alias.ts')

const { finishUpload, forgetUploads, hasUpload, startUpload, subscribeUploads, uploadMoved, uploadWord, wentUnanswered } = await import('../src/app/board/upload-once.ts')
const { NoAnswer } = await import('../src/infra/ask-beside.ts')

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
