import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'

import { event, leave, openPage, says, setStage, settle, stage } from './fake-page.ts'

interface Viewer {
  items: { id: string }[]
  at: number
}
interface Line {
  id: number
  from: string
  to: string
  text: string
  at: number
  images: string[]
  sealed?: { v: number }
}

declare global {
  var viewer: Viewer | null
  var parts: number
  var shownLine: Line
  var openPicture: (key: string) => boolean
}

await setStage(
  [
    [/\/MediaView\.tsx$/, 'export function MediaView(props) { useEffect(() => () => void (globalThis.viewer = null), []); globalThis.viewer = props; return null }'],
    [/\/SealedMedia\.tsx$/, 'export function SealedMedia({ ids, children }) { useEffect(() => { if (!ids.includes("pic11")) return; globalThis.parts += 1; return () => void (globalThis.parts -= 1) }, []); return children }'],
    [
      /\/ComposerSlot\.tsx$/,
      `import { createElement } from 'react'; import { MediaGallery } from '@/shared-components/MediaGallery'; import { useOpenMedia } from '@/shared-components/media-context';
       function Row() { const open = useOpenMedia(); useEffect(() => void (globalThis.openPicture = open), [open]); return null }
       export const ComposerSlot = () => createElement(MediaGallery, { line: globalThis.shownLine }, createElement(Row))`
    ]
  ],
  '/',
  /\/(?!MediaView|SealedMedia|ComposerSlot|SwipeDrawer|Friends|PhoneFriends|Face\.)[\w-]+\.tsx$/
)
const bare = document.createElement.bind(document)
document.createElement = ((name: string) => Object.assign(bare(name), { children: [], parentElement: null, closest: () => null })) as typeof document.createElement
const { flushSync } = await import('react-dom')
const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const { shieldStateAtom } = await import('../src/infra/atoms/shield-state.ts')
const { closeAllDms, deleteDm, dmActiveAtom, dmOpenAtom, dmsAtom, dmThreadsAtom } = await import('../src/infra/atoms/dm-atoms.ts')
const { startEvents } = await import('../src/infra/events.ts')
const { FriendChat } = await import('../src/shared-components/FriendChat.tsx' as string)

const line = (id: number): Line => ({ id, from: 'bob', to: 'ann', text: `line ${id}`, at: id * 1000, images: [`pic${id}`] })
const lines = (...ids: number[]) => ids.map(line)
const hold = (ids: number[], missed?: number[]) =>
  store.set(dmThreadsAtom, { bob: { lines: lines(...ids), loaded: true, start: false, drawn: true, missed: missed?.map((id) => ({ id, from: 'bob' })) } })
const shown = () => globalThis.viewer && globalThis.viewer.items[globalThis.viewer.at]!.id
const hear = async (data: object) => {
  flushSync(() => event({ kind: 'frame', frame: data }))
  await settle()
}
const gone = (id: number) => hear({ type: 'dm_delete', id, from: 'bob', to: 'ann' })
const goneMany = (...ids: number[]) => hear({ type: 'dm_delete_many', ids, from: 'bob', to: 'ann' })

async function begin(opened: Line) {
  globalThis.shownLine = opened
  globalThis.viewer = null
  globalThis.parts = 0
  store.set(meAtom, 'ann')
  store.set(shieldStateAtom, 'ready')
  store.set(dmsAtom, [{ id: 'bob', name: 'bob', avatar: null, verified: true, bio: '', presence: 'online', unread: 0 }])
  hold([10, 11, 12, 13])
  store.set(dmActiveAtom, 'bob')
  store.set(dmOpenAtom, true)
  await openPage('/', { '/': FriendChat })
  flushSync(() => assert.equal(globalThis.openPicture(`p:pic${opened.id}`), true))
  await settle()
  assert.equal(shown(), `pic${opened.id}`)
}

const older = async () => {
  hold([20, 21, 22])
  await settle()
}
const newer = async () => {
  hold([1, 2, 3], [10, 11, 12, 13])
  await settle()
}

startEvents()

beforeEach(() => {
  leave()
  closeAllDms()
  stage.answer = () => says(503, { error: 'down' })
})
after(() => {
  leave()
  setTimeout(() => process.exit(), 50)
})

for (const [where, move] of [
  ['older than the loaded lines', older],
  ['newer than the loaded lines', newer]
] as const) {
  test(`a picture ${where} stays while its message is there`, async () => {
    await begin(line(11))
    await move()
    assert.equal(shown(), 'pic11')
    await gone(12)
    await goneMany(10, 13)
    assert.equal(shown(), 'pic11')
  })

  test(`a picture ${where} closes when its message is deleted`, async () => {
    await begin(line(11))
    await move()
    await gone(11)
    assert.equal(shown(), null)
  })

  test(`a picture ${where} closes when many messages are deleted`, async () => {
    await begin(line(11))
    await move()
    await goneMany(10, 11)
    assert.equal(shown(), null)
  })

  test(`a sealed picture ${where} lets go of its parts when its message is deleted`, async () => {
    await begin({ ...line(11), sealed: { v: 1 } })
    await move()
    assert.equal(globalThis.parts, 1)
    await gone(11)
    assert.equal(shown(), null)
    assert.equal(globalThis.parts, 0)
  })
}

test('a picture among the loaded lines closes when its message is deleted', async () => {
  await begin(line(11))
  await gone(12)
  assert.equal(shown(), 'pic11')
  await gone(11)
  assert.equal(shown(), null)
})

test('a message that could not be deleted keeps its picture when opened again', async () => {
  await begin(line(11))
  await older()
  let asked: Promise<void> | undefined
  flushSync(() => void (asked = deleteDm('bob', line(11) as never)))
  assert.equal(shown(), null)
  await asked
  await settle()
  flushSync(() => globalThis.openPicture('p:pic11'))
  await settle()
  assert.equal(shown(), 'pic11')
})
