import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { leave, openPage, pass, says, setStage, settle, stage } from './fake-page.ts'

const KIDS = ({ children }: { children: unknown }) => children
await setStage([[/\/Tooltip\.tsx$/, `export const Tooltip = ${KIDS}`]], '/', /\/(ManageSections|GroupMod|room-parts)\.tsx$/)

const { flushSync } = await import('react-dom')
const { createElement } = await import('react')
const { useAtomValue } = await import('jotai')
const { ManageBody } = await import('../src/app/explore/ManageSections.tsx')
const { GroupModHost, openMemberInfo } = await import('../src/shared-components/GroupMod.tsx')
const { roomAtom } = await import('../src/infra/atoms/room-atoms.ts')
const auth = await import('../src/infra/atoms/auth-atoms.ts')
const { queryClient } = await import('../src/infra/query-client.ts')
const { withGroupChange } = await import('../src/infra/room-changes.ts')
const { store } = await import('../src/infra/store.ts')

type Props = Record<string, unknown> & { onClick?: (e: object) => void; disabled?: boolean }
type Node = Record<string, unknown>
let nodes: Node[] = []
const make = document.createElement.bind(document) as unknown as (name: string) => Node
Object.assign(document, {
  createElement: (name: string) => {
    const node = Object.assign(make(name), { closest: () => null })
    nodes.push(node)
    return node
  }
})
const propsOf = (node: Node) => node[Object.keys(node).find((key) => key.startsWith('__reactProps$')) ?? ''] as Props | undefined
let at = 1_000
mock.method(performance, 'now', () => at)
const press = async (label: string, detail: number) => {
  const props = nodes.map(propsOf).findLast((one) => one?.['aria-label'] === label)
  assert.ok(props, `${label} is not on the page`)
  assert.ok(!props.disabled, `${label} is off`)
  flushSync(() => props.onClick!({ nativeEvent: { detail, clientX: 300, clientY: 200, timeStamp: at } }))
  await settle()
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_700_000_000_000 })

const PERMS = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true }
const role = (id: string) => ({ id, name: id, color: '#5865f2', perms: PERMS, channels: [], cooldown: 0 })
const ROLES = ['red', 'tan'].map(role)
const person = (name: string, owner: boolean) => ({ name, owner, avatar: null, joined: 1, roles: owner ? [] : ROLES.map(({ id, name, color }) => ({ id, name, color })) })
const ROOM = { name: 'slop', slug: 'slop', title: 'slop', owner: true, mine: true, public: true, perms: PERMS, roles: ROLES, channels: [], roster: [person('ann', true), person('bob', true), person('cat', true), person('dan', false)], roster_next: null, voice: {} }
const roomNow = () => store.get(roomAtom)!

const taken: string[] = []
const inner = globalThis.fetch
globalThis.fetch = (async (path: string, init?: RequestInit) => {
  if (init?.method !== 'DELETE') return inner(path, init)
  taken.push(String(path).replace('/api/groups/slop/', ''))
  return new Response(null, { status: 204 })
}) as typeof fetch

const Members = () => {
  const room = useAtomValue(roomAtom)
  return room && createElement(ManageBody, { tab: 'members', server: 'slop', channel: 'general', room, me: 'ann', run: async (work: () => Promise<unknown>) => void (await work()), head: null } as never)
}
const Card = () => createElement(GroupModHost, { server: 'slop' })

beforeEach(() => {
  nodes = []
  taken.length = 0
  at += 2_000
  stage.answer = () => says(200, { ...person('dan', false), lines: [], next: null })
  store.set(auth.meAtom, 'ann')
  store.set(roomAtom, structuredClone(ROOM) as never)
})

afterEach(async () => {
  leave()
  queryClient.clear()
  await pass(100)
})

const PLACES = [
  {
    what: 'remove an owner',
    open: () => openPage('/', { '/': Members }),
    labels: ['remove bob as owner', 'remove cat as owner'],
    asks: ['owners/bob', 'owners/cat'],
    gone: () => store.set(roomAtom, withGroupChange(roomNow(), { what: 'owner', who: 'bob', owner: false } as never, 'ann'))
  },
  {
    what: 'take a role in the member card',
    open: async () => {
      await openPage('/', { '/': Card })
      flushSync(() => openMemberInfo('dan'))
      await settle()
    },
    labels: ['take red from dan', 'take tan from dan'],
    asks: ['roles/red/members/dan', 'roles/tan/members/dan'],
    gone: () => undefined
  }
]

for (const { what, open, labels, asks, gone } of PLACES)
  for (const [gap, detail, both] of [[40, 1, false], [150, 1, false], [300, 1, false], [450, 1, false], [500, 1, true], [150, 0, true]] as const)
    test(`${what}: a second ${detail ? 'click' : 'key press'} ${gap} ms later ${both ? 'takes' : 'leaves'} the next one`, async () => {
      await open()
      await press(labels[0]!, detail)
      flushSync(gone)
      await settle()
      at += gap
      await press(labels[1]!, detail)
      assert.deepEqual(taken, both ? asks : asks.slice(0, 1))
    })
