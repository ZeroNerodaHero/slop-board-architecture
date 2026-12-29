import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import type { FunctionComponent } from 'react'

import { down, leave, openPage, pass, says, setStage, stage } from './fake-page.ts'

await setStage([], '/login', /\/(AuthForm|Turnstile|OAuthPage|human|NoticeDialog|Button)\.tsx$|\/user-modal\/parts\.tsx$/)

type Props = Record<string, unknown>
type FakeNode = Record<string, unknown>
let nodes: FakeNode[] = []
const page = document as unknown as { createElement: (name: string) => FakeNode }
const make = page.createElement
page.createElement = (name) => {
  const node = make(name)
  nodes.push(node)
  return node
}
Object.assign(globalThis, { HTMLButtonElement: class {} })

const { createElement, useEffect } = await import('react')
const { flushSync } = await import('react-dom')
const auth = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')
const { turnstileConfigAtom } = await import('../src/shared-components/Turnstile.tsx')
const { AuthForm } = await import('../src/shared-components/AuthForm.tsx')
const { OAuthPage } = await import('../src/app/auth/OAuthPage.tsx')
const { useHumanTokens } = await import('../src/app/board/human.tsx')

const SETTING = '/api/config/turnstile'
const MISSING = 'human check missing. try again'
const ON = () => says(200, { enabled: true, siteKey: 'k' })
const OFF = () => says(200, { enabled: false, siteKey: null })
const HANGS = 'hangs'
type Setting = (() => Response) | typeof HANGS

let settings: Setting[] = []
let sent: { path: string; token: unknown }[] = []
let free = false
let passes = 0
let silentCheck = false
const composer: { take: () => Promise<string | undefined> } = { take: async () => undefined }

const plain = globalThis.fetch
globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const path = String(input)
  if (path === SETTING) {
    const now = settings.length > 1 ? settings.shift()! : settings[0]!
    if (now !== HANGS) return plain(input, init).then(() => now())
    void plain(input, init)
    return new Promise((_, stop) => init?.signal?.addEventListener('abort', () => stop(init.signal!.reason)))
  }
  if (init?.method === 'POST' && /\/(login|signup)$/.test(path)) {
    const { turnstile_token: token } = JSON.parse(String(init.body)) as { turnstile_token?: string }
    sent.push({ path, token: token ?? null })
    return token || store.get(turnstileConfigAtom)?.enabled === false ? says(200, { id: '1', name: 'ann' }) : says(403, { error: MISSING, code: 'turnstile_failed' })
  }
  return plain(input, init)
}) as typeof fetch
stage.answer = (path) => {
  if (path.startsWith('/api/names/')) return says(200, { free })
  if (path === '/api/oauth/signup') return says(200, { provider: 'github', suggested: 'ann' })
  return says(200, {})
}

let done = 0
const Form: FunctionComponent = () => createElement(AuthForm, { onDone: () => void (done += 1) })

const Post: FunctionComponent = () => {
  const human = useHumanTokens('reply-turnstile', true, true)
  useEffect(() => void (composer.take = human.take))
  return human.widget
}

const propsOf = (node: FakeNode) => node[Object.keys(node).find((key) => key.startsWith('__reactProps$')) ?? ''] as Props | undefined
const find = (is: (props: Props) => boolean): Props => {
  const props = nodes.map(propsOf).filter((one) => !!one && is(one)).at(-1)
  assert.ok(props)
  return props
}
const run = (props: Props, what: string, event: object = {}) => flushSync(() => (props[what] as (event: object) => void)({ preventDefault: () => undefined, ...event }))
const type = (id: string, value: string) => run(find((props) => props.id === id), 'onChange', { target: { value } })
const button = (id: string) => find((props) => props.id === id)
const asked = () => stage.asks.filter((ask) => ask.path === SETTING).length
const open = async (what: FunctionComponent, at = '/login') => {
  await openPage(at, { '/login': what, '/oauth': what })
}
const press = async (id: string) => {
  assert.equal(button(id).disabled, false)
  run(find((props) => !!props.onSubmit), 'onSubmit')
  await pass(50)
}
const words = async () => {
  type('auth-name', 'ann')
  type('auth-password', 'teapot42!')
  await pass(1_000)
}
const outcome = (wait: Promise<string | undefined>) => {
  const state: { said: string } = { said: 'waits' }
  wait.then(
    (token) => (state.said = `sent ${token}`),
    (err: Error) => (state.said = err.message)
  )
  return state
}

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
  mock.method(Math, 'random', () => 0)
  nodes = []
  sent = []
  done = 0
  stage.asks.length = 0
  free = false
  silentCheck = false
  store.set(turnstileConfigAtom, undefined)
  store.set(auth.meAtom, null)
  auth.clearAuthError()
  const give = (options: Props) => {
    if (!silentCheck) setTimeout(() => (options.callback as (token: string) => void)(`pass ${(passes += 1)}`), 300)
  }
  const drawn = new Map<string, Props>()
  Object.assign(globalThis, {
    turnstile: {
      render: (_: unknown, options: Props) => {
        const id = `w${drawn.size}`
        drawn.set(id, options)
        give(options)
        return id
      },
      reset: (id: string) => give(drawn.get(id)!),
      remove: () => undefined
    }
  })
})
afterEach(async () => {
  leave()
  await pass(61_000)
  mock.timers.reset()
  mock.restoreAll()
})

for (const [what, path, isFree] of [['log in', '/api/login', false], ['sign up', '/api/signup', true]] as const) {
  test(`${what}: a refused ask for the setting is asked again, and the form goes with a pass`, async () => {
    free = isFree
    settings = [down, ON]
    await open(Form)
    assert.equal(asked(), 1)
    await words()
    assert.equal(asked(), 2)
    await press('auth-submit')
    assert.deepEqual(sent.map((one) => [one.path, String(one.token).startsWith('pass ')]), [[path, true]])
    assert.equal(store.get(auth.authErrorAtom), '')
    assert.equal(store.get(auth.meAtom), 'ann')
    assert.equal(done, 1)
  })
}

