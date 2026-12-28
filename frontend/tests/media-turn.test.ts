import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'

import { setStage, settle } from './fake-page.ts'

interface Viewer {
  items: { id: string }[]
  at: number
  onStep?: (by: number) => void
  onClose: () => void
}

declare global {
  var viewer: Viewer | null
  var began: number
  var openPicture: (key: string) => boolean
}

await setStage(
  [
    [/\/MediaView\.tsx$/, 'export function MediaView(props) { useEffect(() => { globalThis.began += 1; return () => void (globalThis.viewer = null) }, []); globalThis.viewer = props; return null }'],
    [/\/SealedMedia\.tsx$/, 'export const SealedMedia = ({ children }) => children']
  ],
  '/',
  /\/(MediaGallery|media-context)\.tsx$/
)
const { createElement: h, useLayoutEffect } = await import('react')
const { flushSync } = await import('react-dom')
const { createRoot } = await import('react-dom/client')
const { useOpenMedia } = await import('../src/shared-components/media-context.tsx' as string)
const { MediaGallery, MediaKeeper, MediaPlace } = await import('../src/shared-components/MediaGallery.tsx' as string)

const LINE = { id: 'm1', from: 'bob', at: 1, images: ['a', 'b', 'c'] }
interface Chat {
  wide?: boolean
  name?: string
  gone?: boolean
  drawn?: boolean
  chat?: boolean
}

function Row() {
  const open = useOpenMedia()
  useLayoutEffect(() => void Object.assign(globalThis, { openPicture: open }), [open])
  return null
}

function Page({ wide = false, name = 'club', gone = false, drawn = true, chat = true }: Chat) {
  const row = drawn && !gone && h(MediaGallery, { line: LINE }, h(Row))
  const place = chat && h(MediaPlace, { name, stays: () => !gone }, row)
  return h(MediaKeeper, null, wide ? h('main', null, place) : h('section', null, place))
}

let root = createRoot(document.createElement('div'))
const show = async (chat: Chat) => {
  flushSync(() => root.render(h(Page, chat)))
  await settle()
}
const shown = () => globalThis.viewer && globalThis.viewer.items[globalThis.viewer.at]!.id
const begin = async (key = 'p:a') => {
  globalThis.began = 0
  globalThis.viewer = null
  await show({})
  let took = false
  flushSync(() => (took = globalThis.openPicture(key)))
  return took
}

afterEach(() => {
  flushSync(() => root.unmount())
  root = createRoot(document.createElement('div'))
})

test('the same window shows the same picture through a turn, there and back', async () => {
  assert.equal(await begin(), true)
  flushSync(() => globalThis.viewer!.onStep!(1))
  assert.equal(shown(), 'b')
  await show({ wide: true })
  assert.equal(shown(), 'b')
  flushSync(() => globalThis.viewer!.onStep!(1))
  await show({})
  assert.equal(shown(), 'c')
  assert.equal(globalThis.began, 1)
  flushSync(() => globalThis.viewer!.onClose())
  await show({ wide: true })
  assert.equal(shown(), null)
})

test('it stays while its message is not drawn', async () => {
  await begin()
  await show({ wide: true, drawn: false })
  assert.equal(shown(), 'a')
})

for (const [what, now] of Object.entries<Chat>({
  'its message goes': { gone: true },
  'another chat takes the place': { name: 'den' },
  'the chat goes': { chat: false },
  'its message goes with the turn': { gone: true, wide: true },
  'another chat comes with the turn': { name: 'den', wide: true },
  'the chat goes with the turn': { chat: false, wide: true }
}))
  test(`it closes when ${what}`, async () => {
    await begin()
    await show(now)
    assert.equal(shown(), null)
    await show({})
    assert.equal(shown(), null)
  })

test('a picture the message does not have opens nothing', async () => {
  assert.equal(await begin('p:x'), false)
  assert.equal(shown(), null)
})
