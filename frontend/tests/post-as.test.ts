import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

await import('./alias.ts')

const kept = new Map<string, string>()
globalThis.localStorage = {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, value),
  removeItem: (key: string) => void kept.delete(key),
  clear: () => kept.clear()
} as Storage
const win = new EventTarget()
Object.assign(globalThis, { window: win })

const { asAccountAt, chipWords, PostAsChanged, readPostAs, shownAt, subscribePostAs, togglePostAs, writePostAs } = await import('../src/app/board/post-as.ts')
const { postReply } = await import('../src/contracts/post-reply.ts')
const { openThread } = await import('../src/contracts/open-thread.ts')

const POST = { id: 1, op: false, name: null, text: 'hi', images: [], file: null, audio: null, createdAt: 0, replyTo: null }

interface Call {
  url: string
  body: Record<string, unknown> | undefined
}

const calls: Call[] = []
let server: string | null = null
let meStatus = 200

globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = String(input)
  const raw = init.body
  calls.push({ url, body: typeof raw === 'string' ? JSON.parse(raw) : undefined })
  if (url === '/api/me') return new Response(JSON.stringify({ id: null, name: server, renamed_at: null }), { status: meStatus })
  if (url.endsWith('/threads')) return new Response(JSON.stringify({ thread: { slug: 's', subject: 's', posts: [POST] } }), { status: 200 })
  return new Response(JSON.stringify({ post: POST, closed: false, sunk: false }), { status: 200 })
}) as typeof fetch

const sent = () => calls.filter((call) => call.url !== '/api/me')

let me: string | null | undefined = undefined

function signIn(name: string | null | undefined) {
  me = name
  server = typeof name === 'string' ? name : null
}

function chip(board: string) {
  return chipWords(me, shownAt(board, me))
}

function fresh() {
  kept.clear()
  calls.length = 0
  meStatus = 200
  signIn(null)
}

async function reply(board: string, pressed: string | null, wait: () => Promise<void> = async () => {}) {
  return postReply(board, 'slug', {
    text: 'hi',
    imageIds: [],
    turnstileToken: await wait().then(() => 'tok'),
    asAccount: await asAccountAt({ board, pressed, me: () => me })
  })
}

async function thread(board: string, pressed: string | null, wait: () => Promise<void> = async () => {}) {
  return openThread(board, {
    subject: 's',
    text: 'hi',
    imageIds: ['i'],
    turnstileToken: await wait().then(() => 'tok'),
    asAccount: await asAccountAt({ board, pressed, me: () => me })
  })
}

function pressedOf(board: string) {
  return shownAt(board, me)
}

async function stopped(run: Promise<unknown>) {
  await assert.rejects(run, (err: unknown) => err instanceof PostAsChanged && err.message === 'who you post as changed')
  assert.equal(sent().length, 0)
}

function lastBody() {
  const list = sent()
  return list[list.length - 1]!.body!
}

test('a new visitor posts as anon, and the chip says anon', async () => {
  fresh()
  signIn('beta-user')
  assert.equal(readPostAs('tech'), false)
  assert.equal(chip('tech').text, 'anon')
  assert.equal(chip('tech').label, 'posting as anon, switch to beta-user')
  await reply('tech', pressedOf('tech'))
  assert.equal(lastBody().asAccount, false)
})

test('one tap shows the name and sends as the account', async () => {
  fresh()
  signIn('beta-user')
  togglePostAs('tech', me, pressedOf('tech'))
  assert.equal(chip('tech').text, 'beta-user')
  assert.equal(chip('tech').label, 'posting as beta-user, switch to anon')
  assert.equal(kept.get('board.postAs.tech'), 'account')
  await reply('tech', pressedOf('tech'))
  assert.equal(lastBody().asAccount, true)
  togglePostAs('tech', me, pressedOf('tech'))
  assert.equal(chip('tech').text, 'anon')
  calls.length = 0
  await reply('tech', pressedOf('tech'))
  assert.equal(lastBody().asAccount, false)
  assert.ok(!calls.some((call) => call.url === '/api/me'))
})

test('signed out, the chip reads anon and cannot be pressed', async () => {
  fresh()
  writePostAs('tech', true)
  for (const who of [null, undefined]) {
    signIn(who)
    assert.deepEqual(chip('tech'), { text: 'anon', label: 'posting as anon', can: false })
    togglePostAs('tech', me, pressedOf('tech'))
    assert.equal(kept.get('board.postAs.tech'), 'account')
    calls.length = 0
    await reply('tech', pressedOf('tech'))
    assert.equal(lastBody().asAccount, false)
  }
})

