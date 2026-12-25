import assert from 'node:assert/strict'
import { test } from 'node:test'

const { answerBytes, answerText } = await import('../src/infra/late-answer.ts')

const heard = (status: number, headers: Record<string, string>) => ({ status, getResponseHeader: (name: string) => headers[name] ?? null })
const LATE = heard(200, { 'x-late': '1', 'content-type': 'application/octet-stream' })
const HEAD = '{"status":400,"type":"application/json"}\n'
const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer

test('an answer in time is read as it is', () => {
  const plain = heard(201, { 'content-type': 'application/json' })
  assert.deepEqual(answerText(plain, '{"id":"v"}'), { status: 201, type: 'application/json', body: '{"id":"v"}' })
  assert.deepEqual(answerBytes(plain, bytes('ab')), { status: 201, type: 'application/json', body: bytes('ab') })
})

test('a late answer has its own status after the spaces', () => {
  const said = `   ${HEAD}{"error":"video too long"}`
  assert.deepEqual(answerText(LATE, said), { status: 400, type: 'application/json', body: '{"error":"video too long"}' })
  assert.deepEqual(answerBytes(LATE, bytes(said)), { status: 400, type: 'application/json', body: bytes('{"error":"video too long"}') })
})

test('a late answer keeps the bytes of a file as they are', () => {
  const file = new Uint8Array([32, 10, 0, 255, 123, 10, 32])
  const whole = new Uint8Array([...new Uint8Array(bytes(`  ${HEAD}`)), ...file])
  assert.deepEqual(new Uint8Array(answerBytes(LATE, whole.buffer).body), file)
})

test('a late answer cut short is a failure, never a success', () => {
  for (const said of ['', '   ', '  {"status":200', '  nonsense\n{}', '  {}\n{}']) {
    assert.equal(answerText(LATE, said).status, 502, said)
    assert.equal(answerBytes(LATE, bytes(said)).status, 502, said)
  }
})
