import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

await import('./alias.ts')

const kept = new Map<string, string>()
const working = {
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, value),
  removeItem: (key: string) => void kept.delete(key),
  clear: () => kept.clear()
} as Storage
globalThis.localStorage = working
const win = new EventTarget()
Object.assign(globalThis, { window: win })

const { asAccountAt, chipText, chipWords, clearStrandedNotice, PostAsChanged, postAsChanged, readPostAs, shownAt, strand, strandedNotice, subscribePostAs, subscribeStranded, togglePostAs, writePostAs } =
  await import('../src/app/board/post-as.ts')
const { chipClassName } = await import('../src/app/board/post-as-chip.ts')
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

const same = async () => true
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
    ...(await asAccountAt({ board, pressed, same, me: () => me }))
  }, 'key-1')
}

async function thread(board: string, pressed: string | null, wait: () => Promise<void> = async () => {}) {
  return openThread(board, {
    subject: 's',
    text: 'hi',
    imageIds: ['i'],
    turnstileToken: await wait().then(() => 'tok'),
    ...(await asAccountAt({ board, pressed, same, me: () => me }))
  }, 'key-1')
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
  assert.equal(chip('tech').label, 'posting anonymously, switch to your account beta-user')
  await reply('tech', pressedOf('tech'))
  assert.equal(lastBody().asAccount, false)
})

test('one tap shows the name and sends as the account', async () => {
  fresh()
  signIn('beta-user')
  togglePostAs('tech', me, pressedOf('tech'))
  assert.equal(chip('tech').text, 'beta-user')
  assert.equal(chip('tech').label, 'posting as your account beta-user, switch to anonymous')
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
    assert.deepEqual(chip('tech'), { text: 'anon', you: false, label: 'posting anonymously', can: false })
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
  await assert.rejects(asAccountAt({ board: 'tech', pressed: pressedOf('tech'), same, me: () => me, onStale: () => stale++ }), PostAsChanged)
  assert.equal(stale, 1)
  meStatus = 401
  await assert.rejects(asAccountAt({ board: 'tech', pressed: pressedOf('tech'), same, me: () => me }), PostAsChanged)
  meStatus = 500
  await assert.rejects(asAccountAt({ board: 'tech', pressed: pressedOf('tech'), same, me: () => me }), (err: unknown) => !(err instanceof PostAsChanged))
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
  await stopped(asAccountAt({ board: 'tech', pressed: pressedOf('tech'), same, me: () => me, onStale: () => stale++ }))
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

test('an account that changed since the press stops an anon post and an account post before anybody is asked', async () => {
  fresh()
  signIn('beta-user')
  for (const account of [false, true]) {
    writePostAs('tech', account)
    await stopped(asAccountAt({ board: 'tech', pressed: pressedOf('tech'), same: async () => false, me: () => me }))
  }
  assert.deepEqual(calls, [])
})

const compose = readFileSync(new URL('../src/app/board/compose.tsx', import.meta.url), 'utf8')

test('the composers take asAccount and asName only from the check, last, after the token', () => {
  assert.doesNotMatch(compose, /asAccount:|asName:/)
  assert.match(compose, /postReply\(board, slug, \{ \.\.\.body, replyTo: reply\?\.id \}, key\)/)
  assert.match(compose, /openThread\(board, \{ subject: subject\.trim\(\), \.\.\.body \}, key\)/)
  assert.match(compose, /const turnstileToken = await take\(\)\n\s+const as = await asAccountAt\(\{ board, pressed: pressed\.as, same: pressed\.same, me: \(\) => store\.get\(meAtom\), onStale: freshMe \}\)\n/)
  assert.match(compose, /turnstileToken, \.\.\.as \}, key\)\)/)
  assert.doesNotMatch(/const as = await asAccountAt[\s\S]+?\n  \}\n/.exec(compose)?.[0].slice(20) ?? 'await', /await/)
  assert.match(compose, /const freshMe = \(\) => void reloadMe\(\)\.then\(identityChanged\)/)
  assert.match(compose, /const pressed: Pressed = \{ as: shown, same: sameViewerLater\(\) \}\n/)
  assert.match(compose, /send\(row, clip, false, pressed, flight, keyNow, back\)/)
  assert.match(compose, /send\(row, clip, true, pressed, flight, keyNow, back\)/)
  assert.doesNotMatch(compose, /localStorage|useState\(\(\) => readPostAs/)
})