test('signing out while writing sends as anon, as the chip then shows', async () => {
  fresh()
  signIn('beta-user')
  writePostAs('tech', true)
  assert.equal(chip('tech').text, 'beta-user')
  signIn(null)
  assert.equal(chip('tech').text, 'anon')
  await reply('tech', pressedOf('tech'))
  assert.equal(lastBody().asAccount, false)
})

test('signing out while a post waits on the human check stops it', async () => {
  fresh()
  signIn('beta-user')
  writePostAs('tech', true)
  const pressed = pressedOf('tech')
  assert.equal(chip('tech').text, 'beta-user')
  await stopped(
    reply('tech', pressed, async () => {
      signIn(null)
    })
  )
  assert.equal(chip('tech').text, 'anon')
})

test('a session gone on the server stops an account post', async () => {
  fresh()
  signIn('beta-user')
  writePostAs('tech', true)
  server = null
  let stale = 0
  await assert.rejects(asAccountAt({ board: 'tech', pressed: pressedOf('tech'), me: () => me, onStale: () => stale++ }), PostAsChanged)
  assert.equal(stale, 1)
  meStatus = 401
  await assert.rejects(asAccountAt({ board: 'tech', pressed: pressedOf('tech'), me: () => me }), PostAsChanged)
  meStatus = 500
  await assert.rejects(asAccountAt({ board: 'tech', pressed: pressedOf('tech'), me: () => me }), (err: unknown) => !(err instanceof PostAsChanged))
  assert.equal(sent().length, 0)
})

test('signing in while writing keeps anon unless the board says account', async () => {
  fresh()
  assert.equal(chip('tech').text, 'anon')
  signIn('beta-user')
  assert.equal(chip('tech').text, 'anon')
  await reply('tech', pressedOf('tech'))
  assert.equal(lastBody().asAccount, false)

  signIn(null)
  writePostAs('art', true)
  assert.equal(chip('art').text, 'anon')
  signIn('beta-user')
  assert.equal(chip('art').text, 'beta-user')
  calls.length = 0
  await reply('art', pressedOf('art'))
  assert.equal(lastBody().asAccount, true)
})

test('signing in during the human check stops an anon post', async () => {
  fresh()
  writePostAs('art', true)
  const pressed = pressedOf('art')
  assert.equal(chip('art').text, 'anon')
  await stopped(
    reply('art', pressed, async () => {
      signIn('beta-user')
    })
  )
})

test('switching account stops a post pressed under the old name', async () => {
  fresh()
  signIn('beta-user')
  writePostAs('tech', true)
  const pressed = pressedOf('tech')
  await stopped(
    reply('tech', pressed, async () => {
      signIn('other-user')
    })
  )
  assert.equal(chip('tech').text, 'other-user')
  await reply('tech', pressedOf('tech'))
  assert.equal(lastBody().asAccount, true)
})

test('another account signed in elsewhere stops the post', async () => {
  fresh()
  signIn('beta-user')
  writePostAs('tech', true)
  server = 'other-user'
  let stale = 0
  await stopped(asAccountAt({ board: 'tech', pressed: pressedOf('tech'), me: () => me, onStale: () => stale++ }))
  assert.equal(stale, 1)
})

test('each board keeps its own choice', async () => {
  fresh()
  signIn('beta-user')
  writePostAs('tech', true)
  writePostAs('art', false)
  assert.equal(chip('tech').text, 'beta-user')
  assert.equal(chip('art').text, 'anon')
  await reply('art', pressedOf('art'))
  assert.equal(lastBody().asAccount, false)
  calls.length = 0
  await reply('tech', pressedOf('tech'))
  assert.equal(lastBody().asAccount, true)
  calls.length = 0
  await stopped(reply('art', pressedOf('tech')))
})

test('another tab changing the choice updates the chip and stops a waiting post', async () => {
  fresh()
  signIn('beta-user')
  writePostAs('tech', true)
  let told = 0
  const off = subscribePostAs(() => told++)
  const pressed = pressedOf('tech')
  await stopped(
    reply('tech', pressed, async () => {
      kept.set('board.postAs.tech', 'anon')
      win.dispatchEvent(Object.assign(new Event('storage'), { key: 'board.postAs.tech' }))
    })
  )
  assert.equal(told, 1)
  win.dispatchEvent(Object.assign(new Event('storage'), { key: 'other' }))
  assert.equal(told, 1)
  off()
  assert.equal(chip('tech').text, 'anon')
  await reply('tech', pressedOf('tech'))
  assert.equal(lastBody().asAccount, false)
})

