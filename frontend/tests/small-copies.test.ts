import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import type { ReactNode } from 'react'

import { pass, says, setStage, settle, stage } from './fake-page.ts'

const KIDS = '({ children }) => children ?? null'
await setStage(
  [
    [/\/Button\.tsx$/, `export const Button = ${KIDS}; export const buttonClassName = () => ''`],
    [/\/Tooltip\.tsx$/, `export const Tooltip = ${KIDS}`],
    [/\/ExternalLink\.tsx$/, `export const ExternalLink = ${KIDS}`],
    [/\/MobileSheet\.tsx$/, 'export const useSheetBack = () => () => undefined; export const SHEET_MS = 300']
  ],
  '/',
  /(MediaBox|PlainPicture|PinSheet|BlockView|lead-thumb|KeptImage|still-image|attach-row|ChatMediaRow|MediaSlide|phone-bulletin)\.tsx$/
)

type Node = Record<string, unknown> & { nodeName: string; childNodes: Node[]; attributes: Record<string, string> }
type Size = [number, number]

const page = document as unknown as { createElement: (name: string) => Node; createElementNS: (space: string, name: string) => Node }
const asks: string[] = []
const here = new Set<string>()
let refused: (src: string) => boolean = () => false
let sizeOf: (src: string) => Size = () => [3000, 2000]
let box: Size = [300, 200]

const load = (src: string, tell: (ok: boolean) => void) => {
  if (!here.has(src)) asks.push(src)
  queueMicrotask(() => {
    const ok = here.has(src) || !refused(src)
    if (ok) here.add(src)
    tell(ok)
  })
}
class Picture {
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  decoding = ''
  naturalWidth = 0
  naturalHeight = 0
  set src(src: string) {
    load(src, (ok) => {
      if (ok) [this.naturalWidth, this.naturalHeight] = sizeOf(src)
      if (ok) this.onload?.()
      else this.onerror?.()
    })
  }
  removeAttribute = () => undefined
}
Object.assign(globalThis, { Image: Picture })

const plain = page.createElement
const nodeOf = (name: string): Node => {
  const node = plain(name) as Node
  const put = (child: Node, before?: Node | null) => {
    node.childNodes.splice(before ? node.childNodes.indexOf(before) : node.childNodes.length, 0, child)
    return child
  }
  const props = () => node[Object.keys(node).find((key) => key.startsWith('__reactProps'))!] as { onLoad?: (e: object) => void; onError?: (e: object) => void }
  const made = Object.assign(node, {
    childNodes: [],
    attributes: {},
    closest: () => null,
    getContext: () => null,
    getBoundingClientRect: () => ({ width: box[0], height: box[1] }),
    appendChild: put,
    insertBefore: put,
    removeChild: (child: Node) => node.childNodes.splice(node.childNodes.indexOf(child), 1),
    removeAttribute: (key: string) => delete node.attributes[key],
    setAttribute: (key: string, value: string) => {
      node.attributes[key] = value
      if (name !== 'img' || key !== 'src') return
      load(value, (ok) => {
        if (node.attributes.src === value) props()[ok ? 'onLoad' : 'onError']?.({ currentTarget: Object.assign(node, { naturalWidth: sizeOf(value)[0], naturalHeight: sizeOf(value)[1] }) })
      })
    }
  })
  Object.defineProperties(made, { offsetWidth: { get: () => box[0] }, offsetHeight: { get: () => box[1] } })
  return made
}
page.createElement = nodeOf
page.createElementNS = (_, name) => nodeOf(name)

const { createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const { flushSync } = await import('react-dom')
const { blankBlock, fileSrc } = await import('../src/infra/about-blocks.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { store } = await import('../src/infra/store.ts')
const { wasLoaded } = await import('../src/infra/media-cache.ts')
const { MediaBox } = await import('../src/shared-components/MediaBox.tsx')
const { LeadThumb } = await import('../src/app/board/lead-thumb.tsx')
const { PostAttachments } = await import('../src/app/board/attach-row.tsx')
const { ChatMediaRow } = await import('../src/shared-components/ChatMediaRow.tsx')
const { PinSheet } = await import('../src/app/explore/PinSheet.tsx')
const { BlockView } = await import('../src/shared-components/about/BlockView.tsx')

document.body = nodeOf('body') as unknown as HTMLElement
const host = nodeOf('div')
const root = createRoot(host as unknown as Element)
const draw = async (...what: ReactNode[]) => {
  flushSync(() => root.render(what))
  await settle()
  await pass(50)
}
const under = (node: Node): Node[] => (node.childNodes ? [node, ...node.childNodes.flatMap(under)] : [])
const all = () => [...under(host), ...under(document.body as unknown as Node).slice(1)]
const images = () => all().flatMap((node) => (node.nodeName.toLowerCase() === 'img' ? [node.attributes.src] : []))
const grounds = () => all().flatMap((node) => /url\("([^"]+)"\)/.exec(String((node.style as Record<string, unknown>)?.backgroundImage ?? ''))?.[1] ?? [])
const dots = (n: number) => Object.assign(window, { devicePixelRatio: n })

let made = 0
const uuid = () => `00000000-0000-4000-8000-${String((made += 1)).padStart(12, '0')}`
const srcOf = (id: string) => `/api/chat-images/${id}`
const none = () => undefined
const lists: Record<string, object> = {}
stage.answer = (src) => (lists[src] ? says(200, lists[src]) : new Response(null, { status: refused(src) ? 503 : 200 }))

const about = (block: Parameters<typeof blankBlock>[1], kind: Parameters<typeof blankBlock>[0] = 'image', sizes: Record<string, Size> | undefined = { [made]: [3000, 2000] }) =>
  createElement(BlockView, { key: 'about', b: blankBlock(kind, block), name: 'ann', meta: { avatar: null, socials: { links: [] }, sizes } as never })

const PLACES: Record<string, { box: Size; draw: () => [string, ReactNode]; seen?: () => unknown[] }> = {
  'a row of a thread': {
    box: [240, 160],
    draw: () => {
      const id = uuid()
      return [srcOf(id), createElement(PostAttachments, { key: 'row', post: { images: [{ id, aspect: 1.5 }], file: null, fileAt: null, audio: null } as never })]
    }
  },
  'pictures in a chat line': {
    box: [240, 160],
    draw: () => {
      const id = uuid()
      return [srcOf(id), createElement(ChatMediaRow, { key: 'line', ids: [id], sizes: { [id]: [3000, 2000] } })]
    }
  },
  'pinned messages': {
    box: [32, 32],
    draw: () => {
      const id = uuid()
      lists['/api/groups/club/channels/general/pins'] = { pins: [{ id: '1-0', from: 'bob', text: 'look', at: 1, images: [id], groups: [], verified: true, avatar: null }] }
      return [srcOf(id), createElement(PinSheet, { key: id, server: 'club', channel: 'general', open: true, place: { current: null } as never, onOpenChange: none, canPin: false, onUnpin: none })]
    }
  },
  'the front page': {
    box: [300, 200],
    draw: () => {
      const src = srcOf(uuid())
      return [src, createElement(LeadThumb, { key: 'lead', src, box: [300, 200], home: true })]
    }
  },
  'a picture of an about page': { box: [300, 200], draw: () => [fileSrc('ann', (made += 1)), about({ file: made, title: 'a hill' })] },
  'a tile of an about page': { box: [180, 84], draw: () => [fileSrc('ann', (made += 1)), about({ items: [{ file: made, label: 'hill', href: '' }] as never }, 'gallery')], seen: grounds },
  'the back of a block of an about page': { box: [300, 200], draw: () => [fileSrc('ann', (made += 1)), about({ items: [{ file: 0, label: 'hill', href: '' }] as never, fill: 'image', bg: made }, 'gallery')], seen: grounds }
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 })
beforeEach(() => {
  asks.length = 0
  here.clear()
  refused = () => false
  sizeOf = (src) => (src.includes('thumb=320') ? [480, 320] : src.includes('thumb=816') ? [1224, 816] : [3000, 2000])
  dots(1)
  store.set(meAtom, 'bob')
})
afterEach(async () => draw())

for (const [what, place] of Object.entries(PLACES)) {
  const seen = place.seen ?? images

  test(`only a copy that is large enough is asked for: ${what}`, async () => {
    for (const [n, side] of [[1, 320], [2, 816], [3, 816]] as const) {
      dots(n)
      box = place.box
      asks.length = 0
      const [src, drawn] = place.draw()
      await draw(drawn)
      assert.deepEqual([...new Set(asks)], [`${src}?thumb=${side}`], `${n} dots`)
      assert.deepEqual(seen(), [`${src}?thumb=${side}`], `${n} dots`)
      await draw()
    }
  })

  test(`a copy that does not come gives way to the whole picture: ${what}`, async () => {
    box = place.box
    refused = (src) => src.includes('thumb=')
    const [src, drawn] = place.draw()
    await draw(drawn)
    const both = place.seen ? [`${src}?thumb=320`] : [`${src}?thumb=320`, src]
    assert.deepEqual(asks, both)
    assert.deepEqual(seen(), [src])
    await pass(60_000)
    assert.deepEqual(seen(), [src])
    assert.deepEqual(asks, both)
  })
}

test('a picture too large for every copy is asked for whole', async () => {
  box = [1200, 900]
  const src = srcOf(uuid())
  await draw(createElement(MediaBox, { key: 'large', src, box, shape: [3000, 2000] }))
  assert.deepEqual([asks, images()], [[src], [src]])
})

test('a copy found to be too small is never drawn', async () => {
  dots(3)
  const src = srcOf(uuid())
  sizeOf = (asked) => (asked.includes('thumb=') ? [816, 816] : [3000, 3000])
  const drawn: (string | undefined)[][] = []
  flushSync(() => root.render(createElement(LeadThumb, { key: 'wide', src, box: [358, 200] })))
  drawn.push(images())
  await settle()
  await pass(50)
  drawn.push(images())
  assert.deepEqual(asks, [`${src}?thumb=816`, src])
  assert.deepEqual(drawn, [[], [src]])
})

test('a box that grows gets the larger copy, and the small one stays until it is there', async () => {
  const src = srcOf(uuid())
  const at = (size: Size) => createElement(MediaBox, { key: 'grows', src, box: size, shape: [3000, 2000] })
  await draw(at([240, 160]))
  assert.deepEqual(images(), [`${src}?thumb=320`])
  flushSync(() => root.render([at([600, 400])]))
  assert.deepEqual(images(), [`${src}?thumb=320`])
  await draw(at([600, 400]))
  assert.deepEqual(images(), [`${src}?thumb=816`])
  await draw(at([240, 160]))
  assert.deepEqual(images(), [`${src}?thumb=816`])
  assert.deepEqual(asks, [`${src}?thumb=320`, `${src}?thumb=816`])
})

test('a locked picture is drawn from its own address', async () => {
  const src = 'blob:http://local/abc'
  await draw(createElement(MediaBox, { key: 'locked', src, box: [100, 100], shape: [3000, 2000] }))
  assert.deepEqual([asks, images()], [[src], [src]])
})

test('the next account starts with no copy of the last one', async () => {
  const src = srcOf(uuid())
  const small = `${src}?thumb=320`
  await draw(createElement(MediaBox, { key: 'kept', src, box: [240, 160], shape: [3000, 2000] }))
  assert.equal(wasLoaded(small), true)
  store.set(meAtom, null)
  store.set(meAtom, 'eve')
  assert.equal(wasLoaded(small), false)
})

test('a picture smaller than its copy is asked for once, also when it is drawn again', async () => {
  dots(3)
  sizeOf = () => [360, 640]
  const src = srcOf(uuid())
  for (const key of ['small', 'again']) {
    await draw(createElement(LeadThumb, { key, src, box: [368, 154] }))
    assert.deepEqual(asks, [`${src}?thumb=816`], key)
    assert.deepEqual(images(), [`${src}?thumb=816`], key)
  }
})

test('the lead of the front page is asked for once when its shape is known', async () => {
  dots(3)
  for (const [size, wanted] of [[[1600, 1200], ''], [[1000, 1600], ''], [[360, 640], ''], [[3000, 2000], '?thumb=816']] as [Size, string][]) {
    sizeOf = (asked) => (asked.includes('thumb=') ? [Math.round((816 * size[0]) / Math.min(...size)), Math.round((816 * size[1]) / Math.min(...size))] : size)
    const src = srcOf(uuid())
    asks.length = 0
    await draw(createElement(LeadThumb, { key: src, src, box: [368, 154], hint: Math.round((size[0] / size[1]) * 1000) / 1000 }))
    assert.deepEqual([asks, images()], [[src + wanted], [src + wanted]], `${size}`)
  }
})

const ABOUT_PLACES: Record<string, { box: Size; block: (file: number) => ReturnType<typeof about>; seen: () => unknown[] }> = {
  'a picture': { box: [358, 200], block: (file) => about({ file }), seen: images },
  'the back of a block': { box: [358, 200], block: (bg) => about({ items: [{ file: 0, label: 'hill', href: '' }] as never, fill: 'image', bg }, 'gallery'), seen: grounds },
  'a tile': { box: [358, 84], block: (file) => about({ items: [{ file, label: 'hill', href: '' }] as never }, 'gallery'), seen: grounds }
}

for (const [what, place] of Object.entries(ABOUT_PLACES)) {
  test(`no picture of an about page is asked for in two sizes: ${what}`, async () => {
    box = place.box
    for (const size of [[1600, 1200], [640, 480], [1000, 1600], [3000, 2000]] as Size[]) {
      for (const known of [true, false]) {
        for (const n of [1, 2, 3]) {
          dots(n)
          const short = Math.min(...size)
          sizeOf = (asked) => {
            const side = Number(asked.split('thumb=')[1] ?? Infinity)
            return side < short ? [Math.round((side * size[0]) / short), Math.round((side * size[1]) / short)] : size
          }
          asks.length = 0
          here.clear()
          const src = fileSrc('ann', (made += 1))
          const b = place.block(made)
          await draw(createElement(BlockView, { ...b.props, key: src, meta: { ...b.props.meta, sizes: known ? { [made]: size } : undefined } }))
          const all = [...new Set([...asks, ...place.seen()])] as string[]
          const told = `${size}, ${known ? 'known' : 'unknown'}, ${n} dots: ${all}`
          assert.equal(all.length, 1, told)
          const [w, h] = sizeOf(all[0]!)
          assert.equal(w === size[0] || (w >= box[0] * n && h >= box[1] * n), true, told)
          if (known && n === 3 && size[0] === 3000) assert.equal(all[0], `${src}?thumb=816`, told)
          await draw()
        }
      }
    }
  })
}
