import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import type { FunctionComponent, ReactNode } from 'react'

import type { Server } from '../src/infra/api.ts'
import { focus, hold, link, pass, release, says, see, setStage, settle, stage } from './fake-page.ts'

const KIDS = '({ children }) => children ?? null'
await setStage(
  [
    [/\/Button\.tsx$/, `export const Button = ${KIDS}; export const buttonClassName = () => ''`],
    [/\/Tooltip\.tsx$/, `export const Tooltip = ${KIDS}`],
    [/\/ExternalLink\.tsx$/, `export const ExternalLink = ${KIDS}`],
    [/\/UploadProgress\.tsx$/, `export const UploadProgress = ${KIDS}`],
    [/\/MobileSheet\.tsx$/, 'export const useSheetBack = () => () => undefined; export const SHEET_MS = 300']
  ],
  '/',
  /(MediaBox|BlurredPicture|PlainPicture|Avatar|GroupMark|GroupSquare|EmoteCard|EmoteComplete|Reactions|AttachViews|EmotesSection|PinSheet|BlockView|lead-thumb|KeptImage|still-image|board-picture)\.tsx$/
)

type Node = Record<string, unknown> & { nodeName: string; childNodes: Node[]; attributes: Record<string, string> }
type Answer = 'ok' | 'cut' | number

const page = document as unknown as { createElement: (name: string) => Node; createElementNS: (space: string, name: string) => Node }
const asks: { how: 'GET' | 'HEAD'; src: string; at: number }[] = []
let answerOf: (src: string) => Answer = () => 'ok'
let slow: (() => void)[] | null = null
let wait = 0
let writes = 0

const here = new Set<string>()
const load = (src: string, tell: (ok: boolean) => void) => {
  if (here.has(src)) return queueMicrotask(() => tell(true))
  asks.push({ how: 'GET', src, at: Date.now() })
  const answer = () => {
    if (answerOf(src) === 'ok') here.add(src)
    tell(here.has(src))
  }
  if (slow) slow.push(answer)
  else queueMicrotask(answer)
}
class Picture {
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  decoding = ''
  cut = false
  set src(src: string) {
    load(src, (ok) => void (this.cut || (ok ? this.onload?.() : this.onerror?.())))
  }
  removeAttribute() {
    this.cut = true
  }
}
Object.assign(globalThis, { Image: Picture })

const plain = page.createElement
const nodeOf = (name: string): Node => {
  const node = plain(name) as Node
  const put = (child: Node, before?: Node | null) => {
    const at = before ? node.childNodes.indexOf(before) : node.childNodes.length
    node.childNodes.splice(at, 0, child)
    return child
  }
  const props = () => node[Object.keys(node).find((key) => key.startsWith('__reactProps'))!] as { onLoad?: (e: object) => void; onError?: (e: object) => void }
  return Object.assign(node, {
    childNodes: [],
    attributes: {},
    offsetWidth: 300,
    offsetHeight: 200,
    getBoundingClientRect: () => ({ width: 300, height: 200 }),
    closest: () => null,
    getContext: () => null,
    appendChild: put,
    insertBefore: put,
    removeChild: (child: Node) => node.childNodes.splice(node.childNodes.indexOf(child), 1),
    setAttribute: (key: string, value: string) => {
      node.attributes[key] = value
      writes += 1
      if (name !== 'img' || key !== 'src') return
      node.drawn = false
      node.srcset = node.attributes.srcSet ?? ''
      const picked = node.attributes.srcSet?.split(' ')[0] ?? value
      node.currentSrc = `http://local${picked}`
      load(picked, (ok) => {
        if (node.attributes.src !== value) return
        node.drawn = ok
        props()[ok ? 'onLoad' : 'onError']?.({ currentTarget: node })
      })
    }
  })
}
page.createElement = nodeOf
page.createElementNS = (_, name) => nodeOf(name)