test('a retried send checks again with what was pressed', async () => {
  fresh()
  signIn('beta-user')
  writePostAs('tech', true)
  const pressed = pressedOf('tech')
  await reply('tech', pressed)
  assert.equal(lastBody().asAccount, true)
  calls.length = 0
  togglePostAs('tech', me, pressedOf('tech'))
  assert.equal(chip('tech').text, 'anon')
  await stopped(reply('tech', pressed))
  await reply('tech', pressedOf('tech'))
  assert.equal(lastBody().asAccount, false)
})

test('a reply box and a new thread box read the same choice', async () => {
  fresh()
  signIn('beta-user')
  let told = 0
  const offA = subscribePostAs(() => told++)
  const offB = subscribePostAs(() => told++)
  togglePostAs('tech', me, pressedOf('tech'))
  assert.equal(told, 2)
  offA()
  offB()
  assert.equal(chip('tech').text, 'beta-user')
  await thread('tech', pressedOf('tech'))
  assert.equal(lastBody().asAccount, true)
  calls.length = 0
  await reply('tech', pressedOf('tech'))
  assert.equal(lastBody().asAccount, true)
  const threadPressed = pressedOf('tech')
  calls.length = 0
  await stopped(
    thread('tech', threadPressed, async () => {
      togglePostAs('tech', me, pressedOf('tech'))
    })
  )
  assert.equal(chip('tech').text, 'anon')
})

test('a double tap before send sends what the chip shows', async () => {
  fresh()
  signIn('beta-user')
  togglePostAs('tech', me, pressedOf('tech'))
  togglePostAs('tech', me, pressedOf('tech'))
  assert.equal(chip('tech').text, 'anon')
  await reply('tech', pressedOf('tech'))
  assert.equal(lastBody().asAccount, false)
  calls.length = 0
  togglePostAs('tech', me, pressedOf('tech'))
  const pressed = pressedOf('tech')
  assert.equal(chip('tech').text, 'beta-user')
  await stopped(
    reply('tech', pressed, async () => {
      togglePostAs('tech', me, pressedOf('tech'))
    })
  )
})

const compose = readFileSync(new URL('../src/app/board/compose.tsx', import.meta.url), 'utf8')

test('the composers take asAccount only from the check, last, after the token', () => {
  assert.equal(compose.match(/asAccount: await asAccount\(\)/g)?.length, 2)
  assert.equal(compose.match(/asAccount:/g)?.length, 4)
  assert.equal(compose.match(/asAccount: \(\) => Promise<boolean>/g)?.length, 2)
  assert.match(compose, /postReply\(board, slug, \{ \.\.\.draft, replyTo: reply\?\.id, turnstileToken: await take\(\), asAccount: await asAccount\(\) \}\)/)
  assert.match(compose, /openThread\(board, \{ subject: subject\.trim\(\), \.\.\.sent, turnstileToken: await human\.take\(\), asAccount: await asAccount\(\) \}\)/)
  assert.match(compose, /asAccountAt\(\{ board, pressed, me: \(\) => store\.get\(meAtom\)/)
  assert.match(compose, /const pressed = shown\n/)
  assert.match(compose, /send\(clip, false, pressed\)/)
  assert.match(compose, /send\(clip, true, pressed\)/)
  assert.match(compose, /if \(err instanceof PostAsChanged\) fail\(err\.message\)/)
  assert.doesNotMatch(compose, /localStorage|useState\(\(\) => readPostAs/)
})

test('both boxes draw the same chip, with no tooltip', () => {
  assert.match(compose, /<PostAsChip id=\{`\$\{id\}-as`\}/)
  assert.match(compose, /<PostAsChip id="thread-as"/)
  assert.doesNotMatch(compose, /thread-as-anon|thread-as-account|sign in first/)
  const chipFn = /function PostAsChip[\s\S]*?\n}\n/.exec(compose)?.[0] ?? ''
  assert.match(chipFn, /<Button/)
  assert.match(chipFn, /aria-pressed=\{shown !== null\}/)
  assert.match(chipFn, /aria-label=\{words\.label\}/)
  assert.match(chipFn, /disabled=\{!words\.can\}/)
  assert.match(chipFn, /truncate/)
  assert.doesNotMatch(chipFn, /Tooltip/)
})