test('an answer that cannot be read counts as no answer', async () => {
  settings = [() => new Response('<html></html>', { status: 200 }), ON]
  await open(Form)
  assert.equal(store.get(turnstileConfigAtom)?.enabled, undefined)
  await words()
  await press('auth-submit')
  assert.deepEqual(sent.map((one) => String(one.token).startsWith('pass ')), [true])
})

test('a press while the setting is unknown asks at once, waits for the check and then goes', async () => {
  settings = [down, down, down, down, ON]
  await open(Form)
  await words()
  await pass(1_500)
  assert.equal(asked(), 4)
  await press('auth-submit')
  assert.equal(asked(), 5)
  assert.deepEqual(sent, [])
  assert.equal(button('auth-submit').disabled, true)
  await pass(400)
  assert.deepEqual(sent.map((one) => String(one.token).startsWith('pass ')), [true])
})

test('a press says so when the setting cannot be had, keeps the words, and works once it can', async () => {
  settings = [down]
  await open(Form)
  await words()
  await press('auth-submit')
  assert.equal(store.get(auth.authErrorAtom), 'down')
  assert.equal(find((props) => props.id === 'auth-name').value, 'ann')
  assert.equal(find((props) => props.id === 'auth-password').value, 'teapot42!')
  auth.clearAuthError()
  await pass(50)
  await press('auth-submit')
  assert.equal(store.get(auth.authErrorAtom), 'down')
  assert.deepEqual(sent, [])
  settings = [ON]
  auth.clearAuthError()
  await press('auth-submit')
  await pass(400)
  assert.equal(sent.length, 1)
  assert.equal(store.get(auth.meAtom), 'ann')
})

test('a press never waits for good on an ask nobody answers', async () => {
  settings = [HANGS]
  await open(Form)
  await words()
  await press('auth-submit')
  assert.equal(button('auth-submit').disabled, true)
  await pass(31_000)
  assert.notEqual(store.get(auth.authErrorAtom), '')
  assert.equal(button('auth-submit').disabled, false)
  assert.deepEqual(sent, [])
})

test('a press waiting for a check that never answers ends without sending', async () => {
  silentCheck = true
  settings = [down, down, down, down, ON]
  await open(Form)
  await words()
  await pass(1_500)
  await press('auth-submit')
  assert.equal(button('auth-submit')['aria-busy'], true)
  await pass(31_000)
  assert.equal(button('auth-submit')['aria-busy'], false)
  assert.deepEqual(sent, [])
})

test('words changed or a form closed while a press waits send nothing', async () => {
  settings = [HANGS]
  await open(Form)
  await words()
  await press('auth-submit')
  type('auth-password', 'kettle42!')
  await pass(100)
  assert.equal(button('auth-submit')['aria-busy'], false)
  await press('auth-submit')
  leave()
  await pass(60_000)
  assert.deepEqual(sent, [])
  assert.equal(store.get(auth.authErrorAtom), '')
})

test('nobody asks for the setting once the form is closed', async () => {
  settings = [down]
  await open(Form)
  await pass(500)
  leave()
  const before = asked()
  await pass(120_000)
  assert.equal(asked(), before)
})

test('a server without a key takes the form with no pass, also when the first ask was refused', async () => {
  for (const answers of [[OFF], [down, OFF]]) {
    sent = []
    settings = answers
    store.set(turnstileConfigAtom, undefined)
    store.set(auth.meAtom, null)
    await open(Form)
    await words()
    await press('auth-submit')
    assert.deepEqual(sent, [{ path: '/api/login', token: null }])
    leave()
  }
})

test('picking a name waits for the setting, and says so when it cannot be had', async () => {
  free = true
  settings = [down]
  await open(OAuthPage, '/oauth?pick=1')
  await pass(1_000)
  await press('oauth-submit')
  assert.deepEqual(sent, [])
  assert.ok(nodes.some((node) => propsOf(node)?.children === 'down'))
  assert.equal(find((props) => props.id === 'oauth-name').value, 'ann')
  settings = [ON]
  await press('oauth-submit')
  await pass(400)
  assert.deepEqual(sent.map((one) => [one.path, String(one.token).startsWith('pass ')]), [['/api/oauth/signup', true]])
})

test('a comment or thread without an account waits for the setting and goes with a pass', async () => {
  settings = [down, ON]
  await open(Post)
  const post = outcome(composer.take())
  await pass(1_000)
  assert.match(post.said, /^sent pass /)
})

test('a comment says so when the setting cannot be had, and the next press asks again', async () => {
  settings = [down]
  await open(Post)
  await pass(1_000)
  const first = outcome(composer.take())
  await pass(50)
  assert.equal(first.said, 'down')
  settings = [ON]
  const second = outcome(composer.take())
  await pass(1_000)
  assert.match(second.said, /^sent pass /)
})

test('somebody who logs in while a comment waits is not held up by the setting, and logging out asks for a pass again', async () => {
  settings = [HANGS]
  await open(Post)
  const post = outcome(composer.take())
  await pass(100)
  assert.equal(post.said, 'waits')
  flushSync(() => store.set(auth.meAtom, 'ann'))
  await pass(100)
  assert.equal(post.said, 'sent undefined')
  settings = [ON]
  flushSync(() => store.set(auth.meAtom, null))
  const out = outcome(composer.take())
  await pass(100)
  assert.equal(out.said, 'waits')
  await pass(25_000)
  assert.match(out.said, /^sent pass /)
})