test('a stopped send keeps the voice clip, and a gone box keeps its text and still says why', () => {
  const caught = /\} catch \(err\) \{\n      const changed = postAsChanged\(err\)[\s\S]*?\n    \} finally/.exec(compose)?.[0] ?? ''
  assert.match(caught, /if \(changed && !\(err instanceof PostAsChanged\)\) freshMe\(\)/)
  assert.match(caught, /if \(clip && flight\.voice && here\.current\) recorder\.restore\(clip\)/)
  assert.match(caught, /if \(!here\.current && mode === 'reply'\) strand\(changed \? CHANGED : failureOf\(err\), !!place\?\.id && !!findDraft\(place\.id\)\)/)
  assert.match(caught, /else if \(changed\) fail\(CHANGED\)/)
  assert.match(compose, /id: replyDraftId\(board, slug\)/)
  assert.match(compose, /useEffect\(\(\) => \(\) => leaveRef\.current\(\), \[\]\)/)
  assert.match(compose, /leaveRef\.current = \(\) => \{\s+commit\('leaving'\)/)
  const recorder = readFileSync(new URL('../src/shared-components/useVoiceRecorder.ts', import.meta.url), 'utf8')
  assert.match(recorder, /if \(take\.current \|\| clipRef\.current\) return;\n      keepClip\(\{ \.\.\.back, url: URL\.createObjectURL\(back\.blob\) \}\);\n      setPhase\('stopped'\);/)
  const router = readFileSync(new URL('../src/router.tsx', import.meta.url), 'utf8')
  assert.match(router, /<StrandedNoticeWhenUsed \/>/)
})

test('both boxes draw the same chip, and only the comment box has the tooltip', () => {
  assert.match(compose, /<PostAsChip id=\{`\$\{id\}-as`\}/)
  assert.match(compose, /<PostAsChip id="thread-as"/)
  assert.doesNotMatch(compose, /thread-as-anon|thread-as-account|sign in first/)
  const chipFn = /function PostAsChip[\s\S]*?\n}\n/.exec(compose)?.[0] ?? ''
  assert.match(chipFn, /<Button/)
  assert.match(chipFn, /aria-pressed=\{shown !== null\}/)
  assert.match(chipFn, /aria-label=\{words\.label\}/)
  assert.match(chipFn, /disabled=\{!words\.can\}/)
  assert.match(chipFn, /truncate/)
  assert.match(chipFn, /if \(size === 'thread'\) return chip\n  return \(\n    <Tooltip content="post as" hideOnPress quiet>/)
})

test('the chip draws the state classes last, so both boxes show the account the same way', () => {
  for (const size of ['reply', 'thread'] as const) {
    for (const wide of [false, true]) {
      const account = chipClassName(size, 'account', wide).split(' ')
      const anon = chipClassName(size, 'anon', wide).split(' ')
      const off = chipClassName(size, 'off', wide).split(' ')
      assert.ok(account.includes('text-textPrimary'), size)
      assert.ok(!account.includes('text-textSecondary'), size)
      assert.ok(anon.includes('text-textSecondary'), size)
      assert.ok(!anon.includes('text-textPrimary'), size)
      assert.ok(off.includes('text-textTertiary'), size)
      for (const list of [account, anon, off]) {
        assert.ok(list.includes('justify-start') && !list.includes('justify-center'), size)
        assert.ok(list.includes('bg-backgroundTertiary') && list.includes('bubble:bg-backgroundTertiary'), size)
        assert.ok(!list.includes('bubble:bg-transparent') && !list.includes('border-primaryStroke'), size)
      }
    }
  }
  assert.match(compose, /className=\{chipClassName\(size, !words\.can \? 'off' : shown === null \? 'anon' : 'account', wide && !tapped\)\}/)
})