const { createElement, Profiler } = await import('react')
const { createRoot } = await import('react-dom/client')
const { flushSync } = await import('react-dom')
const { startEvents } = await import('../src/infra/events.ts')
const { meAtom, viewerUnsureAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')
const { MediaBox } = await import('../src/shared-components/MediaBox.tsx')
const { BlurredPicture } = await import('../src/shared-components/BlurredPicture.tsx')
const { Avatar } = await import('../src/shared-components/Avatar.tsx')
const { GroupMark } = await import('../src/shared-components/GroupMark.tsx')
const { GroupSquareFace } = await import('../src/shared-components/GroupSquare.tsx')

document.body = nodeOf('body') as unknown as HTMLElement
const host = nodeOf('div')
const root = createRoot(host as unknown as Element)
const show = async (srcs: readonly string[], onError?: (src: string) => void) => {
  flushSync(() => root.render(srcs.map((src, key) => createElement(MediaBox, { key, src, onError: onError && (() => onError(src)) }))))
  await settle()
}
const empty = async () => show([])
const under = (node: Node): Node[] => (node.childNodes ? [node, ...node.childNodes.flatMap(under)] : [])
const all = () => [...under(host), ...under(document.body as unknown as Node).slice(1)]
const broken = () => all().filter((node) => 'data-media-broken' in node.attributes).length
const boxes = () => all().flatMap((node) => node.attributes['data-media-box'] ?? [])
let made = 0
const srcOf = () => `/api/emotes/e${(made += 1)}`
const many = (n: number) => Array.from({ length: n }, srcOf)
const since = (before: number) => asks.length - before
const become = (name: string | null) => store.set(meAtom, name)

const lists: Record<string, object> = {}
stage.answer = (src) => {
  if (lists[src]) return says(200, lists[src])
  asks.push({ how: 'HEAD', src, at: Date.now() })
  const answer = answerOf(src)
  if (answer === 'cut') throw new TypeError('failed to fetch')
  return new Response(null, { status: answer === 'ok' ? 200 : answer, headers: wait ? { 'retry-after': `${wait}` } : {} })
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
startEvents()
link(true)

beforeEach(() => {
  asks.length = 0
  answerOf = () => 'ok'
  slow = null
  wait = 0
  stage.line = null
  store.set(viewerUnsureAtom, false)
  become('ann')
})
afterEach(async () => {
  await see('visible')
  await empty()
  const before = asks.length
  await pass(120_000)
  focus()
  await pass(3_000)
  assert.equal(since(before), 0, 'nothing is asked for pictures that left')
})

for (const answer of [503, 429, 'cut'] as const)
  test(`a picture whose first answer is ${answer} is there after a few seconds`, async () => {
    const src = srcOf()
    answerOf = () => answer
    await show([src])
    assert.equal(broken(), 1)
    answerOf = () => 'ok'
    await pass(3_000)
    assert.equal(broken(), 0)
    assert.deepEqual(boxes(), ['ok'])
    const before = asks.length
    await pass(120_000)
    focus()
    link(true)
    await pass(3_000)
    assert.equal(since(before), 0)
  })

test('a picture that always fails is asked for a few times, then once for every return', async () => {
  answerOf = () => 500
  await show([srcOf()])
  await pass(600_000)
  assert.equal(asks.length, 9)
  const quiet = asks.length
  await pass(600_000)
  assert.equal(since(quiet), 0)
  for (let i = 1; i <= 3; i++) {
    focus()
    focus()
    await pass(600_000)
    assert.equal(since(quiet), i)
  }
  assert.equal(broken(), 1)
})

test('a file that is there but is no picture stops too', async () => {
  answerOf = () => 'ok'
  const real = answerOf
  const src = srcOf()
  const head = stage.answer
  answerOf = () => 415
  stage.answer = () => {
    asks.push({ how: 'HEAD', src, at: Date.now() })
    return new Response(null)
  }
  await show([src])
  await pass(600_000)
  assert.equal(asks.length, 17)
  stage.answer = head
  answerOf = real
})

test('a deleted picture is asked for once more and never again', async () => {
  answerOf = () => 404
  const told: string[] = []
  const src = srcOf()
  await show([src], (one) => void told.push(one))
  await pass(600_000)
  focus()
  await pass(5_000)
  assert.equal(asks.length, 2)
  assert.deepEqual(told, [src, src], 'the row looks again why it is gone')
  assert.equal(broken(), 1)
})

test('80 pictures and a server that is down for five minutes: one is asked at a time, and all come back', async () => {
  answerOf = () => 503
  await show(many(80))
  assert.equal(asks.length, 80)
  await pass(300_000)
  const more = asks.slice(80)
  assert.ok(more.every(({ how }) => how === 'HEAD'))
  assert.ok(more.length >= 8 && more.length <= 20, `${more.length} asks in five minutes`)
  assert.equal(broken(), 80)
  answerOf = () => 'ok'
  const before = asks.length
  await pass(50_000)
  assert.equal(broken(), 0)
  const again = asks.slice(before)
  assert.equal(again.filter(({ how }) => how === 'GET').length, 80)
  assert.ok(again.length <= 101, `${again.length} asks`)
})

test('80 deleted pictures cost two more asks each at most', async () => {
  answerOf = () => 404
  await show(many(80))
  await pass(600_000)
  assert.ok(since(80) <= 160, `${since(80)} asks`)
  assert.equal(broken(), 80)
})

test('one address in many boxes is asked for once', async () => {
  const src = srcOf()
  answerOf = () => 503
  await show(Array(30).fill(src))
  answerOf = () => 'ok'
  const before = asks.length
  await pass(3_000)
  assert.equal(broken(), 0)
  assert.deepEqual(asks.slice(before).map(({ how }) => how), ['HEAD', 'GET'])
})

test('a picture that always fails does not keep another one waiting', async () => {
  const [bad, good] = many(2) as [string, string]
  answerOf = (src) => (src === bad ? 502 : 'ok')
  await show([bad])
  await pass(40_000)
  answerOf = () => 503
  await show([bad, good])
  assert.equal(broken(), 2)
  answerOf = (src) => (src === bad ? 502 : 'ok')
  await pass(5_000)
  assert.equal(broken(), 1)
})

test('the mark stays drawn between the tries', async () => {
  answerOf = () => 503
  await show([srcOf()])
  const mark = all().find((node) => 'data-media-broken' in node.attributes)
  for (let i = 0; i < 200; i++) {
    await pass(100)
    assert.equal(all().find((node) => 'data-media-broken' in node.attributes), mark)
  }
})

test('a returning tab and a returning link ask at once, a hidden tab not at all', async () => {
  for (const [what, back] of Object.entries({ focus, linkBack: () => (link(false), link(true)), tabBack: async () => (await see('hidden'), await see('visible')) })) {
    answerOf = () => 503
    await show([srcOf()])
    await pass(100_000)
    answerOf = () => 'ok'
    await back()
    await pass(2_100)
    assert.equal(broken(), 0, what)
  }
  answerOf = () => 503
  await show([srcOf()])
  await see('hidden')
  const before = asks.length
  await pass(300_000)
  assert.equal(since(before), 0)
  answerOf = () => 'ok'
  await see('visible')
  await pass(2_100)
  assert.equal(broken(), 0)
})

test('a server that says how long to wait is not asked sooner', async () => {
  answerOf = () => 429
  wait = 20
  await show([srcOf()])
  await pass(1_000)
  const before = asks.length
  assert.equal(before, 2)
  focus()
  await pass(18_000)
  assert.equal(since(before), 0)
})

for (const late of ['the check', 'the picture'] as const)
  test(`signing out while ${late} is out asks for nothing more and shows nothing`, async () => {
    const src = srcOf()
    answerOf = () => 503
    await show([src])
    answerOf = () => 'ok'
    const held = late === 'the check' ? hold() : (slow = [])
    await pass(1_000)
    assert.equal(held.length, 1)
    const before = asks.length
    become(null)
    slow = null
    await release(held)
    become('bob')
    await pass(300_000)
    focus()
    link(true)
    await pass(5_000)
    assert.equal(since(before), 0)
    assert.equal(broken(), 1)
  })

test('a visitor whose name comes late keeps waiting for the picture', async () => {
  become(null)
  answerOf = () => 503
  await show([srcOf()])
  become('ann')
  answerOf = () => 'ok'
  await pass(3_000)
  assert.equal(broken(), 0)
})

test('while it is unsure who is here nothing is asked', async () => {
  answerOf = () => 503
  await show([srcOf()])
  store.set(viewerUnsureAtom, true)
  answerOf = () => 'ok'
  const before = asks.length
  await pass(120_000)
  focus()
  await pass(3_000)
  assert.equal(since(before), 0)
  store.set(viewerUnsureAtom, false)
  await pass(3_000)
  assert.equal(broken(), 0)
})

test('sealed, picked and foreign addresses are never asked for again', async () => {
  answerOf = () => 503
  await show(['blob:http://local/1', 'data:image/png;base64,x', 'https://other.example/a.png', '//other.example/a.png'])
  assert.equal(broken(), 4)
  const before = asks.length
  await pass(300_000)
  focus()
  await pass(3_000)
  assert.equal(since(before), 0)
})

test('the blurred copy behind a video comes back with its picture', async () => {
  const src = srcOf()
  answerOf = () => 503
  flushSync(() => root.render([createElement(BlurredPicture, { key: 'a', name: 'v', version: null, src }), createElement(MediaBox, { key: 'b', src })]))
  await settle()
  const drawn = () => all().filter((node) => node.nodeName === 'IMG').length
  assert.equal(drawn(), 0)
  answerOf = () => 'ok'
  await pass(3_000)
  assert.equal(drawn(), 2)
})

const draw = async (...kids: ReactNode[]) => {
  flushSync(() => root.render(kids))
  await settle()
}
const face = (name: string, version = 1, key: string | number = name) => createElement(Avatar, { key, name, version })
const faces = (n: number) => Array.from({ length: n }, () => `f${(made += 1)}`)
const images = () => all().filter((node) => node.nodeName === 'IMG')
const whole = () => images().filter((node) => node.drawn).length
const club = (name: string) => ({ name, slug: name, title: name, tag: null, color: '#336699', icon: 3, banner: 5, members: 2, public: true }) as unknown as Server

for (const answer of [503, 429, 'cut'] as const)
  test(`a face, a group icon and a banner whose first answer is ${answer} are there after a few seconds`, async () => {
    const [name, group] = faces(2) as [string, string]
    answerOf = () => answer
    await draw(face(name), createElement(GroupMark, { key: 'mark', name: `${group}a`, color: '#336699', icon: 3 }), createElement(GroupSquareFace, { key: 'square', server: club(group) }))
    assert.equal(images().length, 4)
    assert.equal(whole(), 0)
    answerOf = () => 'ok'
    const before = asks.length
    await pass(4_000)
    assert.equal(whole(), 4)
    const asked = asks.slice(before).filter(({ how }) => how === 'GET').map(({ src }) => src)
    assert.deepEqual(asked.sort(), [`/api/users/${name}/avatar?v=1`, `/api/groups/${group}a/icon?v=3`, `/api/groups/${group}/icon?v=3`, `/api/groups/${group}/banner?v=5&sq=320`].sort())
  })

test('one face in 200 places is asked for once', async () => {
  const [name] = faces(1) as [string]
  answerOf = () => 503
  await draw(...Array.from({ length: 200 }, (_, key) => face(name, 1, key)))
  answerOf = () => 'ok'
  const before = asks.length
  await pass(3_000)
  assert.equal(whole(), 200)
  assert.deepEqual(asks.slice(before).map(({ how }) => how), ['HEAD', 'GET'])
})

test('a broken face is left as it is until its picture is there', async () => {
  answerOf = () => 503
  await draw(face(faces(1)[0]!))
  const [img] = images()
  const before = writes
  await pass(60_000)
  assert.equal(images()[0], img)
  assert.equal(writes, before)
})

async function costOf(...kids: ReactNode[]) {
  const real = { timer: globalThis.setTimeout, window: globalThis.addEventListener, page: document.addEventListener }
  let started = 0
  let draws = 0
  const count = <T extends (...all: never[]) => unknown>(call: T) => ((...all: Parameters<T>) => ((started += 1), call(...all))) as unknown as T
  Object.assign(globalThis, { setTimeout: count(real.timer), addEventListener: count(real.window.bind(globalThis)) })
  document.addEventListener = count(real.page.bind(document))
  await draw(createElement(Profiler, { key: 'all', id: 'all', onRender: () => void (draws += 1) }, kids))
  Object.assign(globalThis, { setTimeout: real.timer, addEventListener: real.window })
  document.addEventListener = real.page
  return { started, draws }
}

test('500 healthy faces start no timer, listen to nothing and are drawn once', async () => {
  assert.deepEqual(await costOf(faces(500).map((name) => face(name))), { started: 0, draws: 1 })
  assert.equal(whole(), 500)
})

test('a face that was removed is looked for once, however often its row comes back', async () => {
  const [name] = faces(1) as [string]
  answerOf = () => 404
  for (let i = 0; i < 20; i++) {
    await draw(face(name))
    await pass(5_000)
    await empty()
  }
  assert.equal(asks.filter(({ how }) => how === 'HEAD').length, 1)
})

test('a face that was changed meanwhile never comes back as the old one', async () => {
  const [name] = faces(1) as [string]
  answerOf = () => 503
  await draw(face(name, 1))
  answerOf = () => 'ok'
  const held = hold()
  await pass(1_000)
  assert.equal(held.length, 1)
  await draw(face(name, 2))
  const [img] = images()
  await release(held)
  await pass(120_000)
  assert.deepEqual(images(), [img])
  assert.equal(img!.attributes.src, `/api/users/${name}/avatar?v=2`)
  assert.equal(asks.filter(({ how, src }) => how === 'GET' && src.endsWith('v=1')).length, 1)
})

const gets = (from: number) => asks.slice(from).filter(({ how }) => how === 'GET').map(({ src }) => src)
const LEAVES: Record<string, () => void> = {
  'a log out': () => become(null),
  'a log out and a login': () => (become(null), become('bob')),
  'another account in another tab': () => {
    store.set(viewerUnsureAtom, true)
    become(undefined)
    store.set(viewerUnsureAtom, false)
    become('bob')
  }
}

for (const [what, leave] of Object.entries(LEAVES))
  test(`400 faces lost before ${what} come back after it, each asked for once, and a server that is down hears one question at a time`, async () => {
    answerOf = () => 503
    await draw(...faces(400).map((name) => face(name)))
    await pass(20_000)
    const left = asks.length
    leave()
    await pass(60_000)
    const more = asks.slice(left)
    assert.ok(more.length >= 1 && more.length <= 6, `${more.length} asks in a minute`)
    assert.ok(more.every(({ how }, i) => how === 'HEAD' && (i === 0 || more[i - 1]!.at < more[i]!.at)))
    answerOf = () => 'ok'
    const well = asks.length
    await pass(50_000)
    assert.equal(whole(), 400)
    assert.equal(gets(well).length, 400)
    assert.equal(new Set(gets(well)).size, 400)
  })

for (const late of ['the check', 'the picture'] as const)
  test(`changing the account while ${late} of a face is out brings the face back, asked for once`, async () => {
    const [name] = faces(1) as [string]
    answerOf = () => 503
    await draw(face(name))
    answerOf = () => 'ok'
    const before = asks.length
    const held = late === 'the check' ? hold() : (slow = [])
    await pass(1_000)
    assert.equal(held.length, 1)
    become(null)
    slow = null
    await release(held)
    become('bob')
    await pass(30_000)
    assert.equal(whole(), 1)
    assert.deepEqual(gets(before), [`/api/users/${name}/avatar?v=1`])
  })

test('after a log out nothing is asked while it is unsure who is here, then the face comes back', async () => {
  answerOf = () => 503
  await draw(face(faces(1)[0]!))
  store.set(viewerUnsureAtom, true)
  become(null)
  answerOf = () => 'ok'
  const before = asks.length
  await pass(120_000)
  focus()
  await pass(3_000)
  assert.equal(since(before), 0)
  store.set(viewerUnsureAtom, false)
  await pass(3_000)
  assert.equal(whole(), 1)
})

test('after a log out a server that said how long to wait is still not asked sooner', async () => {
  answerOf = () => 429
  wait = 20
  await draw(face(faces(1)[0]!))
  await pass(1_000)
  const before = asks.length
  become(null)
  await pass(18_000)
  assert.equal(since(before), 0)
  answerOf = () => 'ok'
  await pass(5_000)
  assert.equal(whole(), 1)
})

test('a face that is gone is looked for once by each account at most', async () => {
  answerOf = () => 404
  await draw(face(faces(1)[0]!))
  const looks = () => asks.filter(({ how }) => how === 'HEAD').length
  for (const [i, name] of ['ann', null, 'bob', null].entries()) {
    become(name)
    await pass(60_000)
    focus()
    await pass(5_000)
    assert.ok(looks() >= 1 && looks() <= i + 1, `${looks()} looks by ${i + 1} viewers`)
  }
})

test('a face that was given up is asked for once more after a log out', async () => {
  answerOf = () => 503
  await draw(face(faces(1)[0]!))
  await pass(600_000)
  const quiet = asks.length
  await pass(600_000)
  assert.equal(since(quiet), 0)
  become(null)
  await pass(600_000)
  assert.equal(since(quiet), 1)
  answerOf = () => 'ok'
  become('bob')
  become(null)
  await pass(5_000)
  assert.equal(whole(), 1)
})

test('a log out leaves a lost emote alone and brings the face beside it back', async () => {
  const src = srcOf()
  answerOf = () => 503
  await draw(createElement(MediaBox, { key: 'emote', src }), face(faces(1)[0]!))
  become(null)
  const before = asks.length
  answerOf = () => 'ok'
  await pass(60_000)
  focus()
  await pass(5_000)
  assert.equal(broken(), 1)
  assert.equal(whole(), 1)
  assert.ok(asks.slice(before).every((ask) => ask.src !== src))
})

test('one address in a private and a public place: after a log out only the public one comes back', async () => {
  const { PlainPicture } = await import('../src/shared-components/PlainPicture.tsx')
  const src = srcOf()
  answerOf = () => 503
  await draw(createElement(MediaBox, { key: 'private', src }), createElement(PlainPicture, { key: 'public', src }))
  become(null)
  answerOf = () => 'ok'
  await pass(5_000)
  assert.equal(broken(), 1)
  assert.equal(whole(), 1)
})

const { keepLoaded, wasLoaded } = await import('../src/infra/media-cache.ts')

for (const [how, next] of [['a log out', null], ['another account', 'bob'], ['an ask who is here', undefined]] as const)
  test(`the store of shown pictures is emptied by ${how}`, async () => {
    const [first, second] = [srcOf(), srcOf()]
    await show([first])
    keepLoaded(second)
    assert.deepEqual([wasLoaded(first), wasLoaded(second)], [true, true])
    store.set(meAtom, next)
    await settle()
    assert.deepEqual([wasLoaded(first), wasLoaded(second)], [false, false])
    assert.deepEqual(boxes(), ['ok'])
  })

test('the store of shown pictures stays full through a log in and a new name', async () => {
  const { nameChanged } = await import('../src/infra/atoms/auth-atoms.ts')
  const usual = stage.answer
  become(null)
  const src = srcOf()
  await show([src])
  become('ann')
  await settle()
  assert.equal(wasLoaded(src), true)
  stage.answer = (path, search) => (path === '/api/me' ? says(200, { id: 'id-1', name: 'anna' }) : usual(path, search))
  await nameChanged('anna')
  await settle()
  stage.answer = usual
  assert.equal(store.get(meAtom), 'anna')
  assert.equal(wasLoaded(src), true)
})

test('a picture that comes after the account changed is shown and not put in the store', async () => {
  const [before, after] = [srcOf(), srcOf()]
  const held: (() => void)[] = (slow = [])
  await show([before])
  become(null)
  become('bob')
  slow = null
  for (const answer of held) answer()
  await settle()
  assert.deepEqual(boxes(), ['ok'])
  assert.equal(wasLoaded(before), false)
  await show([after])
  assert.equal(wasLoaded(after), true)
})

test('a lost picture that comes back after the account changed is not put in the store', async () => {
  const src = srcOf()
  answerOf = () => 503
  await show([src])
  answerOf = () => 'ok'
  const held: (() => void)[] = (slow = [])
  await pass(1_000)
  assert.equal(held.length, 1)
  become(null)
  slow = null
  for (const answer of held) answer()
  await settle()
  assert.equal(wasLoaded(src), false)
})

test('the face of who logs in after a loss is asked for as usual', async () => {
  answerOf = () => 503
  await draw(face(faces(1)[0]!))
  become(null)
  become('bob')
  await draw(face(faces(1)[0]!))
  answerOf = () => 'ok'
  await pass(3_000)
  assert.equal(whole(), 1)
})

test('what stands in for a lost banner leaves when the banner is there', async () => {
  const { PlainPicture } = await import('../src/shared-components/PlainPicture.tsx')
  answerOf = () => 503
  await draw(createElement(PlainPicture, { key: 'a', src: srcOf(), instead: createElement('b') }))
  const drawn = () => all().slice(1).map((node) => node.nodeName)
  assert.deepEqual(drawn(), ['B'])
  answerOf = () => 'ok'
  await pass(3_000)
  assert.deepEqual(drawn(), ['IMG'])
  assert.equal(whole(), 1)
})

const { blankBlock, fileSrc } = await import('../src/infra/about-blocks.ts')
const { emoteSrc, loadMyEmotes } = await import('../src/infra/emotes.ts')
const { pictureSrc } = await import('../src/infra/chat-video.ts')
const { EmoteCard, EmotePicture } = await import('../src/shared-components/EmoteCard.tsx')
const { useEmoteComplete } = await import('../src/shared-components/EmoteComplete.tsx')
const { ReactionChips } = await import('../src/shared-components/Reactions.tsx')
const { EmotesView } = await import('../src/shared-components/AttachViews.tsx')
const { EmotesSection } = await import('../src/app/explore/EmotesSection.tsx')
const { PinSheet } = await import('../src/app/explore/PinSheet.tsx')
const { BlockView } = await import('../src/shared-components/about/BlockView.tsx')
const { useEffect } = await import('react')

const none = () => undefined
const uuids = (n: number) => Array.from({ length: n }, () => `00000000-0000-4000-8000-${String((made += 1)).padStart(12, '0')}`)
const emotesOf = (ids: readonly string[]) => ids.map((id, i) => ({ id, name: `face${i}`, group: 'club', by: 'bob', at: 1, badge: null }))
const Typing: FunctionComponent = () => {
  const { list, setCaret } = useEmoteComplete({ value: ':fa', onChange: none, input: { current: null } })
  useEffect(() => setCaret(3), [setCaret])
  return list
}
const reactionsOf = (ids: readonly string[]) => createElement(ReactionChips, { key: 'chips', reactions: ids.map((emoji) => ({ emoji, count: 1, who: ['bob'] })), me: 'ann' })
const pins = (ids: readonly string[], open = true) => {
  lists['/api/groups/club/channels/general/pins'] = { pins: [{ id: '1-0', from: 'bob', text: 'look', at: 1, images: ids, groups: [], verified: true, avatar: null }] }
  return createElement(PinSheet, { key: 'pins', server: 'club', channel: 'general', open, place: { current: null } as never, onOpenChange: none, canPin: false, onUnpin: none })
}
const aboutPicture = (file: number) => createElement(BlockView, { key: 'about', b: blankBlock('image', { file, title: 'a hill' }), name: 'ann', meta: { avatar: null, socials: { links: [] } } as never })
const PLACES: Record<string, { ids?: () => string[]; src?: (id: string) => string; draw: (ids: string[]) => ReactNode }> = {
  'the picker': { draw: () => createElement(EmotesView, { key: 'picker', id: 'a', composer: { current: null }, onBack: none, onDone: none }) },
  'the list while typing': { draw: () => createElement(Typing, { key: 'typing' }) },
  'the emote card': { draw: (ids) => ids.map((id) => createElement(EmoteCard, { key: id, id, name: 'face', info: undefined })) },
  'the reactions of a line': { draw: reactionsOf },
  "a group's emote settings": { draw: () => createElement(EmotesSection, { key: 'section', server: 'club', run: none as never }) },
  'the pins on a phone': { src: pictureSrc, draw: (ids) => pins(ids) },
  'an about page': { ids: () => [`${(made += 1)}`], src: (id) => fileSrc('ann', Number(id)), draw: ([id]) => aboutPicture(Number(id)) }
}
const drawnIn = async (place: keyof typeof PLACES) => {
  const { ids = () => uuids(3), src = emoteSrc, draw: draws } = PLACES[place]!
  const shown = ids()
  const emotes = emotesOf(shown)
  lists['/api/emotes'] = { emotes }
  lists['/api/emotes/mine'] = { emotes, group: 'club', sections: [{ group: 'club', badge: null, emotes }] }
  lists['/api/groups/club/emotes'] = { emotes, max: 50, manage: false }
  await loadMyEmotes()
  await draw(draws(shown))
  await pass(50)
  return shown.map(src).sort()
}

for (const place of Object.keys(PLACES))
  test(`a picture that failed once is there a few seconds later: ${place}`, async () => {
    answerOf = () => 503
    const srcs = await drawnIn(place)
    assert.equal(images().length, srcs.length)
    assert.equal(whole(), 0)
    answerOf = () => 'ok'
    const before = asks.length
    await pass(4_000)
    assert.equal(whole(), srcs.length)
    assert.deepEqual(gets(before).sort(), srcs)
  })

for (const place of Object.keys(PLACES))
  test(`a picture that is gone is looked for once: ${place}`, async () => {
    answerOf = () => 404
    const srcs = await drawnIn(place)
    await pass(600_000)
    focus()
    await pass(5_000)
    assert.deepEqual(asks.filter(({ how }) => how === 'HEAD').map(({ src }) => src).sort(), srcs)
    assert.equal(images().length, srcs.length)
  })

for (const place of Object.keys(PLACES).filter((one) => one !== 'an about page'))
  test(`a log out while a lost picture is asked for ends its wait: ${place}`, async () => {
    answerOf = () => 503
    const srcs = await drawnIn(place)
    answerOf = () => 'ok'
    slow = []
    await pass(1_000)
    const [held, before] = [slow, asks.length]
    assert.equal(held.length, srcs.length)
    become(null)
    slow = null
    await release(held)
    become('bob')
    await pass(120_000)
    focus()
    await pass(5_000)
    assert.deepEqual(asks.slice(before).filter(({ src }) => srcs.includes(src)), [])
  })

for (const [what, leave] of Object.entries(LEAVES))
  test(`the picture of an about page lost before ${what} comes back after it in the box it was lost in, asked for once`, async () => {
    answerOf = () => 503
    const srcs = await drawnIn('an about page')
    images()[0]!.getBoundingClientRect = () => ({ width: 300, height: 200 })
    await pass(3_000)
    const left = asks.length
    leave()
    await pass(4_000)
    assert.ok(asks.slice(left).every(({ how }) => how === 'HEAD'))
    assert.equal(whole(), 0)
    answerOf = () => 'ok'
    const well = asks.length
    await pass(20_000)
    assert.equal(whole(), 1)
    assert.deepEqual(gets(well), srcs)
    assert.equal(Number((images()[0]!.style as Record<string, unknown>).aspectRatio), 1.5)
  })

for (const late of ['the check', 'the picture'] as const)
  test(`changing the account while ${late} of an about page is out brings the picture back, asked for once`, async () => {
    answerOf = () => 503
    const srcs = await drawnIn('an about page')
    answerOf = () => 'ok'
    const before = asks.length
    const held = late === 'the check' ? hold() : (slow = [])
    await pass(1_000)
    assert.equal(held.length, 1)
    become(null)
    slow = null
    await release(held)
    become('bob')
    await pass(30_000)
    assert.equal(whole(), 1)
    assert.deepEqual(gets(before), srcs)
  })

test('after a log out no picture of an about page is asked for while it is unsure who is here, then it comes back', async () => {
  answerOf = () => 503
  await drawnIn('an about page')
  store.set(viewerUnsureAtom, true)
  become(null)
  answerOf = () => 'ok'
  const before = asks.length
  await pass(120_000)
  focus()
  await pass(3_000)
  assert.equal(since(before), 0)
  store.set(viewerUnsureAtom, false)
  await pass(3_000)
  assert.equal(whole(), 1)
})

test('500 healthy emotes start no timer, listen to nothing and are drawn once, and once more for their size', async () => {
  const [small, large] = [uuids(500), uuids(500)]
  lists['/api/emotes'] = { emotes: emotesOf(small) }
  await draw(reactionsOf(small))
  await pass(50)
  await empty()
  assert.deepEqual(await costOf(reactionsOf(small)), { started: 0, draws: 1 })
  assert.equal(whole(), 500)
  await empty()
  assert.deepEqual(await costOf(large.map((id) => createElement(EmotePicture, { key: id, id, lazy: true }))), { started: 0, draws: 2 })
  assert.equal(whole(), 500)
})

test('one lost emote in a reaction, on its card and in the picker is asked for once', async () => {
  const ids = uuids(1)
  lists['/api/emotes'] = { emotes: emotesOf(ids) }
  answerOf = () => 503
  await draw(reactionsOf(ids), createElement(EmoteCard, { key: 'card', id: ids[0]!, name: 'face', info: undefined }), createElement(EmotePicture, { key: 'cell', id: ids[0]!, lazy: true }))
  await pass(50)
  answerOf = () => 'ok'
  const before = asks.length
  await pass(4_000)
  assert.equal(whole(), 3)
  assert.deepEqual(asks.slice(before).map(({ how }) => how), ['HEAD', 'GET'])
})

test('pins that were closed ask for none of their lost pictures', async () => {
  const ids = uuids(3)
  answerOf = () => 503
  await draw(pins(ids))
  assert.equal(images().length, 3)
  await draw(pins(ids, false))
  await pass(500)
  const before = asks.length
  await pass(120_000)
  focus()
  await pass(5_000)
  assert.equal(images().length, 0)
  assert.equal(since(before), 0)
})

test('the picture of an about page comes back in the box it was lost in, and every other one is not measured', async () => {
  answerOf = () => 503
  await draw(aboutPicture((made += 1)), createElement(EmotePicture, { key: 'cell', id: uuids(1)[0]!, lazy: true }))
  const measured: unknown[] = []
  for (const img of images()) img.getBoundingClientRect = () => (measured.push(img), { width: 300, height: 200 })
  const [lost] = images()
  await pass(20_000)
  assert.deepEqual(measured, [])
  answerOf = () => 'ok'
  focus()
  await pass(5_000)
  assert.equal(whole(), 2)
  assert.deepEqual(measured, [lost])
  assert.deepEqual(images().map((img) => Number((img.style as Record<string, unknown>).aspectRatio ?? 0)), [1.5, 0])
})

const { LeadThumb, RowThumb } = await import('../src/app/board/lead-thumb.tsx')
const { BoardPicture } = await import('../src/app/home/board-picture.tsx')
const leads = (n: number) => Array.from({ length: n }, () => `/api/chat-images/l${(made += 1)}`)
const lead = (src: string) => createElement(LeadThumb, { key: src, src, side: 320 })
const tile = (...srcs: string[]) => createElement(BoardPicture, { key: srcs[0], srcs, near: true, side: 160, mark: null, still: true, spare: createElement('i', { 'data-spare': '' }) })
const spares = () => all().filter((node) => 'data-spare' in node.attributes).length
const drawnNow = () => images().filter((node) => node.drawn).map((node) => node.attributes.src)

test('the pictures of the bulletin, the lists and the tiles come back by themselves, each asked for once', async () => {
  const [a, b, c, d] = leads(4) as [string, string, string, string]
  answerOf = () => 503
  await draw(lead(a), createElement(LeadThumb, { key: 'full', src: b }), createElement(RowThumb, { key: 'row', src: c }), tile(d))
  await pass(8_000)
  assert.equal(whole(), 0)
  answerOf = () => 'ok'
  const well = asks.length
  await pass(40_000)
  assert.deepEqual(drawnNow().sort(), [`${a}?thumb=320`, b, `${c}?thumb=160`, `${d}?thumb=160`].sort())
  assert.equal(spares(), 0)
  assert.equal(gets(well).length, 4)
})

test('a look back with 20 lost lead pictures asks a server that is down fewer than 10 times in 8 seconds', async () => {
  answerOf = () => 503
  await draw(...leads(10).map(lead), ...leads(10).map((src) => tile(src)))
  await pass(60_000)
  await see('hidden')
  const before = asks.length
  await see('visible')
  await pass(8_000)
  const more = since(before)
  assert.ok(more >= 1 && more < 10, `${more} asks`)
  assert.ok(asks.slice(before).every(({ how }) => how === 'HEAD'))
})

test('after an outage a tile draws its newest picture and asks for no older one', async () => {
  const srcs = leads(3)
  answerOf = () => 503
  await draw(tile(...srcs))
  assert.equal(gets(0).length, 3)
  assert.equal(spares(), 1)
  answerOf = () => 'ok'
  const well = asks.length
  await pass(40_000)
  assert.deepEqual(drawnNow(), [`${srcs[0]}?thumb=160`])
  assert.deepEqual(gets(well), [`${srcs[0]}?thumb=160`])
})

test('a tile whose newest picture was removed shows the next one and looks for the removed one once', async () => {
  const srcs = leads(3)
  answerOf = (src) => (src.startsWith(srcs[0]!) ? 404 : 'ok')
  await draw(tile(...srcs))
  assert.deepEqual(drawnNow(), [`${srcs[1]}?thumb=160`])
  await pass(60_000)
  focus()
  await pass(60_000)
  assert.deepEqual(asks.map(({ how, src }) => `${how} ${srcs.indexOf(src.split('?')[0]!)}`), ['GET 0', 'GET 1', 'HEAD 0'])
  assert.equal(spares(), 0)
})

for (const [what, answer, within] of [
  ['was removed', 404, 60_000],
  ['always fails', 500, 600_000]
] as const)
  test(`after an outage a tile whose newest picture ${what} still gets the next one`, async () => {
    const srcs = leads(2)
    answerOf = () => 503
    await draw(tile(...srcs))
    answerOf = (src) => (src.startsWith(srcs[0]!) ? answer : 'ok')
    await pass(within)
    assert.deepEqual(drawnNow(), [`${srcs[1]}?thumb=160`])
    assert.equal(spares(), 0)
    const quiet = asks.length
    await pass(600_000)
    assert.equal(since(quiet), 0)
  })

test('a tile that loses its picture in a hidden tab asks for nothing until the tab is back', async () => {
  const srcs = leads(2)
  slow = []
  await draw(tile(...srcs))
  const held = slow
  slow = null
  await see('hidden')
  answerOf = () => 503
  await release(held)
  await pass(300_000)
  assert.equal(asks.length, 1)
  answerOf = () => 'ok'
  await see('visible')
  await pass(3_000)
  assert.deepEqual(drawnNow(), [`${srcs[0]}?thumb=160`])
})

const NEWER = {
  'while it is hidden': async (add: () => Promise<void>) => (await add(), await see('visible')),
  'at once after the return': async (add: () => Promise<void>) => (await see('visible'), await add())
}
const lostHidden = async () => {
  const [newer, ...srcs] = leads(3) as [string, string, string]
  const kept = (...all: string[]) => draw(createElement('b', { key: 'kept' }, createElement(BoardPicture, tile(...all).props)))
  slow = []
  await kept(...srcs)
  const held = slow
  slow = null
  await see('hidden')
  answerOf = () => 503
  await release(held)
  return { newer, srcs, add: () => kept(newer, ...srcs) }
}

for (const [when, come] of Object.entries(NEWER))
  test(`a tile that lost its picture in a hidden tab draws a new one that comes ${when}`, async () => {
    const { newer, add } = await lostHidden()
    answerOf = () => 'ok'
    await come(add)
    await pass(60_000)
    assert.deepEqual(drawnNow(), [`${newer}?thumb=160`])
    assert.equal(spares(), 0)
  })

test('a tile that lost its picture in a hidden tab goes on at once when a new one fails after the return', async () => {
  const { newer, srcs, add } = await lostHidden()
  answerOf = (src) => (src.startsWith(newer) ? 503 : 'ok')
  await NEWER['at once after the return'](add)
  assert.deepEqual(drawnNow(), [`${srcs[1]}?thumb=160`])
  assert.equal(spares(), 0)
})

for (const [what, leave] of Object.entries(LEAVES))
  test(`lead pictures lost before ${what} come back after it`, async () => {
    const [a, b, c] = leads(3) as [string, string, string]
    answerOf = () => 503
    await draw(lead(a), createElement(RowThumb, { key: 'row', src: b }), tile(c))
    await pass(20_000)
    leave()
    await pass(20_000)
    answerOf = () => 'ok'
    await pass(50_000)
    assert.equal(whole(), 3)
    assert.equal(spares(), 0)
  })

test('nothing is asked while it is unsure who is here, and a picture refused to one account is looked for once by the next', async () => {
  const [a, b] = leads(2) as [string, string]
  answerOf = () => 409
  await draw(lead(a), tile(b))
  await pass(60_000)
  assert.equal(asks.filter(({ how }) => how === 'HEAD').length, 2)
  store.set(viewerUnsureAtom, true)
  become(null)
  const before = asks.length
  await pass(60_000)
  assert.equal(since(before), 0)
  store.set(viewerUnsureAtom, false)
  await pass(60_000)
  assert.equal(asks.slice(before).filter(({ how }) => how === 'HEAD').length, 2)
  assert.ok(since(before) <= 4)
  answerOf = () => 'ok'
  become('bob')
  await pass(60_000)
  assert.equal(whole(), 2)
})

test('500 healthy lead pictures start no timer, listen to nothing and are drawn once', async () => {
  assert.deepEqual(await costOf(leads(500).map(lead)), { started: 0, draws: 1 })
  assert.equal(whole(), 500)
})