test('an account named anon or anonymous never reads as the bare anon', async () => {
  for (const name of ['anon', 'anonymous']) {
    fresh()
    signIn(name)
    const off = chip('tech')
    togglePostAs('tech', me, pressedOf('tech'))
    const on = chip('tech')
    assert.equal(chipText(off), 'anon')
    assert.equal(chipText(on), `${name} (you)`)
    assert.notEqual(chipText(on), chipText(off))
    assert.equal(off.label, `posting anonymously, switch to your account ${name}`)
    assert.equal(on.label, `posting as your account ${name}, switch to anonymous`)
    assert.notEqual(on.label, off.label)
    await reply('tech', pressedOf('tech'))
    assert.deepEqual(lastBody(), { text: 'hi', imageIds: [], turnstileToken: 'tok', asAccount: true, asName: name })
  }
  const chipFn = /function PostAsChip[\s\S]*?\n}\n/.exec(compose)?.[0] ?? ''
  assert.match(chipFn, /\{words\.you && <span className="shrink-0 whitespace-pre"> \(you\)<\/span>\}/)
  for (const name of ['beta-user', 'anon_', 'an0n']) {
    signIn(name)
    assert.equal(chipWords(name, name).you, false, name)
  }
})

test('the post names the account it was meant for, and anon posts name nobody', async () => {
  fresh()
  signIn('beta-user')
  await reply('tech', pressedOf('tech'))
  assert.deepEqual(lastBody(), { text: 'hi', imageIds: [], turnstileToken: 'tok', asAccount: false })
  togglePostAs('tech', me, pressedOf('tech'))
  calls.length = 0
  await thread('tech', pressedOf('tech'))
  assert.equal(lastBody().asAccount, true)
  assert.equal(lastBody().asName, 'beta-user')
})

test('the api refusing a changed account reads as who you post as changed', async () => {
  const realFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: 'who you post as changed', code: 'post_as_changed' }), { status: 409 })) as typeof fetch
  try {
    await assert.rejects(postReply('tech', 'slug', { text: 'hi', imageIds: [], asAccount: true, asName: 'beta-user' }, 'key-1'), (err: unknown) => postAsChanged(err) && !(err instanceof PostAsChanged))
  } finally {
    globalThis.fetch = realFetch
  }
  assert.equal(postAsChanged(new PostAsChanged()), true)
  assert.equal(postAsChanged(new Error('offline')), false)
})

test('with storage unusable the chip still toggles for the session', async () => {
  fresh()
  signIn('beta-user')
  globalThis.localStorage = {
    ...working,
    getItem: () => {
      throw new Error('denied')
    },
    setItem: () => {
      throw new Error('quota')
    }
  } as Storage
  try {
    assert.equal(chip('tech').text, 'anon')
    togglePostAs('tech', me, pressedOf('tech'))
    assert.equal(chip('tech').text, 'beta-user')
    await reply('tech', pressedOf('tech'))
    assert.equal(lastBody().asAccount, true)
    togglePostAs('tech', me, pressedOf('tech'))
    assert.equal(chip('tech').text, 'anon')
    Object.assign(globalThis, { localStorage: null })
    togglePostAs('tech', me, pressedOf('tech'))
    assert.equal(chip('tech').text, 'beta-user')
  } finally {
    globalThis.localStorage = working
  }
  writePostAs('tech', false)
  assert.equal(kept.get('board.postAs.tech'), 'anon')
  kept.set('board.postAs.tech', 'account')
  assert.equal(chip('tech').text, 'beta-user')
})

test('a reply stopped after its box closed waits for that thread and says why', () => {
  let told = 0
  const off = subscribeStranded(() => told++)
  strand('who you post as changed', true)
  assert.equal(told, 1)
  assert.deepEqual(strandedNotice(), { title: 'who you post as changed', kept: true })
  clearStrandedNotice()
  assert.equal(strandedNotice(), null)
  strand('who you post as changed', false)
  assert.deepEqual(strandedNotice(), { title: 'who you post as changed', kept: false })
  clearStrandedNotice()
  strand(null, true)
  assert.equal(strandedNotice(), null)
  off()
  assert.equal(told, 5)
})
