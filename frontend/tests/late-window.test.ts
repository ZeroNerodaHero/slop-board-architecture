import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

import { event, go, leave as leavePage, link, openPage, pass, release, says, see, setStage, settle, stage } from './fake-page.ts'

const KIDS = ({ children }: { children: unknown }) => children
await setStage(
  [
    [/\/(PageFrame|EmptyBand|SwipeDrawer|SaveTip|TapReason|Tooltip|MediaGallery)\.tsx$/, `${['PageFrame', 'EmptyBand', 'SwipeDrawer', 'SaveTip', 'TapReason', 'Tooltip', 'MediaKeeper'].map((name) => `export const ${name} = ${KIDS}`).join(';')}; export const TIP_CARD = ''`],
    [/UploadProgress\.tsx$/, "export const SAID_MS = 3000; export const UploadProgress = ({ state, children }) => { shows(state?.phase === 'fail' ? state.error : null); return children }"],
    [/PicturePick\.tsx$/, 'export const PicturePick = ({ id, onPick }) => { globalThis.picks[id] = onPick; return null }'],
    [/crop-atoms\.ts$/, "export const cropPicture = async (file) => file; export const cropNamedPicture = async (file, _, { save }) => (await save(file, 'wave'), true)"],
    [/shield\/group-crypto\.ts$/, "export const load = async () => null; export const flip = async (group) => { const answer = await fetch(`/api/groups/${group}/shield`, { method: 'POST' }); return answer.ok ? null : (await answer.json()).error }"],
    [/user-modal\/parts\.tsx$/, `export const Section = ${KIDS}; export const SECTION_TITLE = ''`],
    [/lazy-part\.tsx$/, 'import { lazy } from "react"; export const lazyPart = lazy'],
    [/Reorderable\.tsx$/, 'export const useReorder = ({ keys }) => ({ order: keys, list: {}, item: () => ({}), handle: () => ({}) }); export const movedTo = () => []'],
    [/GroupColorPick\.tsx$/, "import { createElement } from 'react'; export const GROUP_SWATCHES = [{ hex: '#112233' }]; export const GroupColorPick = ({ id, value, onChange }) => createElement('input', { id, value, onChange: (e) => onChange(e.target.value) }); export const GroupTextPick = () => null"],
    [/VoiceRoom\.tsx$/, 'export const useVoiceView = () => ({ view: null, open: () => {} })'],
    [/VoicePanel\.tsx$/, "import { createElement } from 'react'; export const VoicePanel = ({ room, onEdit }) => room.channels.filter(({ kind }) => kind === 'voice').map((one) => createElement('button', { key: one.uid, id: `voice-edit-${one.name}`, onClick: () => onEdit(one) }))"],
    [/FileDrop\.tsx$/, 'import { createContext } from "react"; export const useFileDrop = () => ({ handlers: {}, over: false }); export const DropSinkContext = createContext(null)'],
    [/ChatSearch\.tsx$/, "export const useChatSearch = () => ({ query: '' })"],
    [/useSaveShortcut\.ts$/, 'export const useSaveShortcut = (options) => { if (options.enabled !== false) globalThis.keys.save = options; return null }'],
    [/NoticeDialog\.tsx$/, "export const TextNotice = ({ id, text, what, lead, group, onClose }) => { shows(text ? `${id}: ${text}` : ''); if (text) { globalThis.whats.push(what); globalThis.told = { group, lead, close: onClose } } return null }"],
    [/ConfirmDialog\.tsx$/, 'import { useLayoutEffect } from "react"; export const ConfirmDialog = ({ id, onYes, onNo, stayOpen, error }) => { shows(error ? `${id}: ${error}` : ""); globalThis.yes[id] = onYes; globalThis.no[id] = onNo; useLayoutEffect(() => () => { if (stayOpen) onNo() }, []); return null }'],
    [/MenuButton\.tsx$/, 'export const MenuButton = ({ id, items }) => { globalThis.menus[id] = items; return null }'],
    [/TypeToConfirm\.tsx$/, 'export const TypeToConfirm = ({ id, onYes }) => { globalThis.yes[id] = onYes; return null }']
  ],
  '/groups',
  /\/(ExplorePage|MakeGroupDialog|JoinPage|ServerRoom|GroupMod|RefusalNotice|ManageSections|AutomodSection|EmotesSection|GroupShieldSection|ModLists|group-disabled|Switch|Segmented|room-parts|Button|PrefixField|group-card)\.tsx$/
)

const { flushSync } = await import('react-dom')
const { createElement, Fragment, useLayoutEffect } = await import('react')
const { useLocation, useParams } = await import('react-router-dom')
const { ExplorePage } = await import('../src/app/explore/ExplorePage.tsx')
const { JoinPage } = await import('../src/app/join/JoinPage.tsx')
const { ServerPage } = await import('../src/app/explore/ServerRoom.tsx')
const { RefusalsAway } = await import('../src/shared-components/RefusalNotice.tsx')
await import('../src/app/explore/ManageSections.tsx')
const auth = await import('../src/infra/atoms/auth-atoms.ts')
const { ipBannedAtom } = await import('../src/infra/atoms/ip-ban-atoms.ts')
const servers = await import('../src/infra/atoms/groups-atoms.ts')
const { startEvents } = await import('../src/infra/events.ts')
const { askMod, openMemberInfo } = await import('../src/shared-components/GroupMod.tsx')
const { queryClient } = await import('../src/infra/query-client.ts')
const { store } = await import('../src/infra/store.ts')
let notice: { group?: string; lead?: string; close?: () => void } = {}
Object.defineProperty(globalThis, 'told', { get: () => notice, set: (next) => (notice = next) })
const { waitingAtom } = await import('../src/infra/refusal-told.ts')
const { refusalWords } = await import('../src/infra/unsaved.ts')
const { isValidName } = await import('../src/infra/names.ts')
const { linesEnded } = await import('../src/infra/in-turn.ts')
const leave = () => {
  leavePage()
  store.set(waitingAtom, [])
}
const { shieldConfigAtom, shieldStateAtom } = await import('../src/infra/atoms/shield-state.ts')

type Props = Record<string, (e: object) => void> & { id?: string; value?: string; disabled?: boolean; children?: unknown }
type Node = Record<string, unknown> & { open?: boolean }
interface Fiber {
  return: Fiber | null
  stateNode: Node | null
  type: unknown
}
let nodes: Node[] = []
let scrolled = false
let formLineAt: number | null = null
const yes: Record<string, () => void> = {}
const no: Record<string, () => void> = {}
const menus: Record<string, { key: string; onPick: () => void }[]> = {}
const picks: Record<string, (file: File) => void> = {}
const keys: { save?: { dirty: boolean; save: () => Promise<unknown> } } = {}
const uploads: Upload[] = []
const whats: (string | undefined)[] = []
class Upload {
  status = 0
  responseText = ''
  path = ''
  upload: { onprogress?: (e: object) => void } = {}
  onload?: () => void
  open(_: string, path: string) {
    this.path = path
  }
  setRequestHeader() {}
  getResponseHeader() {
    return null
  }
  abort() {}
  send() {
    uploads.push(this)
    this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 1 })
  }
}
Object.assign(globalThis, { XMLHttpRequest: Upload, yes, no, picks, menus, keys, whats, history: { state: null } })
const own = (node: Node, what: string) => node[Object.keys(node).find((key) => key.startsWith(what)) ?? '']
const propsOf = (node: Node) => own(node, '__reactProps$') as Props | undefined
const make = document.createElement.bind(document) as unknown as (name: string) => Node
Object.assign(document, {
  createElement: (name: string) => {
    const node = make(name)
    if (name === 'dialog')
      Object.assign(node, {
        open: false,
        showModal: () => (node.open = true),
        close: () => {
          if (!node.open) return
          node.open = false
          setImmediate(() => flushSync(() => propsOf(node)?.onClose?.({ target: node, currentTarget: node, stopPropagation: () => undefined })))
        }
      })
    Object.assign(node, { closest: () => null, parentElement: { getBoundingClientRect: () => ({ top: scrolled ? 100 : 0, bottom: 600 }) } })
    const at = node.getBoundingClientRect
    Object.assign(node, { getBoundingClientRect: () => (formLineAt !== null && propsOf(node)?.['data-room'] !== undefined ? { top: formLineAt, left: 0 } : at.call(node)) })
    nodes.push(node)
    return node
  }
})

const find = (id: string) => nodes.findLast((node) => propsOf(node)?.id === id)
const has = (id: string) => find(id) !== undefined
const propsAt = (id: string) => {
  const node = find(id)
  assert.ok(node, `#${id} is not on the page: ${nodes.map((one) => propsOf(one)?.id).filter(Boolean).join(' ')}`)
  return propsOf(node)!
}
const EVENT = { nativeEvent: { detail: 0 }, preventDefault: () => undefined, stopPropagation: () => undefined }
const press = async (id: string) => {
  assert.ok(!propsAt(id).disabled, `#${id} is off`)
  flushSync(() => propsAt(id).onClick!(EVENT))
  await settle()
}
const type = (id: string, value: string) => flushSync(() => propsAt(id).onChange!({ target: { value } }))
const say = (id: string) => flushSync(() => yes[id]!())
const submit = async (inside: string) => {
  assert.ok(find(inside), `#${inside} is not on the page`)
  let fiber = own(find(inside)!, '__reactFiber$') as Fiber | null
  while (fiber && fiber.type !== 'form') fiber = fiber.return
  flushSync(() => propsOf(fiber!.stateNode!)!.onSubmit!(EVENT))
  await settle()
}

mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_700_000_000_000 })
startEvents()
link(true)

let at = ''
const Here = () => {
  const { pathname } = useLocation()
  useLayoutEffect(() => {
    at = pathname
    location.pathname = pathname
  }, [pathname])
  return null
}
const Server = () => {
  const { server } = useParams<{ server: string }>()
  return server === 'slop' || server === 'pals' ? createElement(ServerPage, { key: server, server }) : null
}
const spot = (Page: () => unknown) => () => createElement(Fragment, null, createElement(Here), createElement(Page as never))
const PAGES = { '/groups': spot(ExplorePage), '/join/:code': spot(JoinPage), '/groups/:server/:channel?': spot(Server), '/elsewhere': spot(() => null), '/home': spot(RefusalsAway) }

const said: string[] = []
const seers: string[][] = []
const puts: string[] = []
const { editChannel, followChannelName, hearChannelName, reloadRoom, roomAtom, savedInRoom, timesNameHeard } = await import('../src/infra/atoms/room-atoms.ts')
const wholePuts: { body: Record<string, unknown>; keepalive?: boolean }[] = []
let meantFor: string | undefined
let waits: { ask: string; go: () => void }[] = []
let slow: RegExp | null = null
const broken: string[] = []
let refused: RegExp | null = null
let refusal: object = { error: 'broke' }
let lost: [RegExp, () => Response] | null = null
const renamed = new Map<string, string>()
const uidAt = (ask: string) => {
  const name = /\/channels\/([\w-]+)/.exec(ask)![1]!
  return renamed.get(name) ?? room.channels.find((one) => one.name === name)?.uid ?? name
}
let older = false
const roleSaves: [string, object][] = []
const parts: ({ add: string[]; remove: string[] } | undefined)[] = []
const fieldSaves: string[] = []
const inner = globalThis.fetch
const turns: object[] = []
let storing = false
const bare = (sent: unknown) => {
  const { turn, ...body } = JSON.parse(String(sent))
  if (turn) turns.push(turn)
  return body
}

globalThis.fetch = (async (path: string, init?: RequestInit) => {
  const ask = `${init?.method ?? 'GET'} ${new URL(String(path), 'http://local/').pathname}`
  said.push(ask)
  if (init?.method === 'PUT' && /\/channels\/[\w-]+$/.test(ask)) wholePuts.push({ body: JSON.parse(String(init.body)), keepalive: init.keepalive })
  if (slow?.test(ask))
    await new Promise<void>((next, stop) => {
      waits.push({ ask, go: next })
      init?.signal?.addEventListener('abort', () => (broken.push(ask), stop(init.signal!.reason)))
    })
  if (init?.method === 'PUT' && ask.includes('/channels/')) puts.push(`${ask.split('/channels/')[1]} ${JSON.stringify(Object.values(bare(init.body))[0])}`)
  if (refused?.test(ask)) return says(400, refusal)
  if (lost?.[0].test(ask)) return lost[1]()
  const field = /^PUT .*\/slop\/(about|tab-title|name|badge|color|owner-role)$/.exec(ask)?.[1] ?? /^POST .*\/(ban|words)$/.exec(ask)?.[1]
  if (field) {
    const body = bare(init!.body)
    fieldSaves.push(`${field}: ${Object.values(body)[0]}`)
    if (field === 'name') return says(200, { title: body.name, renamed_at: body.name === 'slop' ? null : Math.floor(Date.now() / 1000), slug: 'slop' })
    if (field === 'badge') return says(200, { badge: body.badge, badge_changed_at: Math.floor(Date.now() / 1000) })
    if (field === 'words') return says(201, { word: body.word, normalized: body.word })
    return says(200, field === 'color' ? { color: body.color, text_color: null } : body)
  }
  const roleId = /^(PUT|PATCH) .*\/roles\/(\w+)$/.exec(ask)?.[2]
  if (roleId && older && init?.method === 'PATCH') return says(405, {})
  if (roleId) {
    const body = bare(init?.body)
    roleSaves.push([init!.method!, body])
    const was = room.roles.find((one) => one.id === roleId) ?? role(roleId)
    return says(200, { ...was, ...body, id: roleId, perms: { ...was.perms, ...body.perms } })
  }
  if (init?.method === 'PUT' && /\/channels\/[\w-]+$/.test(ask)) {
    const { name, uid: meant } = bare(init.body)
    if (meant) meantFor = meant
    const uid = uidAt(ask)
    renamed.set(name, uid)
    return says(200, channelOf(name, { uid }))
  }
  if (init?.method === 'PUT' && /\/channels\/[\w-]+\/roles$/.test(ask)) {
    const { roles, uid, add, remove } = bare(init.body)
    seers.push(roles)
    parts.push(add && { add, remove })
    meantFor = uid
    if (uid && uid !== uidAt(ask)) return says(409, { error: 'that channel has changed', code: 'channel_changed' })
    const had = room.roles.filter((one) => (one.channels as string[]).includes(ask.split('/').at(-2)!)).map((one) => one.id)
    const kept = add ? [...had.filter((id) => !remove.includes(id) && !add.includes(id)), ...add] : roles
    const wasHidden = room.channels.some((one) => one.name === ask.split('/').at(-2) && (one as { hidden?: boolean }).hidden === true)
    const hidden = !!add && kept.length === 0 && (wasHidden || (had.length > 0 && roles.length > 0))
    if (storing) byOther({ roles: kept, hidden })
    return says(200, { channel: ask.split('/').at(-2), roles: kept, ...(hidden && { hidden }) })
  }
  if (init?.method === 'POST' && ask === 'POST /api/groups') owned.push(groupOf('new', true))
  if (init?.method === 'POST' && ask.endsWith('/channels')) return says(201, madeChannel(bare(init.body)))
  if (init?.method === 'DELETE' && ask.includes('/channels/')) room = { ...room, channels: room.channels.filter((one) => !ask.endsWith(`/${one.name}`)) }
  return inner(path, init)
}) as typeof fetch
const land = async () => {
  const held = waits
  waits = []
  slow = null
  assert.equal(held.length, 1)
  held[0]!.go()
  await pass(500)
}

const channelOf = (name: string, more: object = {}) => ({ name, about: '', kind: 'text', uid: name, home: name === 'general', can_delete: name !== 'general', can_edit: true, cooldown: 0, ...more })
const uidOf = (name: string) => `uid-of-${name}`
const madeChannel = ({ name, kind = 'text' }: { name: string; kind?: string }) => ({ name, about: '', home: false, can_delete: true, can_edit: true, made_by: 'ann', cooldown: 0, kind, user_limit: 0, ...(!older && { uid: uidOf(name) }) })
const toldChannel = (name: string, more: object = {}) => ({ name, about: '', made_by: 'ann', cooldown: 0, kind: 'text', user_limit: 0, home: false, uid: uidOf(name), ...more })
const groupOf = (name: string, mine: boolean) => ({ name, slug: name, title: name, badge: 'AB', color: '#112233', about: '', members: 3, mine, owner: mine, public: true, channels: [channelOf('general')], muted: [] })
const PERMS = { appearance: true, roles: true, channels: true, kick: true, ban: true, emotes: true, filter: true }
const role = (id: string) => ({ id, name: id, color: '#5865f2', perms: PERMS, channels: [], cooldown: 0 })
const roomOf = (name: string) => ({ ...groupOf(name, true), channels: ['general', 'one', 'two'].map((one) => channelOf(one)), icon: null, banner: null, perms: PERMS, roles: [role('red'), role('blue')], pins: {}, voice: {}, roster: [], roster_next: null, holders: {}, shield: null, join: null })
let room = roomOf('slop')
let myName = 'ann'
let timed = ['bob']
let timedUntil = 0
let owned: ReturnType<typeof groupOf>[] = []
let cap = 2

stage.answer = (path) => {
  if (path === '/api/explore') return says(200, { yours: owned, discover: [groupOf('open', false)], groups_per_owner: cap })
  if (path === '/api/groups') return says(200, { ...groupOf('new', true) })
  if (path === '/api/me') return says(200, { id: 'ann', name: myName })
  if (path === '/api/shield/config') return says(200, { enabled: { keys: false, dms: false, groups: false }, allowed: false })
  if (path.startsWith('/api/groups/join/')) return says(200, { group: 'club', title: 'club', members: 2, color: '#112233', pending: false })
  if (/^\/api\/groups\/\w+$/.test(path)) return says(200, room)
  if (/\/roles\/\w+$/.test(path)) return says(200, role(path.split('/').at(-1)!))
  if (path.endsWith('/roles')) return says(200, { ...role('fresh') })
  if (/^\/api\/groups\/\w+\/emotes$/.test(path)) return says(200, { emotes: [{ id: 'e1', name: 'first', by: 'ann' }], max: 50, manage: true })
  if (path.endsWith('/timeouts')) return says(200, { items: timed.map((name) => ({ name, avatar: null, until: timedUntil, reason: '', by: 'ann', member: true, created_at: 1 })), next_cursor: null, total: timed.length })
  if (path.endsWith('/bans')) return says(200, { items: [{ name: 'cat', avatar: null, reason: '', banned_at: 1, by: 'ann' }], next_cursor: null, total: 1 })
  if (path.endsWith('/automod')) return says(200, { enabled: true, mode: 'censor', warns_before_timeout: 3, window_minutes: 10, timeout_seconds: 600, warns_before_ban: 0 })
  if (path.endsWith('/automod/words')) return says(200, { items: [{ word: 'bad', normalized: 'bad' }], next_cursor: null, total: 1 })
  if (/\/members\/\w+$/.test(path)) return says(200, (room.roster as { name: string }[]).find((one) => path.endsWith(`/${one.name}`)) ?? {})
  if (/\/members\/\w+\/messages$/.test(path)) return says(200, { lines: [], next: null })
  return says(200, path.endsWith('/join-requests') ? [] : {})
}
const arrive = async (from: object | string) => {
  await openPage(from as string, PAGES)
  await pass(500)
}
const move = async (to: string) => {
  flushSync(() => go(to))
  await pass(300)
}

beforeEach(() => {
  storing = false
  nodes = []
  scrolled = false
  formLineAt = null
  said.length = 0
  seers.length = 0
  puts.length = 0
  wholePuts.length = 0
  fieldSaves.length = 0
  roleSaves.length = 0
  parts.length = 0
  older = false
  uploads.length = 0
  owned = []
  cap = 2
  room = roomOf('slop')
  myName = 'ann'
  timed = ['bob']
  timedUntil = Math.floor(Date.now() / 1000) + 3600
  store.set(auth.meAtom, 'ann')
})

afterEach(async () => {
  slow = null
  refused = null
  refusal = { error: 'broke' }
  renamed.clear()
  lost = null
  for (const { go } of waits.splice(0)) go()
  await release([])
  leave()
  queryClient.clear()
  servers.forgetMyServers()
  store.set(auth.meAtom, undefined)
  store.set(shieldConfigAtom, null)
  store.set(shieldStateAtom, 'hidden')
  await pass(100)
})

const fillGroup = async () => {
  type('groups-make-name', 'new')
  type('groups-make-badge', 'nw')
  slow = /^POST \/api\/groups$/
  await submit('groups-make-name')
  assert.equal(waits.length, 1)
}

test('a new group opens once it is made', async () => {
  await arrive('/groups')
  await press('groups-empty-create')
  await fillGroup()
  assert.equal(at, '/groups')
  await land()
  assert.equal(at, '/groups/new')
})

test('a create window closed early leaves the page alone, and the list still gets the group', async () => {
  await arrive('/groups')
  await press('groups-empty-create')
  await fillGroup()
  find('groups-make')!.close!()
  await settle()
  assert.equal(has('groups-make'), false)
  await land()
  assert.equal(at, '/groups')
  assert.equal(has('groups-empty-create'), false)
})

test('a create window closed early does not take the reader off another page', async () => {
  await arrive('/groups')
  await press('groups-empty-create')
  await fillGroup()
  find('groups-make')!.close!()
  await settle()
  await move('/elsewhere')
  await land()
  assert.equal(at, '/elsewhere')
})

test('a create window opened again stays when the first one is done', async () => {
  await arrive('/groups')
  await press('groups-empty-create')
  await fillGroup()
  find('groups-make')!.close!()
  await settle()
  await press('groups-empty-create')
  type('groups-make-name', 'second')
  await land()
  assert.equal(at, '/groups')
  assert.equal(propsAt('groups-make-name').value, 'second')
})

test('the group that fills the limit still opens from the button on the home page', async () => {
  cap = 1
  await arrive({ pathname: '/groups', state: { make: true }, key: 'press' })
  await fillGroup()
  slow = null
  owned.push(groupOf('new', true))
  await queryClient.invalidateQueries({ queryKey: ['explore'] })
  await pass(300)
  await land()
  assert.equal(at, '/groups/new')
})

test('joining the featured group opens it, unless the page was left', async () => {
  for (const [leaves, end] of [
    [false, '/groups/open'],
    [true, '/elsewhere']
  ] as const) {
    await arrive('/groups')
    slow = /^POST /
    await press('featured-join')
    if (leaves) await move('/elsewhere')
    await land()
    assert.equal(at, end)
    leave()
  }
})

test('joining by address opens the group, unless the page was left', async () => {
  for (const [to, end] of [
    [null, '/groups/club'],
    ['/elsewhere', '/elsewhere'],
    ['/join/other', '/join/other']
  ] as const) {
    await arrive('/join/code')
    slow = /^POST /
    await press('join-go')
    if (to) await move(to)
    await land()
    assert.equal(at, end)
    leave()
  }
})


const manage = async (path: string, tab: string) => {
  await arrive(path)
  await press('group-manage-open')
  await pass(300)
  await press(`manage-tab-${tab}`)
}
const shut = async () => {
  find('group-manage')!.close!()
  await settle()
  assert.equal(has('group-manage'), false)
}
const OPENS = { true: '/groups/slop/extra', false: '/groups/slop' }

for (const closes of [false, true])
  test(`a new channel ${closes ? 'whose window was closed early stays closed' : 'opens once it is made'}`, async () => {
    await arrive('/groups/slop')
    await press('group-channel-add')
    type('channel-make-name', 'extra')
    slow = /^POST /
    await submit('channel-make-name')
    if (closes) {
      find('channel-make')!.close!()
      await settle()
      assert.equal(has('channel-make'), false)
    }
    await land()
    assert.equal(at, OPENS[`${!closes}`])
  })

const heard = (more: object) => flushSync(() => event({ kind: 'frame', frame: { type: 'group', group: 'slop', ...more } }))

test('a group or channel whose deletion is heard before it is answered still takes the reader away', async () => {
  await manage('/groups/slop', 'channels')
  await press('room-delete-ask')
  slow = /^DELETE /
  say('room-delete')
  await settle()
  heard({ what: 'deleted' })
  await settle()
  assert.equal(has('group-manage'), false)
  await land()
  assert.equal(at, '/groups')
  leave()

  await manage('/groups/slop/one', 'channels')
  await press('channel-open-one')
  await press('channel-delete')
  slow = /^DELETE /
  say('manage-channel-delete-one')
  await settle()
  heard({ what: 'unchannel', channel: 'one', uid: 'one' })
  await settle()
  assert.equal(has('group-channel-one'), false)
  await land()
  assert.equal(at, '/groups/slop')
})

for (const [what, to, end] of [
  ['takes the reader to the groups', null, '/groups'],
  ['takes a reader in another of its channels to the groups', '/groups/slop/one', '/groups'],
  ['leaves a reader who went elsewhere alone', '/elsewhere', '/elsewhere']
] as const)
  test(`a deleted group ${what}`, async () => {
    await manage('/groups/slop', 'channels')
    await press('room-delete-ask')
    slow = /^DELETE /
    say('room-delete')
    await settle()
    if (to) {
      await shut()
      await move(to)
    }
    await land()
    assert.equal(at, end)
  })

const askToLeave = async (members = 1) => {
  room = { ...room, members }
  await arrive('/groups/slop')
  await press('room-leave')
  slow = /\/leave$/
}
const lastLeaves = async () => {
  await askToLeave()
  say('room-leave-confirm')
  await settle()
}
const told = async (...what: object[]) => {
  for (const one of what) heard(one)
  await settle()
}
const LEFT = { what: 'left', who: 'ann' }
const DELETED = { what: 'deleted' }

for (const [what, news] of [
  ['before the group is heard to be gone', []],
  ['after the group is heard to be gone', [DELETED]],
  ['after the leave and then the deletion are heard', [LEFT, DELETED]]
] as const)
  test(`the last member who leaves goes to the groups when the answer comes ${what}`, async () => {
    await lastLeaves()
    await told(...news)
    await land()
    assert.equal(at, '/groups')
  })

test('the last member who closed the question while it worked still goes to the groups', async () => {
  await lastLeaves()
  flushSync(() => no['room-leave-confirm']!())
  await told(DELETED)
  await land()
  assert.equal(at, '/groups')
})

test('the last member who went elsewhere before the answer stays there', async () => {
  await lastLeaves()
  await told(DELETED)
  await move('/elsewhere')
  await land()
  assert.equal(at, '/elsewhere')
})

test('anyone else on a deleted group keeps its notice, also another tab that asked to leave or was refused', async () => {
  await arrive('/groups/slop')
  await told(DELETED)
  assert.equal(at, '/groups/slop')
  assert.equal(has('group-gone'), true)
  leave()

  await askToLeave()
  await told(LEFT, DELETED)
  await pass(500)
  assert.equal(at, '/groups/slop')
  assert.equal(has('group-gone'), true)
  leave()

  await lastLeaves()
  await told(LEFT, DELETED)
  refused = /\/leave$/
  await land()
  assert.equal(at, '/groups/slop')
  assert.equal(has('group-gone'), true)
})

test('a member who leaves others behind stays on the page of the group', async () => {
  await askToLeave(3)
  say('room-leave-confirm')
  await settle()
  await told(LEFT)
  await land()
  assert.equal(at, '/groups/slop')
  assert.equal(has('group-gone'), false)
})

for (const [what, to, end] of [
  ['takes a reader in it to the first channel', null, '/groups/slop'],
  ['leaves a reader in another channel alone', '/groups/slop/two', '/groups/slop/two'],
  ['leaves a reader who went elsewhere alone', '/elsewhere', '/elsewhere']
] as const)
  test(`a deleted channel ${what}`, async () => {
    await manage('/groups/slop/one', 'channels')
    await press('channel-open-one')
    await press('channel-delete')
    slow = /^DELETE /
    say('manage-channel-delete-one')
    await settle()
    if (to) {
      await shut()
      await move(to)
    }
    await land()
    assert.equal(at, end)
  })

test('a channel that is saved late does not close the one opened after it', async () => {
  await manage('/groups/slop', 'channels')
  await press('channel-open-one')
  await press('channel-cooldown-15')
  slow = /\/cooldown$/
  await submit('channel-name')
  await press('channel-cancel')
  await press('channel-open-two')
  type('channel-name', 'typed')
  await land()
  assert.equal(propsAt('channel-name').value, 'typed')
})

test('a channel that is made late does not replace the one opened after it', async () => {
  await manage('/groups/slop', 'channels')
  slow = /^POST /
  await press('manage-channel-add')
  await press('channel-open-two')
  type('channel-name', 'typed')
  await land()
  assert.equal(propsAt('channel-name').value, 'typed')
})

for (const [what, act] of [
  ['saved', async () => (await press('role-cooldown-15'), await submit('role-name'))],
  ['deleted', async () => (await press('role-delete'), say('role-delete-confirm'), await settle())]
] as const)
  test(`a role that is ${what} late does not close the one opened after it`, async () => {
    await manage('/groups/slop', 'roles')
    await press('role-row-red')
    slow = /\/roles\/red$/
    await act()
    await press('role-back')
    await press('role-row-blue')
    type('role-name', 'typed')
    await land()
    assert.equal(propsAt('role-name').value, 'typed')
  })

test('yes to the question about a role sends nothing once the account has changed', async () => {
  await manage('/groups/slop', 'roles')
  await press('role-row-red')
  await press('role-delete')
  const deletes = () => said.filter((one) => one.startsWith('DELETE '))
  const before = deletes()
  const late = yes['role-delete-confirm']!
  store.set(auth.meAtom, 'eve')
  try {
    flushSync(() => late())
    await settle()
    assert.deepEqual(deletes(), before)
  } finally {
    store.set(auth.meAtom, 'ann')
  }
})

test('a role that is made late does not replace the one opened after it', async () => {
  await manage('/groups/slop', 'roles')
  slow = /^POST /
  await press('role-add')
  await press('role-row-blue')
  type('role-name', 'typed')
  await land()
  assert.equal(propsAt('role-name').value, 'typed')
})

test('a saved channel or role still closes', async () => {
  await manage('/groups/slop', 'channels')
  await press('channel-open-one')
  await press('channel-cooldown-15')
  await submit('channel-name')
  await pass(300)
  assert.equal(has('channel-name'), false)
  await press('manage-tab-roles')
  await press('role-row-red')
  await press('role-cooldown-15')
  await submit('role-name')
  await pass(300)
  assert.equal(has('role-name'), false)
})

test('a group picture that is never answered says so, and create sends it again without a second group', async () => {
  await arrive('/groups')
  await press('groups-empty-create')
  type('groups-make-name', 'new')
  type('groups-make-badge', 'nw')
  picks['groups-make-icon-pick']!(new File(['x'], 'a.png', { type: 'image/png' }))
  await settle()
  await submit('groups-make-name')
  await pass(500)
  assert.deepEqual([uploads.map((one) => one.path), propsAt('groups-make-submit').disabled], [['/api/groups/new/icon'], true])
  await pass(181_000)
  assert.deepEqual(stage.shown, ['could not reach the server'])
  assert.deepEqual([at, has('groups-make'), propsAt('groups-make-submit').disabled, has('groups-empty-create')], ['/groups', true, false, false])
  await submit('groups-make-name')
  await pass(500)
  assert.deepEqual([uploads.length, stage.shown], [2, []])
  Object.assign(uploads[1]!, { status: 200, responseText: '{"icon":1}' }).onload!()
  await pass(3_000)
  assert.equal(at, '/groups/new')
  assert.equal(said.filter((ask) => ask === 'POST /api/groups').length, 1)
})

const SHUT = { channel: 'channel-make', edit: 'channel-edit', make: 'groups-make' }
const shutOne = async (id: string) => {
  find(id)!.close!()
  await settle()
  assert.equal(has(id), false)
}
const fails = async () => {
  refused = /./
  await land()
  refused = null
}
type Span = { key: string; props: { children: unknown } }
const wordsIn = (drawn: unknown): string =>
  Array.isArray(drawn) ? drawn.map(wordsIn).join('') : drawn && typeof drawn === 'object' ? wordsIn((drawn as Span).props.children) : String(drawn ?? '')
const inManage = () => wordsIn(propsAt('group-manage-error').children)
const spansAt = (id: string) => (propsAt(id).children as unknown as Span[]).map(({ key, props }) => `${key}|${wordsIn(props.children)}`)
const newAt = (id: string, before: string[]) => {
  const now = spansAt(id)
  assert.deepEqual(now.filter((one) => before.includes(one)), before)
  return now.filter((one) => !before.includes(one)).map((one) => one.slice(one.indexOf('|') + 1))
}

const addLate = async () => {
  await arrive('/groups/slop')
  await press('group-channel-add')
  type('channel-make-name', 'extra')
  slow = /^POST /
  await submit('channel-make-name')
}
const editLate = async () => {
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-about', 'words')
  slow = /^PUT /
  await submit('channel-edit-about')
}

for (const [what, start, id, says] of [
  ['added', addLate, SHUT.channel, 'not added: broke'],
  ['saved', editLate, SHUT.edit, 'not saved: broke']
] as const) {
  test(`a channel that is not ${what} says so on the page once its window is gone`, async () => {
    await start()
    await shutOne(id)
    await fails()
    assert.deepEqual(stage.shown, [`group-action-error: ${says}`])
  })

  test(`a channel that is not ${what} says so in its window while that is open`, async () => {
    await start()
    await fails()
    assert.deepEqual(stage.shown, [`${id}-status: broke`])
  })

  test(`a channel that is not ${what} says nothing on a page opened after it`, async () => {
    await start()
    await shutOne(id)
    await move('/elsewhere')
    await fails()
    assert.deepEqual(stage.shown, [])
    await move('/groups/slop')
    assert.deepEqual(stage.shown, [])
  })
}

test('a channel window opened after a failed one does not take its error', async () => {
  await addLate()
  await shutOne(SHUT.channel)
  await press('group-channel-add')
  type('channel-make-name', 'second')
  await fails()
  assert.deepEqual([stage.shown, propsAt('channel-make-name').value, propsAt('channel-make-submit').disabled], [['group-action-error: not added: broke'], 'second', false])
})

const inChannels = () => manage('/groups/slop', 'channels')
const inRoles = () => manage('/groups/slop', 'roles')
const WORKS: [string, RegExp, () => Promise<void>][] = [
  ['not added: broke', /^POST /, async () => (await inChannels(), await press('manage-channel-add'))],
  ['not saved: broke', /\/cooldown$/, async () => (await inChannels(), await press('channel-open-one'), await press('channel-cooldown-15'), await submit('channel-name'))],
  ['not deleted: broke', /^DELETE /, async () => (await inChannels(), await press('channel-open-one'), await press('channel-delete'), say('manage-channel-delete-one'), await settle())],
  ['not added: broke', /\/roles$/, async () => (await inRoles(), await press('role-add'))],
  ['not saved: broke', /\/roles\/red$/, async () => (await inRoles(), await press('role-row-red'), await press('role-cooldown-15'), await submit('role-name'))],
  ['not deleted: broke', /\/roles\/red$/, async () => (await inRoles(), await press('role-row-red'), await press('role-delete'), say('role-delete-confirm'), await settle())],
  ['not deleted: broke', /^DELETE /, async () => (await inChannels(), await press('room-delete-ask'), say('room-delete'), await settle())],
  ['not saved: broke', /\/about$/, async () => (await manage('/groups/slop', 'about'), type('group-about', 'words'), await submit('group-about'))]
]

const lineOf = (i: number) => (i === 1 ? 'channel cooldown not saved: broke' : 'broke')

for (const [i, [words, ask, work]] of WORKS.entries()) {
  test(`manage ${i}, an error with the line out of sight comes as a notice, and the line stands`, async () => {
    slow = ask
    await work()
    scrolled = true
    await fails()
    assert.deepEqual([inWindow(), stage.shown], [lineOf(i), [`group-manage-notice: ${words}`]])
    scrolled = false
    await press('manage-tab-about')
    assert.deepEqual([inManage(), stage.shown], ['', []])
  })

  test(`manage ${i}, "${words}" is said on the page once the window is gone, also over a new one`, async () => {
    for (const again of [false, true]) {
      slow = ask
      await work()
      await shut()
      if (again) await press('group-manage-open')
      await fails()
      assert.deepEqual(stage.shown, [`group-action-error: ${words}`])
      if (again) assert.equal(inManage(), '')
      leave()
    }
  })

  test(`manage ${i}, an error stays in the window that is open, and a page that is left gets none`, async () => {
    slow = ask
    await work()
    await fails()
    assert.deepEqual([inWindow(), stage.shown], [lineOf(i), []])
    leave()
    slow = ask
    await work()
    await shut()
    await move('/elsewhere')
    await fails()
    assert.deepEqual(stage.shown, [])
  })
}

const picture = () => new File(['x'], 'a.png', { type: 'image/png' })
const inTab = async (tab: string) => {
  await manage('/groups/slop', tab)
  await pass(300)
}
const propsWith = (what: string, value: string) => {
  const node = nodes.findLast((one) => (propsOf(one) as Record<string, unknown> | undefined)?.[what] === value)
  assert.ok(node, `no ${what} ${value}`)
  return propsOf(node)!
}
const pressWith = async (what: string, value: string) => {
  flushSync(() => propsWith(what, value).onClick!(EVENT))
  await settle()
}
const yesTo = async (id: string) => {
  say(id)
  await settle()
}
const extend = async () => {
  await inTab('timeouts')
  flushSync(() => propsWith('aria-label', 'extend bob').onPointerEnter!({ pointerType: 'mouse' }))
  await settle()
  await pressWith('data-pick', '600')
}
const viewEmote = async () => {
  await inTab('emotes')
  await pressWith('data-emote-id', 'e1')
}
const pickEmote = async () => {
  await inTab('emotes')
  flushSync(() => propsAt('emote-file').onChange!({ target: { files: [picture()], value: '' } }))
  await settle()
}
const pickFor = (id: string) => async () => {
  await inTab('about')
  picks[id]!(picture())
  await settle()
}
const keep = async () => {
  room = { ...room, shield: { keepers: [] } as never }
  await inTab('about')
  await press('group-keepers-edit')
  await yesTo('group-shield-keepers')
}
const encrypt = async () => {
  store.set(shieldConfigAtom, { enabled: { groups: true }, allowed: true } as never)
  store.set(shieldStateAtom, 'ready')
  await inTab('about')
  await press('group-make-private')
  await yesTo('group-shield-confirm')
  await yesTo('group-shield-keepers')
}
const OWN: [string, string, string, RegExp | null, () => Promise<void>][] = [
  ['a timeout is not lifted', 'not lifted', 'timeouts-error-dialog: lift timeout bob: ', /^DELETE .*\/timeout\/bob$/, async () => (await inTab('timeouts'), await press('timeouts-lift-bob'))],
  ['a name is not banned', 'not banned', 'bans-error-dialog: ', /^POST .*\/ban$/, async () => (await inTab('bans'), type('ban-name', 'dan'), await submit('ban-name'))],
  ['a name is not unbanned', 'not unbanned', 'bans-error-dialog: ', /^DELETE .*\/bans\/cat$/, async () => (await inTab('bans'), await press('bans-unban-cat'), await yesTo('unban-confirm'))],
  ['the filter mode is not saved', 'not saved', 'automod-error-dialog: ', /^PATCH .*\/automod$/, async () => (await inTab('automod'), await press('automod-mode-block'))],
  ['the filter is not switched off', 'not saved', 'automod-error-dialog: ', /^PATCH .*\/automod$/, async () => (await inTab('automod'), await press('automod-enabled'))],
  ['a filter word is not added', 'not added', 'automod-error-dialog: ', /^POST .*\/words$/, async () => (await inTab('automod'), type('automod-word', 'worse'), await submit('automod-word'))],
  ['a filter word is not removed', 'not removed', 'automod-error-dialog: ', /^DELETE .*\/words\/bad$/, async () => (await inTab('automod'), await press('automod-remove-bad'), await yesTo('automod-remove-confirm'))],
  ['a group picture is not saved', 'not saved', '', null, pickFor('manage-icon-pick')],
  ['an emote is not added', 'not added', 'emote-upload-error-dialog: upload emote wave: ', null, pickEmote],
  ['a timeout is not extended', 'not extended', 'timeouts-error-dialog: extend timeout bob: ', /^POST .*\/timeout$/, extend],
  ['a group banner is not saved', 'not saved', '', null, pickFor('manage-banner-pick')],
  ['an emote is not renamed', 'not saved', 'emote-error-dialog: rename emote first: ', /^PATCH .*\/emotes\/e1$/, async () => (await viewEmote(), await press('emote-view-rename'), type('emote-rename-e1', 'second'), await submit('emote-rename-e1'))],
  ['an emote is not deleted', 'not deleted', 'emote-error', /^DELETE .*\/emotes\/e1$/, async () => (await viewEmote(), await press('emote-view-delete'), await yesTo('emote-delete-confirm'))],
  ['the keepers are not saved', 'not saved', 'group-shield-keepers: ', /^PUT .*\/keepers$/, keep],
  ['a group is not made private', 'not saved', 'group-shield-keepers: ', /^POST .*\/shield$/, encrypt]
]
const failsNow = async () => {
  if (uploads.length === 0) return fails()
  Object.assign(uploads.pop()!, { status: 400, responseText: '{"error":"broke"}' }).onload!()
  await pass(500)
}

for (const [what, words, own, ask, work] of OWN) {
  const start = async () => {
    slow = ask
    await work()
    assert.deepEqual([waits.length + uploads.length, stage.shown], [1, []])
  }

  test(`${what}: said on the page once the window is gone, also over a new one`, async () => {
    for (const again of [false, true]) {
      await start()
      await shut()
      if (again) await press('group-manage-open')
      await failsNow()
      assert.deepEqual(stage.shown, [`group-action-error: ${words}: broke`])
      if (again) assert.equal(inManage(), '')
      leave()
    }
  })

  test(`${what}: said in the window that is open at another section`, async () => {
    await start()
    await press('manage-tab-members')
    await failsNow()
    assert.deepEqual([inManage(), stage.shown], ['broke', []])
  })

  test(`${what}: said once and where it always was while the section is open`, async () => {
    await start()
    await failsNow()
    const line = own === 'emote-error'
    assert.deepEqual([inManage(), stage.shown], ['', line ? [] : [`${own}broke`]])
    if (line) assert.equal(propsAt(own).children, 'broke')
  })

  test(`${what}: a page that is left and another account hear nothing`, async () => {
    await start()
    await shut()
    await move('/elsewhere')
    await failsNow()
    assert.deepEqual(stage.shown, [])
    leave()
    for (const next of ['eve', null]) {
      store.set(auth.meAtom, 'ann')
      await start()
      await shut()
      store.set(auth.meAtom, next)
      await settle()
      await failsNow()
      assert.deepEqual(stage.shown, [])
      leave()
    }
  })
}

const UNANSWERED = OWN.filter(([, , , ask]) => ask && !/automod\$|words\$|keepers|shield/.test(ask.source))
const givesUp = async (ask: RegExp) => {
  lost = [ask, () => { throw new DOMException('The operation timed out.', 'TimeoutError') }]
  await land()
  lost = null
}

for (const [what, words, own, ask, work] of UNANSWERED) {
  test(`${what}: no answer is told once, with the window open, closed and at another section`, async () => {
    for (const [then, inside] of [[async () => undefined, false], [shut, false], [() => press('manage-tab-members'), true]] as const) {
      slow = ask
      await work()
      await then()
      await givesUp(ask!)
      const within = has('group-manage') ? inManage() : ''
      const told = [within, ...stage.shown, own === 'emote-error' && has(own) ? String(propsAt(own).children) : ''].join('')
      assert.match(told, new RegExp(`${then === shut ? '^group-action-error: ' : ''}(${words}: )?no answer$`))
      assert.equal(within !== '', inside)
      leave()
    }
  })

  test(`${what}: no answer is not told to the next account, with the window open or closed`, async () => {
    for (const closes of [false, true]) {
      store.set(auth.meAtom, 'ann')
      slow = ask
      await work()
      if (closes) await shut()
      store.set(auth.meAtom, 'eve')
      await pass(500)
      said.length = 0
      await givesUp(ask!)
      assert.deepEqual([stage.shown, has('group-manage') ? inManage() : ''], [[], ''])
      assert.equal(said.filter((one) => /timeouts|bans|emotes$|words/.test(one)).length, 0)
      leave()
    }
  })
}

const LEADS: Record<string, string> = {
  'a timeout is not lifted': 'timeout of bob not lifted',
  'a name is not banned': 'dan not banned',
  'a name is not unbanned': 'cat not unbanned',
  'a filter word is not removed': 'filter word not removed',
  'a timeout is not extended': 'timeout of bob not extended',
  'an emote is not renamed': 'emote name not saved',
  'an emote is not deleted': 'emote not deleted'
}
for (const [what, words, , ask, work] of UNANSWERED) {
  const gone = async () => {
    slow = ask
    await work()
    await shut()
    await move('/home')
  }

  test(`${what}: no answer after the group is left: told once, by name, on the page you are on`, async () => {
    await gone()
    await givesUp(ask!)
    assert.deepEqual([stage.shown, notice.group, notice.lead], [[`group-action-error: ${words}: no answer`], 'slop', LEADS[what]])
    flushSync(() => notice.close!())
    await move('/groups/slop')
    await move('/home')
    assert.deepEqual(stage.shown, [])
  })

  test(`${what}: done after the group is left: nothing is told`, async () => {
    await gone()
    await land()
    assert.deepEqual(stage.shown, [])
  })

  test(`${what}: no answer after the group is left: nothing is told to the next account`, async () => {
    await gone()
    store.set(auth.meAtom, 'eve')
    await givesUp(ask!)
    assert.deepEqual(stage.shown, [])
  })
}

test('a lift without an answer leaves the row of a timeout made longer since', async () => {
  await inTab('timeouts')
  slow = /^DELETE .*\/timeout\/bob$/
  await press('timeouts-lift-bob')
  await pressWith('aria-label', 'extend bob')
  await pressWith('data-pick', '600')
  await givesUp(slow)
  assert.deepEqual([stage.shown, has('timeouts-lift-bob')], [[], true])
})

const LIFT = (name: string) => new RegExp(`^DELETE .*/timeout/${name}$`)
const EXTEND = /^POST .*\/timeout$/
const outOf = async (...work: [string, 'lift' | 'extend'][]) => {
  timed = ['bob', 'dan']
  await inTab('timeouts')
  slow = /timeout(\/\w+)?$/
  for (const [name, what] of work) {
    if (what === 'lift') await press(`timeouts-lift-${name}`)
    else {
      await pressWith('aria-label', `extend ${name}`)
      await pressWith('data-pick', '600')
    }
  }
  assert.equal(waits.length, work.length)
}
const refuses = async (ask: RegExp, why: string) => {
  const [held] = waits.splice(waits.findIndex((one) => ask.test(one.ask)), 1)
  refused = ask
  refusal = { error: why }
  held!.go()
  await pass(500)
  refused = null
}
const oneByOne = async (...all: string[]) => {
  for (const words of all) {
    assert.deepEqual(stage.shown, [`timeouts-error-dialog: ${words}`])
    flushSync(() => notice.close!())
    await settle()
  }
  assert.deepEqual([stage.shown, inManage()], [[], ''])
}

test('two people whose lifts fail are both told, the second after ok on the first', async () => {
  await outOf(['bob', 'lift'], ['dan', 'lift'])
  await refuses(LIFT('bob'), 'first')
  await refuses(LIFT('dan'), 'second')
  await oneByOne('lift timeout bob: first', 'lift timeout dan: second')
})

test('a lift and an extension of one person that fail are both told, the second after ok on the first', async () => {
  await outOf(['bob', 'lift'], ['bob', 'extend'])
  await refuses(LIFT('bob'), 'first')
  await refuses(EXTEND, 'second')
  await oneByOne('lift timeout bob: first', 'extend timeout bob: second')
})

test('two people whose lifts fail for the same reason each have a notice with their name', async () => {
  await outOf(['bob', 'lift'], ['dan', 'lift'])
  await refuses(LIFT('dan'), 'same')
  await refuses(LIFT('bob'), 'same')
  await oneByOne('lift timeout dan: same', 'lift timeout bob: same')
})

test('a lift that fails again with the words that are up is not told again', async () => {
  await outOf(['bob', 'lift'])
  await refuses(LIFT('bob'), 'same')
  await press('timeouts-lift-bob')
  await refuses(LIFT('bob'), 'same')
  await oneByOne('lift timeout bob: same')
})

test('of one person who waits only the newest failure is told, a lift or an extension alike', async () => {
  for (const [older, newer] of [['lift', 'extend'], ['extend', 'lift']] as const) {
    await outOf(['bob', 'lift'], ['dan', older], ['dan', newer])
    await refuses(LIFT('bob'), 'first')
    for (const [what, why] of [[older, 'older'], [newer, 'newer']] as const) await refuses(what === 'lift' ? LIFT('dan') : EXTEND, why)
    await oneByOne('lift timeout bob: first', `${newer} timeout dan: newer`)
    leave()
  }
})

test('an error of manage is also said where the channel is gone', async () => {
  await manage('/groups/slop/one', 'channels')
  heard({ what: 'unchannel', channel: 'one', uid: 'one' })
  await settle()
  slow = /^POST /
  await press('manage-channel-add')
  await shut()
  await fails()
  assert.deepEqual(stage.shown, ['group-action-error: not added: broke'])
})

const makeLate = async () => {
  await arrive('/groups')
  await press('groups-empty-create')
  await fillGroup()
}

test('a group that is refused after its window closed says so on the page', async () => {
  await makeLate()
  await shutOne(SHUT.make)
  await fails()
  assert.deepEqual(stage.shown, ['groups-join-error: not made: broke'])
  assert.equal(store.get(servers.groupsStatusAtom), '')
})

test('a group that is refused says so in its window while that is open', async () => {
  await makeLate()
  await fails()
  assert.deepEqual([stage.shown, propsAt('groups-make-status').children], [[], 'not made: broke'])
})

test('a refused group says nothing in a newer create window, and nothing on a page opened after it', async () => {
  await makeLate()
  await shutOne(SHUT.make)
  await press('groups-empty-create')
  await fails()
  assert.deepEqual([stage.shown, has('groups-make'), has('groups-make-status')], [['groups-join-error: not made: broke'], true, false])
  leave()

  await makeLate()
  await shutOne(SHUT.make)
  await move('/elsewhere')
  await fails()
  await move('/groups')
  assert.deepEqual(stage.shown, [])
})

for (const [what, kinds, words] of [
  ['picture', ['icon'], 'picture not saved: broke'],
  ['banner', ['banner'], 'banner not saved: broke'],
  ['picture and banner', ['icon', 'banner'], 'pictures not saved: broke']
] as const)
  for (const closes of [true, false])
    test(`a new group whose ${what} fails says so ${closes ? 'on the page once the window is gone' : 'in the window that is open'}`, async () => {
      await arrive('/groups')
      await press('groups-empty-create')
      type('groups-make-name', 'new')
      type('groups-make-badge', 'nw')
      for (const kind of kinds) picks[`groups-make-${kind}-pick`]!(new File(['x'], 'a.png', { type: 'image/png' }))
      await settle()
      await submit('groups-make-name')
      await pass(500)
      assert.equal(uploads.length, kinds.length)
      if (closes) await shutOne(SHUT.make)
      for (const up of uploads.splice(0)) Object.assign(up, { status: 400, responseText: '{"error":"broke"}' }).onload!()
      await pass(500)
      assert.deepEqual(stage.shown, closes ? [`groups-join-error: ${words}`] : kinds.map(() => 'broke'))
      assert.equal(at, '/groups')
    })

const saveKey = async () => {
  flushSync(() => void keys.save!.save())
  await settle()
}
const openOne = async () => {
  await inChannels()
  await press('channel-open-one')
}

test('what is changed in a channel while it is saved stays, and is still unsaved', async () => {
  await openOne()
  await press('channel-cooldown-15')
  slow = /\/cooldown$/
  await saveKey()
  type('channel-name', 'typed')
  await press('channel-role-red')
  await press('channel-cooldown-30')
  await land()
  assert.deepEqual([propsAt('channel-name').value, propsAt('channel-role-red')['aria-pressed'], propsAt('channel-cooldown-30')['aria-pressed'], keys.save!.dirty], ['typed', true, true, true])
})

const NAME_TAKEN = () => ({ ...roomOf('slop'), channels: [channelOf('general'), channelOf('solo', { uid: 'one' }), channelOf('one', { uid: 'two' })] })

test('who sees a channel is asked for the channel that was opened, not for the one that took its name', async () => {
  await openOne()
  await press('channel-role-red')
  room = NAME_TAKEN()
  said.length = 0
  await submit('channel-name')
  await pass(300)
  assert.equal(meantFor, 'one')
  assert.ok(said.includes('GET /api/groups/slop'), 'the group is read again')
  assert.deepEqual([propsAt('channel-name').value, lit('role-red')], ['solo', [true]])
})

test('an open channel nobody touched closes when somebody else renames it', async () => {
  await openOne()
  room = NAME_TAKEN()
  heard({ what: 'channel_renamed', channel: 'one', name: 'solo', uid: 'one' })
  await pass(300)
  assert.equal(has('channel-name'), false)
})

test('an open channel with a choice made in it stays the one that was opened when another one takes its name', async () => {
  await openOne()
  await press('channel-role-red')
  room = NAME_TAKEN()
  heard({ what: 'channel_renamed', channel: 'one', name: 'solo', uid: 'one' })
  heard({ what: 'channel_renamed', channel: 'two', name: 'one', uid: 'two' })
  await pass(300)
  assert.deepEqual([propsAt('channel-name').value, lit('role-red')], ['solo', [true]])
  await submit('channel-name')
  assert.deepEqual([seers.at(-1), meantFor], [['red'], 'one'])
  await press('channel-open-one')
  assert.equal(propsAt('channel-role-red')['aria-pressed'], false)
  await press('channel-role-blue')
  await submit('channel-name')
  assert.deepEqual([seers.at(-1), meantFor], [['blue'], 'two'])
})

type ByOther = { roles?: string[]; cooldown?: number; hidden?: boolean }
const byOther = ({ roles, cooldown, hidden }: ByOther) => {
  room = {
    ...room,
    channels: room.channels.map((one) => (one.name === 'one' ? { ...one, ...(cooldown !== undefined && { cooldown }), ...(hidden !== undefined && { hidden }) } : one)),
    roles: room.roles.map((one) => (roles ? { ...one, channels: roles.includes(one.id) ? ['one'] : [] } : one)) as never
  }
}
const elsewhere = async (change: ByOther) => {
  byOther(change)
  heard({ what: 'seers' })
  await pass(300)
}
const lit = (...ids: string[]) => ids.map((id) => propsAt(`channel-${id}`)['aria-pressed'] as unknown as boolean)
const MINE: [() => unknown, string][] = [
  [() => type('channel-name', 'solo'), 'one "solo"'],
  [() => press('channel-cooldown-15'), 'one/cooldown 15'],
  [() => press('channel-role-blue'), 'one/roles ["blue"]']
]
const THEIRS: ByOther[] = [{ roles: ['red'] }, { cooldown: 60 }, { roles: ['red'], cooldown: 60 }]

for (const [i, [change, sent]] of MINE.entries())
  for (const [n, by] of THEIRS.entries())
    test(`saving a channel sends only what you changed ${i}.${n}`, async () => {
      await openOne()
      await elsewhere(by)
      await change()
      await submit('channel-name')
      await pass(300)
      const lists = by.roles && sent.includes('/roles') ? 'one/roles ["red","blue"]' : sent
      assert.deepEqual([puts, parts], [[lists], sent.includes('/roles') ? [{ add: ['blue'], remove: [] }] : []])
      assert.equal(has('channel-name'), false)
    })

for (const hidden of [false, true])
  test(`an open channel nobody touched shows the role another owner gives it${hidden ? ', also when it was hidden' : ''}, and the cooldown`, async () => {
    if (hidden) byOther({ hidden: true })
    await openOne()
    await elsewhere({ roles: ['red'], cooldown: 60, hidden: false })
    assert.deepEqual([lit('seers-everyone', 'role-red', 'cooldown-0', 'cooldown-60'), keys.save!.dirty], [[false, true, false, true], false])
  })

test('an open channel nobody touched shows the role of a save made before cancel once that is stored', async () => {
  byOther({ hidden: true })
  await openOne()
  slow = /^PUT /
  await press('channel-role-red')
  await saveKey()
  await press('channel-cancel')
  await press('channel-open-one')
  assert.deepEqual(lit('seers-everyone', 'role-red'), [false, true])
  byOther({ roles: ['red'], hidden: false })
  await land()
  assert.deepEqual([lit('seers-everyone', 'role-red'), keys.save!.dirty], [[false, true], false])
})

const keptInOne = () => room.roles.filter((one) => (one.channels as string[]).includes('one')).map((one) => one.id).sort()
for (const by of ['the keys', 'the button'])
  test(`a role ticked in an open channel stays when another owner keeps it to theirs, their role lights beside it and the cooldown follows, and her save adds hers alone, saved by ${by}`, async () => {
    await openOne()
    await press('channel-role-blue')
    await elsewhere({ roles: ['red'], cooldown: 60 })
    assert.deepEqual(lit('role-red', 'role-blue', 'cooldown-60'), [true, true, true])
    storing = true
    await (by === 'the keys' ? saveKey() : submit('channel-name'))
    await pass(500)
    assert.deepEqual([puts, parts, keptInOne(), inWindow()], [['one/roles ["blue","red"]'], [{ add: ['blue'], remove: [] }], ['blue', 'red'], ''])
  })

const openToThree = (roles: string[] = []) => {
  room = { ...room, roles: [...room.roles, role('green')] }
  byOther({ roles })
}
const fourLit = () => lit('seers-everyone', 'role-red', 'role-blue', 'role-green')
for (const by of ['the keys', 'the button'])
  for (const [what, steps, shown, sent, stored] of [
    ['their role taken off by her is taken off', [{ roles: ['green'] }, 'green'], [false, false, true, false], { add: ['blue'], remove: ['green'] }, ['blue']],
    ['their role taken off by her stays off when they add another', [{ roles: ['green'] }, 'green', { roles: ['red', 'green'] }], [false, true, true, false], { add: ['blue'], remove: ['green'] }, ['blue', 'red']],
    ['their role goes dark when they take it off for another', [{ roles: ['green'] }, { roles: ['red'] }], [false, true, true, false], { add: ['blue'], remove: [] }, ['blue', 'red']],
    ['their role goes dark when they open the channel again', [{ roles: ['green'] }, { roles: [] }], [false, false, true, false], { add: ['blue'], remove: [] }, ['blue']],
    ['hers stays when they pick it too and take it off again', [{ roles: ['blue', 'green'] }, { roles: ['green'] }], [false, false, true, true], { add: ['blue'], remove: [] }, ['blue', 'green']],
    ['hers taken back leaves theirs and nothing is sent', [{ roles: ['green'] }, 'blue'], [false, false, false, true], null, ['green']],
    ['everyone pressed after that is the whole pick', [{ roles: ['green'] }, 'everyone'], [true, false, false, false], undefined, []],
    ['everyone pressed and then hers is the whole pick and takes theirs off', ['everyone', 'blue', { roles: ['green'] }], [false, false, true, false], { add: ['blue'], remove: ['green'] }, ['blue']]
  ] as [string, (string | ByOther)[], boolean[], object | null | undefined, string[]][])
    test(`a role ticked in an open channel another owner then keeps to theirs: ${what}, saved by ${by}`, async () => {
      openToThree()
      await openOne()
      if (steps[0] !== 'everyone') await press('channel-role-blue')
      for (const step of steps) await (typeof step === 'string' ? press(step === 'everyone' ? 'channel-seers-everyone' : `channel-role-${step}`) : elsewhere(step))
      assert.deepEqual(fourLit(), shown)
      storing = true
      await (by === 'the keys' ? saveKey() : submit('channel-name'))
      await pass(500)
      assert.deepEqual([parts, keptInOne(), inWindow()], [sent === null ? [] : [sent], stored, ''])
    })

for (const by of ['the keys', 'the button']) {
  const save = () => (by === 'the keys' ? saveKey() : submit('channel-name'))
  const presses = async (steps: (string | ByOther)[]) => {
    openToThree()
    await openOne()
    for (const step of steps) await (typeof step === 'string' ? press(step === 'everyone' ? 'channel-seers-everyone' : `channel-role-${step}`) : elsewhere(step))
  }
  for (const [what, steps, shown, sent, stored] of [
    ['once', ['everyone', { roles: ['green'] }], [false, false, false, true], [], ['green']],
    ['twice', ['everyone', 'everyone', { roles: ['green'] }], [false, false, false, true], [], ['green']],
    ['and a role ticked after theirs is added to it', ['everyone', { roles: ['green'] }, 'blue'], [false, false, true, true], [{ add: ['blue'], remove: [] }], ['blue', 'green']],
    ['and pressed again over theirs it is sent', ['everyone', { roles: ['green'] }, 'everyone'], [true, false, false, false], [undefined], []]
  ] as [string, (string | ByOther)[], boolean[], (object | undefined)[], string[]][])
    test(`everyone pressed in a channel that is open already changes nothing and a role another owner gives after it lights: pressed ${what}, saved by ${by}`, async () => {
      await presses(steps)
      assert.deepEqual(fourLit(), shown)
      storing = true
      await save()
      await pass(500)
      assert.deepEqual([parts, keptInOne(), inWindow()], [sent, stored, ''])
    })

  for (const again of [false, true])
    test(`everyone pressed${again ? ' twice' : ''} after a role ticked in an open channel is sent over a role another owner gives after it, saved by ${by}`, async () => {
      await presses(['blue', 'everyone', ...(again ? ['everyone'] : []), { roles: ['green'] }])
      assert.deepEqual(fourLit(), [true, false, false, false])
      storing = true
      await save()
      await pass(500)
      assert.deepEqual([puts, parts, keptInOne(), inWindow()], [['one/roles []'], [undefined], [], ''])
    })

  test(`everyone pressed after a role ticked in an open channel and left for the role another owner gave keeps the form open with their role and says so, and everyone pressed again is sent, saved by ${by}`, async () => {
    await presses(['blue', 'everyone', { roles: ['green'] }])
    lost = [/^PUT /, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
    await save()
    await pass(1000)
    lost = null
    assert.deepEqual([puts, fourLit(), inWindow()], [['one/roles []'], [false, false, false, true], 'channel visibility not saved: changed somewhere else'])
    await press('channel-seers-everyone')
    puts.length = 0
    storing = true
    await save()
    await pass(1000)
    assert.deepEqual([puts, keptInOne(), inWindow(), has('channel-name')], [['one/roles []'], [], '', by === 'the keys'])
  })

  test(`a role ticked in an open channel another owner hides and then keeps to theirs stays beside their role and is added to it, saved by ${by}`, async () => {
    await presses(['blue', { roles: [], hidden: true }, { roles: ['green'], hidden: false }])
    assert.deepEqual(fourLit(), [false, false, true, true])
    storing = true
    await save()
    await pass(500)
    assert.deepEqual([parts, keptInOne(), inWindow()], [[{ add: ['blue'], remove: [] }], ['blue', 'green'], ''])
  })
}

test('a channel that was changed only elsewhere has nothing to save', async () => {
  await openOne()
  await elsewhere({ roles: ['red'], cooldown: 60 })
  assert.equal(keys.save!.dirty, false)
  await submit('channel-name')
  assert.deepEqual(puts, [])
})

test('a choice taken back in the form is not a change and follows another owner, and everyone pressed after that is sent over their role', async () => {
  const now = () => [lit('seers-everyone', 'role-red', 'role-blue', 'cooldown-60'), keys.save!.dirty]
  await openOne()
  await press('channel-role-red')
  await press('channel-role-red')
  await press('channel-cooldown-15')
  await press('channel-cooldown-0')
  assert.deepEqual(now(), [[true, false, false, false], false])
  await elsewhere({ roles: ['blue'], cooldown: 60 })
  assert.deepEqual(now(), [[false, false, true, true], false])
  await press('channel-role-red')
  await press('channel-seers-everyone')
  assert.deepEqual(now(), [[true, false, false, true], true])
  await submit('channel-name')
  await pass(500)
  assert.deepEqual([puts, has('channel-name'), inWindow()], [['one/roles []'], false, ''])
})

for (const atOnce of [false, true])
  test(`settings: a role pressed on and off while a name is saved${atOnce ? ' at once' : ''} follows to the one another owner kept the channel to`, async () => {
    await openOne()
    slow = /^PUT /
    await pickAndSave('channel-cooldown-15')
    await press('channel-cancel')
    await press('channel-open-one')
    await nameAndSave('news')
    await press('channel-role-red')
    await press('channel-role-red')
    await elsewhere({ roles: ['blue'], cooldown: 15 })
    if (atOnce) breaksOnce()
    await answeredInOrder()
    await pass(1000)
    assert.deepEqual([rolePuts(), has('channel-name'), stage.shown, inWindow()], [[], false, [], ''])
  })

test('everyone pressed after a role stays lit when another owner keeps the channel to a role', async () => {
  await openOne()
  await press('channel-role-red')
  await press('channel-seers-everyone')
  await elsewhere({ roles: ['blue'] })
  assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), [true, false, false])
})

test('a cooldown put back while a name is saved follows another owner, and the form closes', async () => {
  await openOne()
  slow = /^PUT /
  await nameAndSave('news')
  await press('channel-cooldown-15')
  await press('channel-cooldown-0')
  await elsewhere({ cooldown: 60 })
  await answeredInOrder()
  await pass(1000)
  assert.deepEqual([puts, has('channel-name'), stage.shown, inWindow()], [['one "news"'], false, [], ''])
})

test('a cooldown put back after its save is out stays when another owner changes it', async () => {
  await openOne()
  slow = /^PUT /
  await press('channel-cooldown-15')
  await saveKey()
  await press('channel-cooldown-0')
  byOther({ cooldown: 15 })
  await answeredInOrder()
  await elsewhere({ cooldown: 30 })
  assert.deepEqual([lit('cooldown-0', 'cooldown-15', 'cooldown-30'), keys.save!.dirty], [[true, false, false], true])
})

test('a role pressed on and off stays as it is when another owner hides the channel, and the next save asks', async () => {
  await openOne()
  await press('channel-role-red')
  await press('channel-role-red')
  await elsewhere({ roles: [], hidden: true })
  await press('channel-cooldown-15')
  await submit('channel-name')
  await pass(500)
  assert.deepEqual([rolePuts(), lit('role-red', 'role-blue')], [[], [false, false]])
})

test('every save of a channel that stays open sends only what changed since the one before', async () => {
  await openOne()
  await press('channel-cooldown-15')
  slow = /\/cooldown$/
  await saveKey()
  await elsewhere({ roles: ['red'] })
  await land()
  await elsewhere({ cooldown: 60 })
  assert.equal(keys.save!.dirty, false)
  await press('channel-role-blue')
  await saveKey()
  await elsewhere({ roles: [] })
  await press('channel-cooldown-30')
  await submit('channel-name')
  assert.deepEqual(puts, ['one/cooldown 15', 'one/roles ["red","blue"]', 'one/cooldown 30'])
  assert.deepEqual(parts, [{ add: ['blue'], remove: [] }])
})

test('a channel save that failed half way sends the rest the next time, and nothing twice', async () => {
  await openOne()
  await press('channel-role-red')
  await press('channel-cooldown-15')
  type('channel-name', 'solo')
  refused = /\/channels\/one$/
  await submit('channel-name')
  assert.deepEqual(puts.splice(0), ['one/roles ["red"]', 'one/cooldown 15', 'one "solo"'])
  await elsewhere({ roles: ['red', 'blue'], cooldown: 60 })
  refused = null
  await submit('channel-name')
  assert.deepEqual(puts, ['one "solo"'])
})

test('what a failed channel save did not bring over is sent again', async () => {
  await openOne()
  await press('channel-role-red')
  await press('channel-cooldown-15')
  for (const [what, sent] of [
    [/\/(roles|cooldown)$/, ['one/roles ["red"]', 'one/cooldown 15']],
    [/\/cooldown$/, ['one/roles ["red"]', 'one/cooldown 15']],
    [null, ['one/cooldown 15']]
  ] as const) {
    refused = what
    await submit('channel-name')
    assert.deepEqual(puts.splice(0), sent)
  }
  assert.equal(has('channel-name'), false)
})

const noLink = (): Response => {
  throw new TypeError('Failed to fetch')
}
const NO_ANSWER: [string, () => Response][] = [
  ['a lost link', noLink],
  ['a 503', () => says(503, { error: 'database error' })],
  ['half an answer', () => new Response('{"cha', { status: 200 })]
]
const TAKEN_BACK: [string, string, ByOther, string, string, string, ByOther][] = [
  ['roles', 'seers-everyone', { roles: [] }, 'one/roles []', 'role-red', 'one/roles ["red"]', { roles: ['blue'] }],
  ['cooldown', 'cooldown-0', { cooldown: 0 }, 'one/cooldown 0', 'cooldown-60', 'one/cooldown 60', { cooldown: 15 }]
]
const saveLost = async (part: string, answer: () => Response) => {
  lost = [new RegExp(`/${part}$`), answer]
  await submit('channel-name')
  lost = null
}

for (const [part, press1, arrived, sent, back, again, theirs] of TAKEN_BACK) {
  for (const [how, answer] of part === 'roles' ? NO_ANSWER : NO_ANSWER.slice(0, 2))
    for (const heardAt of ['before', 'after', 'never'])
      test(`${part}: a choice taken back after ${how} is sent, the change is heard ${heardAt}`, async () => {
        byOther({ roles: ['red'], cooldown: 60 })
        await openOne()
        await press(`channel-${press1}`)
        await saveLost(part, answer)
        assert.deepEqual([puts.splice(0), has('channel-name')], [answer === noLink ? [sent, sent] : [sent], true])
        if (heardAt === 'before') await elsewhere(arrived)
        await press(`channel-${back}`)
        if (heardAt === 'after') await elsewhere(arrived)
        assert.equal(keys.save!.dirty, true)
        await submit('channel-name')
        await pass(300)
        assert.deepEqual([puts, has('channel-name')], [[again], false])
      })

  test(`${part}: a choice taken back after a save that did not arrive leaves what another owner changed`, async () => {
    byOther({ roles: ['red'], cooldown: 60 })
    await openOne()
    await press(`channel-${press1}`)
    await saveLost(part, NO_ANSWER[0]![1])
    await elsewhere(theirs)
    await press(`channel-${back}`)
    assert.equal(keys.save!.dirty, false)
    type('channel-name', 'solo')
    await submit('channel-name')
    assert.deepEqual([puts, has('channel-name')], [[sent, sent, 'one "solo"'], false])
  })

  test(`${part}: a choice taken back after a clear refusal is not sent`, async () => {
    byOther({ roles: ['red'], cooldown: 60 })
    await openOne()
    await press(`channel-${press1}`)
    refused = new RegExp(`/${part}$`)
    await submit('channel-name')
    refused = null
    await press(`channel-${back}`)
    assert.equal(keys.save!.dirty, false)
    await submit('channel-name')
    assert.deepEqual([puts, has('channel-name')], [[sent], false])
  })

  test(`${part}: a choice taken back is sent until it is answered, and once`, async () => {
    byOther({ roles: ['red'], cooldown: 60 })
    await openOne()
    await press(`channel-${press1}`)
    await saveLost(part, NO_ANSWER[0]![1])
    await press(`channel-${back}`)
    await saveLost(part, NO_ANSWER[1]![1])
    refused = new RegExp(`/${part}$`)
    await submit('channel-name')
    refused = null
    assert.deepEqual([puts.splice(0), keys.save!.dirty], [[sent, sent, again, again], true])
    await saveKey()
    assert.equal(keys.save!.dirty, false)
    await elsewhere(arrived)
    assert.equal(keys.save!.dirty, false)
    await submit('channel-name')
    assert.deepEqual(puts, [again])
  })
}

test('a cooldown taken back is not sent over one that was changed elsewhere while the roles were saved', async () => {
  byOther({ cooldown: 60 })
  await openOne()
  await press('channel-cooldown-0')
  await saveLost('cooldown', NO_ANSWER[0]![1])
  await press('channel-cooldown-60')
  await press('channel-role-red')
  puts.length = 0
  slow = /\/roles$/
  await submit('channel-name')
  heard({ what: 'channel_cooldown', channel: 'one', cooldown: 15 })
  await land()
  assert.deepEqual([puts, has('channel-name')], [['one/roles ["red"]'], false])
})

for (const early of [false, true])
  test(`a role taken back after a save without an answer asks for a pick${early ? ', also when the save is heard' : ''}`, async () => {
    byOther({ hidden: true })
    await openOne()
    await press('channel-role-red')
    await saveLost('roles', NO_ANSWER[0]![1])
    await press('channel-role-red')
    if (early) await elsewhere({ roles: ['red'], hidden: false })
    puts.length = 0
    await submit('channel-name')
    assert.deepEqual([puts, has('channel-name'), inWindow()], [[], true, 'channel visibility not saved: pick everyone or a role'])
    assert.deepEqual(lit('seers-everyone', 'role-red'), [false, early])
    await press('channel-seers-everyone')
    await submit('channel-name')
    assert.deepEqual([puts, has('channel-name')], [['one/roles []'], false])
  })

const redTwice = async (how: 'answered' | 'heard first' | 'sent at once') => {
  byOther({ hidden: true })
  await openOne()
  slow = /^PUT /
  if (how === 'sent at once') {
    type('channel-name', 'solo')
    await submit('channel-name')
  }
  await press('channel-role-red')
  await submit('channel-name')
  if (how === 'sent at once') {
    lost = [/^PUT /, noLink]
    waits.splice(0)[0]!.go()
    await pass(500)
    lost = null
  }
  const out = waits.splice(0)
  slow = null
  puts.length = 0
  return async () => {
    if (how === 'heard first') {
      await elsewhere({ roles: ['red'], hidden: false })
      assert.deepEqual(lit('seers-everyone', 'role-red'), [false, false])
    }
    for (const { go } of out) go()
    await pass(1000)
  }
}

for (const how of ['answered', 'heard first', 'sent at once'] as const) {
  const sent = [...(how === 'sent at once' ? ['one "solo"'] : []), 'one/roles ["red"]']
  test(`a role taken back in a hidden channel while its save is out does not open it to everyone, the save ${how}`, async () => {
    const ends = await redTwice(how)
    await press('channel-role-red')
    assert.deepEqual(lit('seers-everyone', 'role-red'), [false, false])
    await submit('channel-name')
    await ends()
    assert.deepEqual([puts.splice(0).sort(), has('channel-name')], [sent, true])
    assert.deepEqual(lit('seers-everyone', 'role-red'), [false, true])
    assert.match(String(inManage()), /pick everyone or a role$/)
    await press('channel-seers-everyone')
    await submit('channel-name')
    assert.deepEqual([puts.map((put) => put.split('/')[1]), has('channel-name')], [['roles []'], false])
  })

  test(`another role picked in a hidden channel while a save is out takes the place of the first, the save ${how}`, async () => {
    const ends = await redTwice(how)
    await press('channel-role-red')
    await press('channel-role-blue')
    await submit('channel-name')
    await ends()
    assert.deepEqual([puts.length, puts.at(-1)!.split('/')[1], parts.at(-1), has('channel-name')], [sent.length + 1, 'roles ["blue"]', { add: ['blue'], remove: ['red'] }, false])
  })
}

const askedToPick = async (how: 'answered' | 'sent at once') => {
  const ends = await redTwice(how)
  await press('channel-role-red')
  await submit('channel-name')
  await ends()
  assert.deepEqual([lit('seers-everyone', 'role-red'), String(inManage()).endsWith('pick everyone or a role')], [[false, true], true])
  puts.length = 0
}

for (const how of ['answered', 'sent at once'] as const) {
  test(`the stored role a form shows after it asked for a pick is saved as it is, the save ${how}`, async () => {
    await askedToPick(how)
    await submit('channel-name')
    assert.deepEqual([puts, has('channel-name'), stage.shown], [[], false, []])
  })

  test(`a name and a cooldown changed after a form asked for a pick are sent, the save ${how}`, async () => {
    await askedToPick(how)
    type('channel-name', 'trio')
    await press('channel-cooldown-30')
    await submit('channel-name')
    assert.deepEqual([puts.map((put) => put.split('/').at(-1)).sort(), has('channel-name')], [[how === 'answered' ? 'one "trio"' : 'solo "trio"', 'cooldown 30'].sort(), false])
  })

  test(`the stored role taken back after a form asked for a pick lights nothing and is asked about again, the save ${how}`, async () => {
    await askedToPick(how)
    await press('channel-role-red')
    assert.deepEqual([puts, lit('seers-everyone', 'role-red')], [[], [false, false]])
    await submit('channel-name')
    assert.deepEqual([puts, has('channel-name'), lit('seers-everyone', 'role-red')], [[], true, [false, true]])
    assert.match(String(inManage()), /pick everyone or a role$/)
  })

  test(`another role picked after a form asked for a pick joins the stored one, the save ${how}`, async () => {
    await askedToPick(how)
    await press('channel-role-blue')
    await submit('channel-name')
    assert.deepEqual([puts.map((put) => put.split('/').at(-1)), parts.at(-1), has('channel-name')], [['roles ["red","blue"]'], { add: ['blue'], remove: [] }, false])
  })
}

test('a role picked while the save that asks for a pick is out is not replaced by the stored one', async () => {
  const ends = await redTwice('sent at once')
  await press('channel-role-red')
  await submit('channel-name')
  await press('channel-role-blue')
  await ends()
  assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), [false, false, true])
  puts.length = 0
  await submit('channel-name')
  assert.deepEqual([puts.map((put) => put.split('/').at(-1)), parts.at(-1)], [['roles ["blue"]'], { add: ['blue'], remove: ['red'] }])
})

for (const first of [false, true])
  test(`a role taken back in a hidden channel is taken away and another owner's role beside it stays${first ? ', given before it was saved' : ''}`, async () => {
    const ends = await redTwice('answered')
    await press('channel-role-red')
    if (first) await elsewhere({ roles: ['blue'], hidden: false })
    await ends()
    await elsewhere({ roles: ['red', 'blue'], hidden: false })
    puts.length = 0
    await submit('channel-name')
    assert.deepEqual([puts.map((put) => put.split('/').at(-1)), parts.at(-1), has('channel-name')], [['roles ["blue"]'], { add: [], remove: ['red'] }, false])
  })

const MEANWHILE: [string, { roles: string[]; hidden: boolean }, boolean[]][] = [
  ['gives it another role', { roles: ['red', 'blue'], hidden: false }, [false, true, true]],
  ['opens it to everyone', { roles: [], hidden: false }, [true, false, false]],
  ['deletes the role', { roles: [], hidden: true }, [false, false, false]]
]

for (const [does, seen, shows] of MEANWHILE)
  test(`a form that asked for a pick shows what is stored when another owner ${does}, and a name alone is sent`, async () => {
    await askedToPick('answered')
    await elsewhere(seen)
    assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), shows)
    type('channel-name', 'solo')
    await submit('channel-name')
    assert.deepEqual([puts, has('channel-name'), stage.shown], [['one "solo"'], false, []])
  })

test('a name alone is sent when the stored role that was taken back is deleted before the form asks for a pick', async () => {
  const ends = await redTwice('answered')
  await press('channel-role-red')
  await ends()
  await elsewhere({ roles: [], hidden: true })
  puts.length = 0
  type('channel-name', 'solo')
  await submit('channel-name')
  assert.deepEqual([puts, has('channel-name'), stage.shown], [['one "solo"'], false, []])
})

const PICKED: [string, string, string, boolean[]][] = [
  ['everyone', 'seers-everyone', 'one/roles []', [true, false]],
  ['a role', 'role-red', 'one/roles ["red"]', [false, true]]
]

for (const [what, id, first, shows] of PICKED) {
  const takenBack = async () => {
    byOther({ hidden: true })
    await openOne()
    slow = /^PUT /
    await press(`channel-${id}`)
    await submit('channel-name')
    if (id === 'seers-everyone') await press('channel-role-red')
    await press('channel-role-red')
    await press('channel-cooldown-30')
    await submit('channel-name')
    assert.deepEqual([waits.length, lit('seers-everyone', 'role-red')], [1, [false, false]])
  }

  test(`${what} picked in a hidden channel and taken back is not sent at once after a break, and is asked about`, async () => {
    await takenBack()
    const [out] = waits.splice(0)
    slow = null
    lost = [/\/roles$/, noLink]
    out!.go()
    await pass(1000)
    lost = null
    assert.deepEqual([puts.splice(0).sort(), has('channel-name')], [['one/cooldown 30', first], true])
    assert.match(String(inManage()), /pick everyone or a role$/)
    await elsewhere(shows[0] ? { roles: [], hidden: false } : { roles: ['red'], hidden: false })
    if (shows[0]) assert.deepEqual([lit('seers-everyone', 'role-red'), inWindow()], [shows, ''])
    await submit('channel-name')
    assert.deepEqual([puts, has('channel-name'), !shows[0] && lit('seers-everyone', 'role-red')], [[], !shows[0], !shows[0] && shows])
  })

  test(`${what} picked in a hidden channel and taken back is not sent when the page goes away`, async () => {
    await takenBack()
    await pageEnds()
    assert.deepEqual(puts, ['one/cooldown 30'])
  })
}

for (const how of ['the button', 'the keys'] as const)
  test(`a second save within half a second after a form asked for a pick does not count, by ${how}`, async () => {
    const again = () => (how === 'the keys' ? saveKey() : submit('channel-name'))
    byOther({ hidden: true })
    await openOne()
    await press('channel-role-red')
    await saveKey()
    await press('channel-role-red')
    puts.length = 0
    await again()
    assert.match(String(inManage()), /pick everyone or a role$/)
    await pass(400)
    await again()
    assert.deepEqual([puts, has('channel-name'), lit('seers-everyone', 'role-red')], [[], true, [false, true]])
    assert.match(String(inManage()), /pick everyone or a role$/)
    await pass(100)
    await submit('channel-name')
    assert.deepEqual([puts, has('channel-name')], [[], false])
  })

const saveLeft = (): Response => {
  lost = null
  return says(409, { error: 'changed somewhere else', code: 'save_left' })
}
const answerAll = async () => {
  slow = null
  for (const { go } of waits.splice(0)) go()
  await pass(1000)
}

const HID: Record<string, 'heard before the pick' | 'heard before the save' | 'heard after the save' | 'heard between two saves'> = {
  'before the role is picked': 'heard before the pick',
  'after the role is picked': 'heard before the save',
  'after the role is saved': 'heard after the save',
  'while the role is being saved': 'heard between two saves'
}
for (const [when, at] of Object.entries(HID))
  test(`a role picked and taken back in a channel another owner hid ${when}, while the form was open, asks for a pick and does not open it`, async () => {
    const hides = async (now: string) => now === at && elsewhere({ roles: [], hidden: true })
    await openOne()
    slow = /^PUT /
    await hides('heard before the pick')
    await press('channel-role-red')
    await hides('heard before the save')
    await submit('channel-name')
    await hides('heard after the save')
    await hides('heard between two saves')
    if (at === 'heard before the save' || at === 'heard between two saves') await elsewhere({ roles: ['red'], hidden: false })
    await press('channel-role-red')
    if (at === 'heard before the pick' || at === 'heard after the save') assert.deepEqual(lit('seers-everyone', 'role-red'), [false, false])
    if (at === 'heard after the save') await elsewhere({ roles: ['red'], hidden: false })
    await submit('channel-name')
    await answerAll()
    assert.deepEqual([puts, has('channel-name')], [['one/roles ["red"]'], true])
    assert.match(inWindow(), /pick everyone or a role$/)
  })

for (const answer of ['everyone', 'role-blue'])
  test(`a channel another owner hid after a role was saved and taken back is not opened by the next save, which asks, and ${answer} picked then is sent`, async () => {
    await openOne()
    slow = /^PUT /
    await pickAndSave('channel-role-red')
    await press('channel-role-red')
    assert.deepEqual(lit('seers-everyone', 'role-red'), [true, false])
    await elsewhere({ roles: [], hidden: true })
    assert.deepEqual(lit('seers-everyone', 'role-red'), [false, false])
    await submit('channel-name')
    byOther({ roles: ['red'], hidden: false })
    await answerAll()
    assert.deepEqual([puts, has('channel-name'), lit('seers-everyone', 'role-red')], [['one/roles ["red"]'], true, [false, true]])
    assert.match(inWindow(), /pick everyone or a role$/)
    await pass(600)
    puts.length = 0
    await press(answer === 'everyone' ? 'channel-seers-everyone' : 'channel-role-blue')
    await submit('channel-name')
    assert.deepEqual([puts, has('channel-name')], [[answer === 'everyone' ? 'one/roles []' : 'one/roles ["red","blue"]'], false])
  })

for (const by of ['the keys', 'the button'])
  for (const answer of ['everyone', 'role-blue'])
    test(`a channel another owner hid after a role was stored and taken back asks at the next save by ${by}, and ${answer} picked then is sent`, async () => {
      const save = by === 'the keys' ? saveKey : () => submit('channel-name')
      await openOne()
      await press('channel-role-red')
      await saveKey()
      await elsewhere({ roles: ['red'] })
      await press('channel-role-red')
      await elsewhere({ roles: [], hidden: true })
      puts.length = 0
      assert.equal(keys.save!.dirty, true)
      await save()
      assert.deepEqual([puts, has('channel-name'), lit('seers-everyone', 'role-red', 'role-blue')], [[], true, [false, false, false]])
      assert.match(inWindow(), /pick everyone or a role$/)
      await pass(600)
      await press(answer === 'everyone' ? 'channel-seers-everyone' : 'channel-role-blue')
      await save()
      assert.deepEqual([puts, by === 'the keys' ? keys.save!.dirty : has('channel-name')], [[answer === 'everyone' ? 'one/roles []' : 'one/roles ["blue"]'], false])
    })

test('a channel another owner hid after a role was saved and taken back is not opened when both saves are sent at once, nor by a name saved after them', async () => {
  await openOne()
  slow = /^PUT /
  await press('channel-role-red')
  await saveKey()
  await press('channel-role-red')
  await elsewhere({ roles: [], hidden: true })
  await saveKey()
  breaksOnce()
  await answerAll()
  await pass(600)
  type('channel-name', 'news')
  await saveKey()
  await pass(600)
  assert.deepEqual([puts.filter((put) => put.endsWith('roles []')), lit('seers-everyone', 'role-red')], [[], [false, false]])
  assert.match(inWindow(), /pick everyone or a role$/)
})

for (const saves of [false, true])
  test(`a channel hidden while its form was open and opened to everyone again is not asked about when a role is ${saves ? 'saved, and another' : ''} picked and taken back`, async () => {
    await openOne()
    await elsewhere({ roles: [], hidden: true })
    await press('channel-role-red')
    if (saves) await saveKey()
    await elsewhere({ roles: [], hidden: false })
    if (saves) await press('channel-role-red')
    await press('channel-role-red')
    assert.deepEqual(lit('seers-everyone', 'role-red'), [true, false])
    puts.length = 0
    await nameAndSave('news')
    assert.deepEqual([puts, has('channel-name')], [['one "news"'], false])
  })

test('a form whose channel another owner hid meanwhile asks for a pick when a role is taken back, and does not open it', async () => {
  byOther({ roles: ['red'] })
  room = counted()
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-cooldown-30')
  await pickAndSave('channel-role-blue')
  await elsewhere({ roles: [], hidden: true })
  lost = [/\/roles$/, saveLeft]
  await answerAll()
  assert.equal((turns.at(-1) as { seen?: number }).seen, 7)
  await press('channel-role-blue')
  slow = /^PUT /
  await submit('channel-name')
  await press('channel-role-blue')
  await submit('channel-name')
  puts.length = 0
  await answerAll()
  assert.deepEqual([puts, has('channel-name'), lit('seers-everyone', 'role-blue')], [['one/roles ["blue"]'], true, [false, true]])
  assert.match(String(inManage()), /pick everyone or a role$/)
})

test('a save of another channel right after a form asked for a pick counts', async () => {
  const ends = await redTwice('answered')
  await press('channel-role-red')
  await submit('channel-name')
  await press('channel-cancel')
  await press('channel-open-two')
  await press('channel-cooldown-30')
  void ends()
  await pass(100)
  puts.length = 0
  await submit('channel-name')
  assert.deepEqual(puts, ['two/cooldown 30'])
})

test('a role picked while the save that asks for a pick is out is saved right after the question', async () => {
  const ends = await redTwice('answered')
  await press('channel-role-red')
  await submit('channel-name')
  await press('channel-role-blue')
  void ends()
  await pass(100)
  puts.length = 0
  await submit('channel-name')
  assert.deepEqual([puts, parts.at(-1)], [['one/roles ["blue"]'], { add: ['blue'], remove: ['red'] }])
})

test('a role another owner picked is not taken away with the one that was left for it', async () => {
  const ends = await redTwice('answered')
  await elsewhere({ roles: ['blue'], hidden: false })
  await press('channel-role-red')
  lost = [/\/roles$/, saveLeft]
  await ends()
  room = { ...room, roles: [...room.roles, role('green')] }
  await elsewhere({ roles: ['blue', 'green'], hidden: false })
  puts.length = 0
  type('channel-name', 'solo')
  await submit('channel-name')
  assert.deepEqual([puts, has('channel-name'), lit('role-blue', 'role-green')], [['one "solo"'], true, [true, true]])
  assert.match(inWindow(), /pick everyone or a role$/)
  await pass(500)
  await submit('channel-name')
  assert.deepEqual([puts, has('channel-name')], [['one "solo"'], false])
})

test("another owner's role stays when the save that took one back away beside it was lost", async () => {
  const ends = await redTwice('answered')
  await press('channel-role-red')
  await submit('channel-name')
  await elsewhere({ roles: ['red', 'blue'], hidden: false })
  lost = [/\/roles$/, noLink]
  await ends()
  lost = null
  room = { ...room, roles: [...room.roles, role('green')] }
  await elsewhere({ roles: ['blue', 'green'], hidden: false })
  puts.length = 0
  await submit('channel-name')
  assert.deepEqual([puts, parts.at(-1), has('channel-name')], [['one/roles ["blue","green"]'], { add: [], remove: ['red'] }, false])
})

test('a role taken back is asked about when the channel was opened again before the connection broke', async () => {
  const ends = await redTwice('answered')
  await press('channel-role-red')
  await submit('channel-name')
  await press('channel-cancel')
  await press('channel-open-one')
  type('channel-name', 'solo')
  await submit('channel-name')
  lost = [/\/roles$/, () => {
    lost = null
    byOther({ roles: ['red'], hidden: false })
    return noLink()
  }]
  await ends()
  assert.equal(has('channel-name'), true)
  assert.match(String(inManage()), /pick everyone or a role$/)
})

test('a hidden channel another owner gives a role does not light everyone in a form nobody touched', async () => {
  byOther({ hidden: true })
  await openOne()
  await elsewhere({ roles: ['blue'], hidden: false })
  assert.deepEqual(lit('seers-everyone'), [false])
})

test('everyone saved before cancel in a hidden channel is lit in the form opened again when the name beside it is refused', async () => {
  byOther({ hidden: true })
  const held = await carriedAtOnce(() => pickAndSave('channel-seers-everyone'), () => nameAndSave('second'))
  lost = [PUT_ONE, () => says(409, { error: 'name taken' })]
  await goAll(held)
  lost = null
  assert.match(inWindow(), /name taken$/)
  assert.deepEqual([puts.filter((put) => put.includes('roles')), lit('seers-everyone', 'role-red')], [['one/roles []'], [true, false]])
})

test('the form opened again closes once its save is stored together with everyone saved before cancel in a hidden channel', async () => {
  byOther({ hidden: true })
  await goAll(await carriedAtOnce(() => pickAndSave('channel-seers-everyone'), () => pickAndSave('channel-cooldown-30')))
  assert.deepEqual([puts, has('channel-name'), stage.shown, inWindow()], [['one/roles []', 'one/cooldown 30'], false, [], ''])
})

test('a role picked and taken back in the form opened again leaves the role saved before cancel and asks for nothing', async () => {
  byOther({ hidden: true })
  const held = await carriedAtOnce(() => pickAndSave('channel-role-red'), () => pickAndSave('channel-role-blue', 'channel-role-blue', 'channel-cooldown-30'))
  await goAll(held)
  assert.deepEqual([puts, has('channel-name'), stage.shown, inWindow()], [['one/roles ["red"]', 'one/cooldown 30'], false, [], ''])
})

for (const beside of ['the cooldown saved by key', 'a refused name'])
  test(`a role saved before cancel in a hidden channel and stored beside ${beside} lights nothing when it is taken back in the form opened again, and is asked about`, async () => {
    const key = beside === 'the cooldown saved by key'
    byOther({ hidden: true })
    const held = await carriedAtOnce(() => pickAndSave('channel-role-red'), async () => {
      if (!key) return nameAndSave('second')
      await press('channel-cooldown-30')
      await saveKey()
    })
    if (!key) lost = [PUT_ONE, () => says(409, { error: 'name taken' })]
    await goAll(held)
    lost = null
    assert.deepEqual(lit('seers-everyone', 'role-red'), [false, true])
    await press('channel-role-red')
    assert.deepEqual(lit('seers-everyone', 'role-red'), [false, false])
    puts.length = 0
    await submit('channel-name')
    assert.deepEqual([puts.filter((put) => put.includes('roles')), has('channel-name')], [[], true])
    assert.match(inWindow(), /pick everyone or a role$/)
  })

const TOOK_BACK = () => pickAndSave('channel-role-blue', 'channel-role-blue', 'channel-cooldown-30')

test('a role saved before cancel is lit and not asked about once it is seen, when the save sent at once got no answer and a pick was taken back in the form opened again', async () => {
  byOther({ hidden: true })
  const held = await carriedAtOnce(() => pickAndSave('channel-role-red'), TOOK_BACK)
  lost = [ROLES_PUT, noLink]
  await goAll(held)
  lost = null
  await elsewhere({ roles: ['red'], hidden: false })
  puts.length = 0
  assert.deepEqual(lit('role-red'), [true])
  await submit('channel-name')
  assert.deepEqual([puts, has('channel-name'), /pick everyone/.test(inWindow())], [[], false, false])
})

test('a role saved before cancel stays beside another one picked in the form opened again before both are stored', async () => {
  byOther({ hidden: true })
  const held = await carriedAtOnce(() => pickAndSave('channel-role-red'), TOOK_BACK)
  await press('channel-role-blue')
  await goAll(held)
  assert.deepEqual(lit('role-red', 'role-blue'), [true, true])
  await submit('channel-name')
  assert.deepEqual([puts.at(-1), parts.at(-1)], ['one/roles ["red","blue"]', { add: ['blue'], remove: [] }])
})

test("another owner's role stays when a role is taken away beside it before cancel and another one is picked in the form opened again", async () => {
  room = { ...room, roles: [...room.roles, role('green')] }
  const ends = await redTwice('answered')
  await press('channel-role-red')
  await submit('channel-name')
  await press('channel-cancel')
  await press('channel-open-one')
  await pickAndSave('channel-role-green', 'channel-role-green', 'channel-cooldown-30')
  await elsewhere({ roles: ['red', 'blue'], hidden: false })
  lost = [/^PUT /, () => {
    lost = null
    slow = /^PUT /
    return noLink()
  }]
  await ends()
  const held = waits.splice(0)
  slow = null
  await press('channel-role-green')
  await goAll(held)
  assert.deepEqual([puts.filter((put) => put.includes('roles')).at(-1), parts.at(-1)], ['one/roles ["blue"]', { add: [], remove: ['red'] }])
  await submit('channel-name')
  assert.deepEqual(parts.at(-1), { add: ['green'], remove: [] })
})

test('a form opened again tells once that a role taken back before cancel stayed, and lights it without asking again once it is heard', async () => {
  const ends = await redTwice('answered')
  await press('channel-role-red')
  await submit('channel-name')
  await press('channel-cancel')
  await press('channel-open-one')
  await pickAndSave('channel-cooldown-30')
  lost = [ROLES_PUT, () => {
    lost = null
    return noLink()
  }]
  await ends()
  assert.match(inWindow(), /pick everyone or a role$/)
  await elsewhere({ roles: ['red'], hidden: false })
  await pass(600)
  puts.length = 0
  assert.deepEqual(lit('role-red'), [true])
  await submit('channel-name')
  assert.deepEqual([puts, has('channel-name')], [[], false])
})

test("a role taken back beside another owner's, sent at once behind an everyone from before cancel, does not open a hidden channel", async () => {
  byOther({ hidden: true })
  const held = await carriedAtOnce(() => pickAndSave('channel-seers-everyone'), () => pickAndSave('channel-role-red'))
  await elsewhere({ roles: ['red', 'blue'], hidden: false })
  await pickAndSave('channel-role-red')
  let breaks = 2
  lost = [ROLES_PUT, () => {
    breaks -= 1
    if (breaks === 0) lost = null
    return noLink()
  }]
  await goAll(held)
  assert.equal(breaks, 0)
  assert.deepEqual([puts.at(-1), parts.at(-1)], ['one/roles ["blue"]', { add: [], remove: ['red'] }])
  assert.deepEqual([has('channel-name'), stage.shown], [false, []])
})

test("an everyone from before cancel that a role replaced is not sent again with a name, once the role is taken back beside another owner's", async () => {
  byOther({ hidden: true })
  const held = await carriedAtOnce(() => pickAndSave('channel-seers-everyone'), () => pickAndSave('channel-role-red'))
  await elsewhere({ roles: ['blue'], hidden: false })
  await press('channel-role-red')
  await nameAndSave('news')
  let breaks = 2
  lost = [/^PUT /, () => {
    breaks -= 1
    if (breaks === 0) lost = null
    return noLink()
  }]
  await goAll(held)
  assert.equal(breaks, 0)
  assert.deepEqual([puts.filter((put) => put.endsWith('roles []')), puts.at(-1)], [[], 'one "news"'])
})

test('everyone picked before cancel, and again by taking the last role away in the form opened again, is stored beside what another owner picks meanwhile', async () => {
  byOther({ roles: ['red'] })
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-seers-everyone')
  await press('channel-cancel')
  await press('channel-open-one')
  await pickAndSave('channel-role-red', 'channel-role-red')
  await elsewhere({ roles: ['red', 'blue'] })
  lost = [/^PUT /, () => {
    lost = null
    return noLink()
  }]
  await answerAll()
  await pass(1000)
  assert.deepEqual([puts.at(-1), parts.at(-1), has('channel-name')], ['one/roles []', undefined, false])
})

test('a role taken away in the form opened again, sent at once behind an everyone from before cancel, keeps the other role', async () => {
  byOther({ roles: ['red', 'blue'] })
  const held = await carriedAtOnce(() => pickAndSave('channel-seers-everyone'), () => pickAndSave('channel-role-blue'))
  await goAll(held)
  assert.deepEqual([puts, parts.at(-1), has('channel-name'), stage.shown], [['one/roles ["blue"]'], undefined, false, []])
})

for (const beside of ['alone', 'beside a name'])
  test(`an everyone from before cancel is not sent while the form asks who sees the channel, ${beside}, and the answer is sent`, async () => {
    byOther({ hidden: true })
    await openOne()
    slow = /^PUT /
    await pickAndSave('channel-seers-everyone')
    await press('channel-cancel')
    await press('channel-open-one')
    await pickAndSave('channel-role-red')
    await elsewhere({ roles: ['blue'], hidden: false })
    await press('channel-role-red')
    if (beside !== 'alone') type('channel-name', 'news')
    await submit('channel-name')
    lost = [/^PUT /, () => {
      lost = null
      puts.length = 0
      return noLink()
    }]
    await answerAll()
    assert.deepEqual(puts, beside === 'alone' ? [] : ['one "news"'])
    assert.deepEqual([has('channel-name'), lit('seers-everyone', 'role-red', 'role-blue')], [true, [false, false, true]])
    assert.match(inWindow(), /pick everyone or a role$/)
    puts.length = 0
    await pass(500)
    await press('channel-role-red')
    await submit('channel-name')
    assert.deepEqual([puts.map((put) => put.split('/').at(-1)), has('channel-name')], [['roles ["blue","red"]'], false])
  })

for (const answer of ['everyone', 'role-red'])
  test(`an everyone from before cancel that never arrived does not open a hidden channel while the form asks, and ${answer} picked then is sent`, async () => {
    byOther({ hidden: true })
    await openOne()
    slow = /^PUT /
    await pickAndSave('channel-seers-everyone')
    await press('channel-cancel')
    await press('channel-open-one')
    await pickAndSave('channel-role-red')
    await pickAndSave('channel-role-red')
    lost = [/^PUT /, () => {
      lost = null
      puts.length = 0
      return noLink()
    }]
    await answerAll()
    assert.deepEqual([puts, has('channel-name'), lit('seers-everyone', 'role-red')], [[], true, [false, false]])
    assert.match(inWindow(), /pick everyone or a role$/)
    await pass(500)
    await press(answer === 'everyone' ? 'channel-seers-everyone' : 'channel-role-red')
    await submit('channel-name')
    assert.deepEqual([puts, has('channel-name')], [[answer === 'everyone' ? 'one/roles []' : 'one/roles ["red"]'], false])
  })

test('an everyone from before cancel that was held back and had landed is asked about until the page hears it, and then everyone is lit', async () => {
  byOther({ hidden: true })
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-seers-everyone')
  await press('channel-cancel')
  await press('channel-open-one')
  await press('channel-role-red')
  await press('channel-role-red')
  await press('channel-cooldown-30')
  await submit('channel-name')
  breaksOnce()
  await answerAll()
  assert.match(inWindow(), /pick everyone or a role$/)
  await pass(600)
  await elsewhere({ roles: [], hidden: false })
  assert.deepEqual([lit('seers-everyone', 'role-red'), inWindow()], [[true, false], ''])
  puts.length = 0
  await nameAndSave('news')
  assert.deepEqual([puts.filter((put) => put.includes('/roles')), has('channel-name'), inWindow()], [[], false, ''])
})

for (const [then, later, shows] of [
  ['keeps it to a role', { roles: ['green'] }, [false, false, true]],
  ['hides it', { roles: [], hidden: true }, [false, false, false]]
] as const)
  test(`everyone pressed in a hidden channel, stored without an answer and heard, is not sent with a name after another owner ${then}`, async () => {
    room = { ...room, roles: [...room.roles, role('green')] }
    byOther({ hidden: true })
    await openOne()
    await press('channel-seers-everyone')
    await saveLost('roles', NO_ANSWER[0]![1])
    await elsewhere({ roles: [], hidden: false })
    await elsewhere(later as unknown as ByOther)
    assert.deepEqual(lit('seers-everyone', 'role-blue', 'role-green'), shows)
    puts.length = 0
    await nameAndSave('news')
    await pass(500)
    assert.deepEqual(puts, ['one "news"'])
  })

for (const opens of ['opened on a hidden channel', 'opened on a channel kept to that role'])
  for (const heardAt of ['before', 'after'])
    test(`everyone that was stored without an answer and heard is not in doubt: a role picked ${heardAt} another owner keeps the channel to theirs is added to it, in a form ${opens}`, async () => {
      room = { ...room, roles: [...room.roles, role('green')] }
      const hides = opens === 'opened on a hidden channel'
      byOther(hides ? { hidden: true } : { roles: ['blue'] })
      await openOne()
      if (hides) await elsewhere({ roles: ['blue'], hidden: false })
      await press('channel-seers-everyone')
      await saveLost('roles', NO_ANSWER[0]![1])
      await elsewhere({ roles: [] })
      if (heardAt === 'before') await press('channel-role-blue')
      await elsewhere({ roles: ['green'] })
      if (heardAt === 'before') assert.deepEqual(lit('seers-everyone', 'role-blue', 'role-green'), [false, true, true])
      if (heardAt === 'after') {
        assert.deepEqual(lit('seers-everyone', 'role-blue', 'role-green'), [false, false, true])
        await press('channel-role-blue')
        assert.deepEqual(lit('seers-everyone', 'role-blue', 'role-green'), [false, true, true])
      }
      puts.length = 0
      await submit('channel-name')
      assert.deepEqual([puts, parts.at(-1), has('channel-name')], [[heardAt === 'after' ? 'one/roles ["green","blue"]' : 'one/roles ["blue","green"]'], { add: ['blue'], remove: [] }, false])
    })

test('everyone pressed in a channel hidden while its form was open, stored without an answer and heard, is not sent with a name after another owner keeps it to a role', async () => {
  await openOne()
  await press('channel-role-red')
  await elsewhere({ roles: [], hidden: true })
  await press('channel-seers-everyone')
  await saveLost('roles', NO_ANSWER[0]![1])
  await elsewhere({ roles: [], hidden: false })
  await elsewhere({ roles: ['blue'] })
  assert.deepEqual(lit('seers-everyone', 'role-blue'), [false, true])
  puts.length = 0
  await nameAndSave('news')
  await pass(500)
  assert.deepEqual(puts, ['one "news"'])
})

test('the last role taken away before cancel and deleted meanwhile does not light everyone in the form opened again', async () => {
  byOther({ roles: ['red'] })
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-role-red')
  await press('channel-cancel')
  await elsewhere({ roles: [], hidden: true })
  await press('channel-open-one')
  await nameAndSave('second')
  lost = [/^PUT /, noLink]
  waits.splice(0)[0]!.go()
  await pass(500)
  slow = null
  const [roles, name] = waits.splice(0)
  lost = [ROLES_PUT, () => says(200, { channel: 'one', roles: [], hidden: true })]
  await goAll([roles!], 50)
  lost = [PUT_ONE, () => says(409, { error: 'name taken' })]
  await goAll([name!])
  lost = null
  assert.match(inWindow(), /name taken$/)
  assert.deepEqual(lit('seers-everyone', 'role-red'), [false, false])
})

for (const beside of ['name', 'cooldown'])
  test(`a role taken back after it was stored beside a refused ${beside}, both sent at once, does not open a hidden channel to everyone`, async () => {
    byOther({ hidden: true })
    await openOne()
    type('channel-name', 'solo')
    slow = /^PUT /
    await submit('channel-name')
    await press('channel-role-red')
    if (beside === 'cooldown') await press('channel-cooldown-30')
    await submit('channel-name')
    let breaks = true
    const refused = beside === 'name' ? PUT_ONE : /\/cooldown$/
    lost = [/^PUT /, (path: string) => {
      if (breaks) {
        breaks = false
        lost = [refused, () => says(409, { error: 'not now' })]
        return noLink()
      }
      return says(500, { path })
    }]
    await answerAll()
    lost = null
    assert.match(String(inManage()), /not now$/)
    puts.length = 0
    await press('channel-role-red')
    assert.deepEqual(lit('seers-everyone', 'role-red'), [false, false])
    await submit('channel-name')
    assert.deepEqual([puts.filter((put) => put.includes('roles')), has('channel-name'), lit('seers-everyone', 'role-red')], [[], true, [false, true]])
    assert.match(String(inManage()), /pick everyone or a role$/)
  })

test('a save that waits behind the one that asks for a pick asks too, and does not take the stored role for a pick', async () => {
  const ends = await redTwice('sent at once')
  await press('channel-role-red')
  await submit('channel-name')
  type('channel-name', 'trio')
  await submit('channel-name')
  await ends()
  assert.deepEqual([puts.filter((put) => put.includes('trio')), has('channel-name'), lit('seers-everyone', 'role-red')], [['solo "trio"'], true, [false, true]])
  assert.match(String(inManage()), /pick everyone or a role$/)
})

test('a role taken back in a hidden channel does not open it to everyone when its save is left for the role of another owner', async () => {
  const ends = await redTwice('answered')
  await elsewhere({ roles: ['blue'], hidden: false })
  await press('channel-role-red')
  await submit('channel-name')
  lost = [/\/roles$/, () => {
    lost = null
    return says(409, { error: 'changed somewhere else', code: 'save_left' })
  }]
  await ends()
  assert.deepEqual([puts, has('channel-name')], [['one/roles ["red"]'], true])
  assert.deepEqual(lit('seers-everyone', 'role-blue'), [false, true])
  assert.match(String(inManage()), /pick everyone or a role$/)
})

test('a role taken back in a hidden channel does not open it to everyone when both saves are sent at once', async () => {
  const ends = await redTwice('answered')
  await press('channel-role-red')
  await submit('channel-name')
  lost = [/\/roles$/, noLink]
  await ends()
  lost = null
  assert.deepEqual([puts, has('channel-name'), lit('seers-everyone', 'role-red')], [['one/roles ["red"]'], true, [false, false]])
  assert.match(String(inManage()), /pick everyone or a role$/)
})

test('a role stored by a save sent at once is known at once, so taking it back lights everyone before it is saved', async () => {
  const ends = await redTwice('sent at once')
  await ends()
  await press('channel-open-solo')
  await press('channel-role-red')
  assert.deepEqual(lit('seers-everyone', 'role-red'), [true, false])
})

test('a refused name is told before the pick a role taken back asks for', async () => {
  byOther({ hidden: true })
  await openOne()
  slow = /^PUT /
  await press('channel-role-red')
  await submit('channel-name')
  await press('channel-role-red')
  type('channel-name', 'solo')
  await submit('channel-name')
  const [first] = waits.splice(0)
  slow = null
  lost = [/^PUT /, () => {
    lost = [PUT_ONE, () => says(409, { error: 'name taken' })]
    return noLink()
  }]
  first!.go()
  await pass(1000)
  lost = null
  assert.match(String(inManage()), /name taken$/)
  assert.deepEqual(lit('seers-everyone', 'role-red'), [false, false])
})

test('a hidden channel another owner opens to everyone lights everyone in a form nobody touched', async () => {
  byOther({ hidden: true })
  await openOne()
  assert.deepEqual(lit('seers-everyone'), [false])
  await elsewhere({ roles: [], hidden: false })
  assert.deepEqual(lit('seers-everyone'), [true])
  await press('channel-cooldown-30')
  slow = /^PUT /
  await submit('channel-name')
  assert.deepEqual([waits.length, lit('seers-everyone')], [1, [true]])
  slow = null
  await land()
})

for (const taken of [false, true])
  test(`everyone picked in a channel that was hidden is sent when another owner gave it a role since${taken ? ', after a role taken back' : ''}`, async () => {
    if (taken) {
      const ends = await redTwice('answered')
      await press('channel-role-red')
      await ends()
    } else {
      byOther({ hidden: true })
      await openOne()
    }
    await elsewhere({ roles: ['blue'], hidden: false })
    puts.length = 0
    await press('channel-seers-everyone')
    await submit('channel-name')
    assert.deepEqual([puts, has('channel-name')], [['one/roles []'], false])
  })

test('a role picked and taken back while a hidden channel is opened to everyone asks for a pick and shows everyone', async () => {
  byOther({ hidden: true })
  await openOne()
  await press('channel-seers-everyone')
  slow = /^PUT /
  await submit('channel-name')
  await press('channel-role-red')
  await press('channel-role-red')
  await submit('channel-name')
  slow = null
  for (const { go } of waits.splice(0)) go()
  await pass(1000)
  assert.deepEqual([puts, has('channel-name'), lit('seers-everyone', 'role-red')], [['one/roles []'], true, [true, false]])
  assert.match(String(inManage()), /pick everyone or a role$/)
})

test('a role taken back after a save without an answer keeps the role another owner picked', async () => {
  byOther({ hidden: true })
  await openOne()
  await press('channel-role-red')
  await saveLost('roles', NO_ANSWER[0]![1])
  await press('channel-role-red')
  await elsewhere({ roles: ['blue'], hidden: false })
  puts.length = 0
  await submit('channel-name')
  assert.deepEqual([puts, parts.at(-1), has('channel-name')], [['one/roles ["blue"]'], { add: [], remove: ['red'] }, false])
})

const breaksOnce = () => {
  lost = [/^PUT /, () => {
    lost = null
    return noLink()
  }]
}

const besideBlue = async (first: string, back: string[]) => {
  byOther({ hidden: true })
  await openOne()
  await press(first)
  await elsewhere({ roles: ['blue'], hidden: false })
  slow = /^PUT /
  await submit('channel-name')
  await pickAndSave(...back)
  breaksOnce()
  await answerAll()
}

test("a role taken back beside another owner's is taken away when both saves are sent at once", async () => {
  await besideBlue('channel-role-red', ['channel-role-red'])
  assert.deepEqual([puts.at(-1), parts.at(-1), has('channel-name'), stage.shown], ['one/roles ["blue"]', { add: [], remove: ['red'] }, false, []])
})

test("everyone taken back beside another owner's role closes the channel to that role when both saves are sent at once", async () => {
  await besideBlue('channel-seers-everyone', ['channel-role-red', 'channel-role-red'])
  assert.deepEqual([puts.at(-1), parts.at(-1), has('channel-name'), stage.shown], ['one/roles ["blue"]', { add: ['blue'], remove: [] }, false, []])
})

test("everyone taken back after a save without an answer closes the channel to another owner's role", async () => {
  byOther({ hidden: true })
  await openOne()
  await press('channel-seers-everyone')
  await saveLost('roles', NO_ANSWER[0]![1])
  await press('channel-role-red')
  await press('channel-role-red')
  await elsewhere({ roles: ['blue'], hidden: false })
  puts.length = 0
  await submit('channel-name')
  assert.deepEqual([puts, parts.at(-1), has('channel-name')], [['one/roles ["blue"]'], { add: ['blue'], remove: [] }, false])
})

const everyoneOut = async (starts: ByOther, back: string[], ends: string, then?: ByOther) => {
  room = { ...room, roles: [...room.roles, role('green')] }
  byOther(starts)
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-seers-everyone')
  for (const id of back) await press(id)
  if (ends === 'the connection breaks') await submit('channel-name')
  await elsewhere({ roles: [], hidden: false })
  if (then) await elsewhere(then)
  puts.length = 0
  parts.length = 0
  if (ends === 'the connection breaks') breaksOnce()
  else lost = [/roles$/, NO_ANSWER[0]![1]]
  await answerAll()
  lost = null
  if (ends === 'the connection breaks') return
  puts.length = 0
  parts.length = 0
  await submit('channel-name')
}

for (const ends of ['the connection breaks', 'the answer is lost']) {
  for (const [back, added] of [[['red'], ['red']], [['red', 'green'], ['red', 'green']]])
    test(`${back!.join(' and ')} picked while everyone is being saved is sent when the page hears that everyone and ${ends}`, async () => {
      await everyoneOut({ roles: ['red'] }, back!.map((id) => `channel-role-${id}`), ends)
      assert.deepEqual([parts.at(-1)?.add.sort(), has('channel-name')], [added!.sort(), false])
    })

  test(`a role picked while everyone is being saved goes beside the role another owner gives after the page heard that everyone, and ${ends}`, async () => {
    await everyoneOut({ roles: ['red'] }, ['channel-role-red'], ends, { roles: ['blue'] })
    assert.deepEqual([parts.at(-1), has('channel-name')], [{ add: ['red'], remove: [] }, false])
  })

  test(`a hidden channel's everyone taken back while it is being saved is asked about when the page hears it and ${ends}`, async () => {
    await everyoneOut({ hidden: true }, ['channel-role-red', 'channel-role-red'], ends)
    assert.equal(has('channel-name'), true)
    assert.match(inWindow(), /pick everyone or a role$/)
  })
}

test("a role taken back beside another owner's, sent at once again with a name, still only takes that role away", async () => {
  byOther({ hidden: true })
  await openOne()
  await press('channel-role-red')
  await saveLost('roles', NO_ANSWER[0]![1])
  await press('channel-role-red')
  await elsewhere({ roles: ['blue'], hidden: false })
  slow = /^PUT /
  await saveKey()
  await nameAndSave('news')
  puts.length = 0
  parts.length = 0
  breaksOnce()
  await answerAll()
  assert.deepEqual([puts.filter((put) => put.includes('roles')).at(-1), parts.at(-1)], ['one/roles ["blue"]', { add: [], remove: ['red'] }])
})

for (const heardAt of ['before the save', 'while the save is out'])
  for (const how of ['both saves are sent at once', 'the first save got no answer'])
    test(`a role taken back in a channel everyone saw is taken away beside another owner's role heard ${heardAt}, when ${how}`, async () => {
      const early = heardAt === 'before the save'
      await openOne()
      await press('channel-role-red')
      if (early) await elsewhere({ roles: ['blue'] })
      if (how === 'the first save got no answer') {
        await saveLost('roles', NO_ANSWER[0]![1])
        if (!early) await elsewhere({ roles: ['blue'] })
        await pickAndSave('channel-role-red')
      } else {
        slow = /^PUT /
        await submit('channel-name')
        if (!early) await elsewhere({ roles: ['blue'] })
        await pickAndSave('channel-role-red')
        breaksOnce()
        await answerAll()
      }
      assert.deepEqual([puts.at(-1), parts.at(-1), has('channel-name'), inWindow()], ['one/roles ["blue"]', { add: [], remove: ['red'] }, false, ''])
    })

for (const ends of ['is stored', 'gets no answer'])
  test(`a name saved after a role was taken back beside another owner's in a channel everyone saw does not open it, when the request sent at once ${ends}`, async () => {
    await openOne()
    slow = /^PUT /
    await press('channel-role-red')
    await saveKey()
    await elsewhere({ roles: ['blue'] })
    await press('channel-role-red')
    await saveKey()
    breaksOnce()
    if (ends === 'is stored') await answerAll()
    else {
      const [first] = waits.splice(0)
      slow = null
      let breaks = 2
      lost = [/^PUT /, () => {
        breaks -= 1
        if (breaks === 0) lost = null
        return noLink()
      }]
      first!.go()
      await pass(1000)
    }
    puts.length = 0
    parts.length = 0
    type('channel-name', 'news')
    await saveKey()
    await pass(500)
    assert.deepEqual([puts.filter((put) => put.includes('roles')), parts], ends === 'is stored' ? [[], []] : [['one/roles ["blue"]'], [{ add: [], remove: ['red'] }]])
  })

for (const [heardRole, roles] of [['not heard', ['blue', 'green']], ['heard too', ['blue', 'green', 'red']]] as const)
  for (const how of ['both saves are sent at once', 'the first save got no answer'])
    test(`a role taken back in a form opened on a hidden channel that followed to another owner's role is taken away, when that owner adds one more, ${how} and the role is ${heardRole}`, async () => {
      room = { ...room, roles: [...room.roles, role('green')] }
      byOther({ hidden: true })
      await openOne()
      await elsewhere({ roles: ['blue'], hidden: false })
      assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), [false, false, true])
      await press('channel-role-red')
      if (how === 'the first save got no answer') {
        await saveLost('roles', NO_ANSWER[0]![1])
        await elsewhere({ roles: [...roles] })
        await pickAndSave('channel-role-red')
      } else {
        slow = /^PUT /
        await submit('channel-name')
        await elsewhere({ roles: [...roles] })
        await pickAndSave('channel-role-red')
        breaksOnce()
        await answerAll()
      }
      assert.deepEqual([puts.at(-1), parts.at(-1), has('channel-name'), inWindow()], ['one/roles ["blue","green"]', { add: [], remove: ['red'] }, false, ''])
    })

const LEFT_BEHIND: [string, ByOther, (last: () => Promise<void>) => Promise<void>, (role: { roles: string[]; add?: string[]; remove?: string[] }) => boolean][] = [
  ['everyone saved and replaced by the role that was there', { roles: ['blue'] }, async (last) => {
    await press('channel-seers-everyone')
    await elsewhere({ roles: ['blue', 'green'] })
    slow = /^PUT /
    await saveKey()
    await press('channel-role-blue')
    await last()
  }, ({ roles }) => roles.includes('blue')],
  ['a role saved and taken back after another owner opened the channel', { hidden: true }, async (last) => {
    await elsewhere({ roles: ['blue'], hidden: false })
    slow = /^PUT /
    await press('channel-role-red')
    await elsewhere({ roles: [] })
    await saveKey()
    await press('channel-role-red')
    await last()
  }, ({ add, remove }) => remove?.includes('red') === true && add?.includes('blue') === true],
  ['a role taken away, saved and given back beside a new one of another owner', { roles: ['blue', 'red'] }, async (last) => {
    slow = /^PUT /
    await press('channel-role-blue')
    await elsewhere({ roles: ['blue', 'red', 'green'] })
    await saveKey()
    await press('channel-role-blue')
    await last()
  }, ({ add }) => add?.includes('blue') === true],
  ['two roles picked behind an everyone from before cancel', { roles: ['red', 'green'] }, async (last) => {
    slow = /^PUT /
    await pickAndSave('channel-seers-everyone')
    await press('channel-cancel')
    await press('channel-open-one')
    await press('channel-role-green')
    await press('channel-role-blue')
    await last()
  }, ({ roles }) => roles.includes('green') && roles.includes('blue')]
]
for (const [what, starts, goes, isRight] of LEFT_BEHIND)
  for (const by of ['the keys', 'the button'])
    test(`what is lit counts as stored only when it was sent: ${what}, saved by ${by}, the connection breaks, and one more save puts right what an older one left`, async () => {
      room = { ...room, roles: [...room.roles, role('green')] }
      byOther(starts)
      await openOne()
      await goes(by === 'the keys' ? saveKey : () => submit('channel-name'))
      breaksOnce()
      await answerAll()
      const sentOf = () => ({ roles: JSON.parse(puts.filter((put) => put.includes('/roles')).at(-1)!.split(' ')[1]!), ...parts.at(-1) })
      if (by === 'the button') assert.equal(has('channel-name'), !isRight(sentOf()))
      if (keys.save!.dirty) await saveKey()
      await pass(1000)
      assert.equal(isRight(sentOf()), true, puts.join(', '))
    })

for (const again of ['pressed', 'pressed and saved'])
  test(`everyone ${again} once more while the first everyone of a hidden channel is out closes the form once the connection broke and it is stored`, async () => {
    byOther({ hidden: true })
    await openOne()
    slow = /^PUT /
    await pickAndSave('channel-seers-everyone')
    await press('channel-seers-everyone')
    if (again !== 'pressed') await submit('channel-name')
    breaksOnce()
    await answerAll()
    assert.deepEqual([rolePuts(), has('channel-name')], [['one/roles []', 'one/roles []'], false])
  })

for (const refuses of [false, true])
  test(`a name stored beside an older list is not saved again over another owner's name${refuses ? ' when the cooldown was refused' : ''}`, async () => {
    const named = (name: string) => {
      room = { ...room, channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, name } : one)), roles: room.roles.map((one) => ({ ...one, channels: [] })) as never }
    }
    room = { ...room, roles: [...room.roles, role('green')] }
    byOther({ roles: ['blue'] })
    await openOne()
    await press('channel-seers-everyone')
    await elsewhere({ roles: ['blue', 'green'] })
    slow = /^PUT /
    await submit('channel-name')
    await press('channel-role-blue')
    type('channel-name', 'news')
    if (refuses) await press('channel-cooldown-15')
    await submit('channel-name')
    lost = [/^PUT /, () => {
      lost = refuses ? [/cooldown$/, () => says(403, { error: 'no cooldown' })] : null
      return noLink()
    }]
    await answerAll()
    lost = null
    assert.deepEqual([puts.includes('one "news"'), has('channel-name'), lit('role-blue')], [true, true, [true]])
    named('theirs')
    await elsewhere({})
    assert.equal(propsAt('channel-name').value, 'theirs')
    puts.length = 0
    await submit('channel-name')
    assert.deepEqual(puts.filter((put) => put.includes('"news"')), [])
  })

for (const ends of ['stored', 'refused'])
  test(`a role left behind by an older save is ${ends === 'stored' ? 'sent' : 'told when it is refused'} by a save pressed while that older one is sent again`, async () => {
    room = { ...room, roles: [...room.roles, role('green')] }
    byOther({ roles: ['blue'] })
    await openOne()
    await press('channel-seers-everyone')
    await elsewhere({ roles: ['blue', 'green'] })
    slow = /^PUT /
    await saveKey()
    await press('channel-role-blue')
    await saveKey()
    lost = [/^PUT /, noLink]
    waits.splice(0, 1)[0]!.go()
    await pass(500)
    lost = null
    type('channel-name', 'news')
    await saveKey()
    if (ends === 'stored') {
      type('channel-name', 'one')
      await submit('channel-name')
    }
    waits.splice(0, 1)[0]!.go()
    await pass(500)
    if (ends === 'refused') lost = [ROLES_PUT, () => says(403, { error: 'not allowed' })]
    await answerAll()
    lost = null
    assert.equal(rolePuts().at(-1), 'one/roles ["blue"]')
    assert.equal(has('channel-name'), ends === 'refused')
    assert.match(inWindow(), ends === 'stored' ? /^$/ : /^channel visibility.* not saved: not allowed$/)
  })

const withThree = (starts: ByOther) => {
  room = { ...room, roles: [...room.roles, role('green')] }
  byOther(starts)
}
const LEFT_TO_THEM: [string, ByOther, (last: () => Promise<void>) => Promise<void>, string, boolean[], string, { add: string[]; remove: string[] }][] = [
  ['a role heard while everyone is saved over one without an answer', { roles: ['green'] }, async (last) => {
    await press('channel-role-red')
    await saveLost('roles', NO_ANSWER[1]![1])
    await press('channel-seers-everyone')
    slow = /^PUT /
    await saveKey()
    await elsewhere({ roles: ['green', 'blue'] })
    await press('channel-role-green')
    await last()
  }, 'one/roles ["blue","green"]', [false, true, true], 'role-red', { add: ['red'], remove: [] }],
  ['a role put in the place of hers', { roles: ['blue'] }, async (last) => {
    await press('channel-role-red')
    await elsewhere({ roles: ['red'] })
    slow = /^PUT /
    await saveKey()
    await press('channel-role-red')
    await last()
  }, 'one/roles ["blue","red"]', [true, false, false], 'role-blue', { add: ['blue'], remove: [] }],
  ['a role put in the place of the one she left', { roles: ['blue', 'red'] }, async (last) => {
    await press('channel-role-blue')
    await elsewhere({ roles: ['blue', 'green'] })
    slow = /^PUT /
    await saveKey()
    await press('channel-role-blue')
    await last()
  }, 'one/roles ["red"]', [false, true, true], 'role-blue', { add: ['blue'], remove: [] }],
  ['a role beside hers in a hidden channel', { hidden: true }, async (last) => {
    await press('channel-role-red')
    await saveKey()
    byOther({ roles: ['red'], hidden: false })
    await press('channel-role-red')
    await elsewhere({ roles: ['red', 'blue'], hidden: false })
    slow = /^PUT /
    await saveKey()
    await press('channel-role-red')
    await last()
  }, 'one/roles ["blue"]', [true, true, false], 'role-red', { add: ['red'], remove: [] }]
]
for (const [what, starts, goes, sent, shown, pick, part] of LEFT_TO_THEM)
  for (const by of ['the keys', 'the button']) {
    const isLit = shown[['role-red', 'role-blue', 'role-green'].indexOf(pick)]!
    test(`another owner's role is neither taken away nor given back by a name saved after the connection broke: ${what}, saved by ${by}`, async () => {
      const save = by === 'the keys' ? saveKey : () => submit('channel-name')
      withThree(starts)
      await openOne()
      await goes(save)
      breaksOnce()
      await answerAll()
      assert.equal(puts.at(-1), sent)
      if (!has('channel-name')) await press('channel-open-one')
      assert.deepEqual([lit('role-red', 'role-blue', 'role-green'), keys.save!.dirty, inWindow()], [shown, isLit, ''])
      puts.length = 0
      parts.length = 0
      await nameAndSave('news')
      await pass(1000)
      assert.deepEqual([puts, has('channel-name'), stage.shown], [['one "news"'], isLit, []])
      if (!isLit) return
      assert.deepEqual([lit('role-red', 'role-blue', 'role-green'), keys.save!.dirty], [shown, true])
      await save()
      await pass(1000)
      assert.deepEqual([parts, by === 'the keys' ? keys.save!.dirty : has('channel-name')], [[part], false])
    })
  }

for (const [what, starts, goes, , shown, pick, part] of LEFT_TO_THEM)
  if (!shown[['role-red', 'role-blue', 'role-green'].indexOf(pick)])
    test(`a role ticked after the connection broke is added beside another owner's: ${what}`, async () => {
      withThree(starts)
      await openOne()
      await goes(saveKey)
      breaksOnce()
      await answerAll()
      parts.length = 0
      await press(`channel-${pick}`)
      await saveKey()
      await pass(1000)
      assert.deepEqual(parts, [part])
    })

test('a role put back after the connection broke is sent by a save pressed while a name is out', async () => {
  const [, starts, goes, , , , part] = LEFT_TO_THEM[2]!
  withThree(starts)
  await openOne()
  await goes(saveKey)
  breaksOnce()
  await answerAll()
  parts.length = 0
  slow = /^PUT /
  await nameKeyed('news')
  await saveKey()
  await answerAll()
  assert.deepEqual(parts, [part])
})

const roleWaits = async () => {
  withThree({ roles: ['blue', 'red'] })
  await openOne()
  await LEFT_TO_THEM[2]![2](saveKey)
  breaksOnce()
  await answerAll()
  await elsewhere({ roles: ['red'] })
  await elsewhere({ roles: ['green'] })
  assert.deepEqual([lit('role-red', 'role-blue', 'role-green'), keys.save!.dirty], [[false, true, true], true])
  puts.length = 0
  parts.length = 0
}

for (const by of ['the keys', 'the button'])
  for (const how of ['in turn', 'at once'])
    for (const given of [false, true])
      test(`a waiting role held back with a name before cancel is ${given ? 'not told once another owner gave it' : 'told as not allowed'} when the form opened again saves another name ${how}, saved by ${by}`, async () => {
        const save = by === 'the keys' ? saveKey : () => submit('channel-name')
        await roleWaits()
        await mayOrder(false)
        slow = /^PUT /
        type('channel-name', 'news')
        await save()
        await press('channel-cancel')
        await pass(600)
        await press('channel-open-one')
        type('channel-name', 'second')
        await save()
        if (given) await elsewhere({ roles: ['green', 'blue'] })
        if (how === 'at once') breaksOnce()
        for (let n = 0; n < 4; n += 1) await answerAll()
        await pass(1000)
        assert.deepEqual([rolePuts(), puts.at(-1)!.split(' ')[1], inWindow()], [[], '"second"', given ? '' : here('channel visibility not saved: not allowed')])
      })

const roleDeleted = async (id: string) => {
  room = { ...room, roles: room.roles.filter((one) => one.id !== id) }
  heard({ what: 'unrole', id, channels_changed: true })
  await pass(300)
}

for (const by of ['the keys', 'the button']) {
  const save = by === 'the keys' ? saveKey : () => submit('channel-name')
  test(`a deleted waiting role is told as no such role when a second name is saved while the first is out, saved by ${by}`, async () => {
    await roleWaits()
    await mayOrder(false)
    await roleDeleted('blue')
    slow = /^PUT /
    type('channel-name', 'news')
    await save()
    type('channel-name', 'second')
    await save()
    for (let n = 0; n < 4; n += 1) await answerAll()
    await pass(1000)
    assert.deepEqual([rolePuts(), puts.at(-1), inWindow()], [[], 'news "second"', `${by === 'the keys' ? 'channel' : '#second'} visibility not saved: no such role`])
    if (by === 'the button') assert.equal(has('channel-name'), false)
  })

  test(`a deleted waiting role is told as no such role and leaves the form when nothing else is saved, by ${by}`, async () => {
    await roleWaits()
    await mayOrder(false)
    await roleDeleted('blue')
    await save()
    await pass(1000)
    assert.deepEqual([puts, inWindow(), by === 'the button' || keys.save!.dirty], [[], `${by === 'the keys' ? 'channel' : '#one'} visibility not saved: no such role`, by === 'the button'])
  })
  test(`everyone saved behind a name once the power is back is stored and nothing is told of the role deleted before, saved by ${by}`, async () => {
    await roleWaits()
    await mayOrder(false)
    await roleDeleted('blue')
    slow = /^PUT /
    type('channel-name', 'news')
    await save()
    await mayOrder(true)
    await press('channel-seers-everyone')
    await save()
    for (let n = 0; n < 4; n += 1) await answerAll()
    await pass(1000)
    assert.deepEqual([rolePuts().map((one) => one.split(' ')[1]), inWindow(), by === 'the keys' || !has('channel-name')], [['[]'], '', true])
  })
}

const pageNamed = async (name: string, kept: string[]) => {
  room = { ...room, channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, name } : one)), roles: room.roles.map((one) => ({ ...one, channels: kept.includes(one.id) ? [name] : [] })) as never }
  await elsewhere({})
}

test('a role that waited and was stored by a save pressed while a name is out is not given back after another owner took it off', async () => {
  await roleWaits()
  slow = /^PUT /
  await nameKeyed('news')
  await saveKey()
  await answerAll()
  assert.deepEqual([parts, keys.save!.dirty], [[{ add: ['blue'], remove: [] }], false])
  await pageNamed('news', ['green', 'blue'])
  await pageNamed('news', ['green'])
  puts.length = 0
  await nameKeyed('second')
  assert.deepEqual([rolePuts(), lit('role-blue')], [[], [false]])
})

for (const waits2 of [false, true])
  test(`a name saved alone beside a role that waits does not send it when the page heard the name before the connection broke${waits2 ? ' and a cooldown waits' : ''}`, async () => {
    await roleWaits()
    slow = /^PUT /
    await nameKeyed('news')
    await pageNamed('news', ['green'])
    if (waits2) {
      await press('channel-cooldown-15')
      await saveKey()
    }
    breaksOnce()
    await answerAll()
    assert.deepEqual([rolePuts(), lit('role-blue'), keys.save!.dirty], [[], [true], true])
  })

for (const how of ['in turn', 'at once'])
  for (const [why, happens, line] of [
    ['another owner gave that role', () => elsewhere({ roles: ['green', 'blue'] }), ''],
    ['the power to send it is gone', () => mayOrder(false), 'channel visibility not saved: not allowed']
  ] as const)
    test(`a name saved ${how === 'in turn' ? '' : 'at once '}beside a role that waited closes the form when ${why}`, async () => {
      await roleWaits()
      await happens()
      if (how === 'at once') slow = /^PUT /
      await nameAndSave('news')
      if (how === 'at once') {
        breaksOnce()
        await answerAll()
      }
      await pass(1000)
      assert.deepEqual([[...new Set(puts)], has('channel-name'), inWindow()], [['one "news"'], false, here(line)])
    })

test('a name saved beside a role that waited tells in a notice that the role was not allowed when settings are closed meanwhile', async () => {
  await roleWaits()
  await mayOrder(false)
  slow = /^PUT /
  await nameAndSave('news')
  await shut()
  await answerAll()
  await pass(1000)
  assert.deepEqual([puts, stage.shown, whats.at(-1)], [['one "news"'], ['group-action-error: not saved: not allowed'], '#news visibility'])
})

test('a role that waits still waits after another one was ticked on and off', async () => {
  await roleWaits()
  for (const _ of [1, 2]) await press('channel-role-red')
  await nameKeyed('news')
  assert.deepEqual([puts, lit('role-blue')], [['one "news"'], [true]])
  await saveKey()
  await pass(1000)
  assert.deepEqual(parts.at(-1), { add: ['blue'], remove: [] })
})

for (const by of ['the keys', 'the button']) {
  const save = by === 'the keys' ? saveKey : () => submit('channel-name')
  for (const again of ['gives red again', 'changes nothing more'])
    test(`a role ticked after a stored whole pick is all that is sent when another owner swapped a role and then ${again}, saved by ${by}`, async () => {
      withThree({ roles: ['green'] })
      room = { ...room, roles: [...room.roles, role('yellow')] }
      await openOne()
      slow = /^PUT /
      await press('channel-role-red')
      await saveKey()
      breaksOnce()
      for (const { go } of waits.splice(0)) go()
      await pass(300)
      assert.equal(waits.length, 1)
      for (const id of ['seers-everyone', 'role-green', 'role-red']) await press(`channel-${id}`)
      await answerAll()
      await pass(1000)
      slow = null
      const clean = [inWindow(), keys.save!.dirty]
      await elsewhere({ roles: ['green', 'blue'] })
      assert.deepEqual([clean, lit('role-green', 'role-red', 'role-blue', 'role-yellow')], [['', false], [true, false, true, false]])
      await press('channel-role-yellow')
      if (again === 'gives red again') await elsewhere({ roles: ['green', 'blue', 'red'] })
      parts.length = 0
      await save()
      await pass(1000)
      assert.deepEqual(parts, [{ add: ['yellow'], remove: [] }])
    })
  test(`a whole pick stored while a name was typed follows another owner afterwards, and the name is saved alone by ${by}`, async () => {
    withThree({ roles: ['green'] })
    await openOne()
    slow = /^PUT /
    await press('channel-role-red')
    await saveKey()
    breaksOnce()
    for (const { go } of waits.splice(0)) go()
    await pass(300)
    for (const id of ['seers-everyone', 'role-green', 'role-red']) await press(`channel-${id}`)
    type('channel-name', 'news')
    await answerAll()
    await pass(1000)
    slow = null
    await elsewhere({ roles: ['green', 'blue'] })
    assert.deepEqual(lit('role-green', 'role-red', 'role-blue'), [true, false, true])
    puts.length = 0
    await save()
    await pass(1000)
    assert.deepEqual([puts, inWindow()], [['one "news"'], ''])
  })
}

const renameLost = async () => {
  lost = [/^PUT /, noLink]
  await nameAndSave('solo')
  await pass(12_000)
  lost = null
}
for (const by of ['the keys', 'the button']) {
  const save = by === 'the keys' ? saveKey : () => submit('channel-name')
  for (const beside of ['name', 'cooldown'])
    for (const how of ['502', 'no link'])
      test(`a role pressed on and off after everyone and then blue was stored without an answer (${how}) leaves the channel another owner opened as it is, a ${beside} saved by ${by}`, async () => {
        withThree({ roles: ['red'] })
        await openOne()
        await press('channel-seers-everyone')
        await press('channel-role-blue')
        lost = [/^PUT /, how === '502' ? NO_ANSWER[0]![1] : noLink]
        await saveKey()
        await pass(1000)
        lost = null
        await elsewhere({ roles: ['blue'] })
        for (let i = 0; i < 2; i += 1) await press('channel-role-green')
        await elsewhere({ roles: [] })
        const lights = lit('seers-everyone', 'role-red', 'role-blue', 'role-green')
        puts.length = 0
        if (beside === 'name') type('channel-name', 'news')
        else await press('channel-cooldown-15')
        await save()
        await pass(1000)
        assert.deepEqual([lights, rolePuts()], [[true, false, false, false], []])
      })
}

const lostThenAsked = async () => {
  byOther({ hidden: true })
  await openOne()
  await renameLost()
  await press('channel-cancel')
  await press('channel-open-one')
  await press('channel-seers-everyone')
  await saveKey()
  await press('channel-role-red')
  await saveLost('roles', NO_ANSWER[0]![1])
  await press('channel-role-red')
  await submit('channel-name')
  assert.deepEqual([has('channel-name'), lit('seers-everyone', 'role-red')], [true, [true, false]])
  assert.match(inWindow(), /pick everyone or a role$/)
  await pass(600)
}

for (const byKey of [false, true])
  for (const [when, asks] of [
    ['before the question', lostThenAsked],
    ['beside the question', async () => {
      await askedOverEveryone()
      await renameLost()
    }]
  ] as const)
    test(`the shown name saved again after a rename without an answer ${when} is sent alone and is not the answer${byKey ? ', by key' : ''}`, async () => {
      await asks()
      puts.length = 0
      type('channel-name', 'one')
      await (byKey ? saveKey() : submit('channel-name'))
      await pass(1000)
      assert.deepEqual([puts, has('channel-name'), lit('seers-everyone', 'role-red')], [['one "one"'], true, [true, false]])
      assert.match(inWindow(), /pick everyone or a role$/)
      puts.length = 0
      await submit('channel-name')
      await pass(500)
      assert.deepEqual([puts, has('channel-name'), inWindow()], [['one/roles []'], false, ''])
    })

test('the shown name saved again after a rename without an answer is sent alone beside a role that waits', async () => {
  await roleWaits()
  lost = [/^PUT /, noLink]
  await nameKeyed('solo')
  await pass(12_000)
  lost = null
  puts.length = 0
  await nameKeyed('one')
  await pass(1000)
  assert.deepEqual([puts, lit('role-blue'), keys.save!.dirty], [['one "one"'], [true], true])
  await saveKey()
  await pass(1000)
  assert.deepEqual(parts.at(-1), { add: ['blue'], remove: [] })
})

for (const by of ['the keys', 'the button'])
  for (const arrived of [false, true])
    test(`a role swapped for another owner's while it was taken off and ticked again waits beside it when the repeat gets no answer${arrived ? ' and had arrived' : ''}, saved by ${by}`, async () => {
      const save = by === 'the keys' ? saveKey : () => submit('channel-name')
      withThree({ roles: ['blue', 'red'] })
      await openOne()
      await LEFT_TO_THEM[2]![2](save)
      lost = [/^PUT /, noLink]
      await answerAll()
      lost = null
      assert.equal(inWindow(), 'channel visibility not saved: could not reach the server')
      if (arrived) await elsewhere({ roles: ['green'] })
      assert.equal(lit('role-blue')[0], true)
      puts.length = 0
      parts.length = 0
      await nameAndSave('news')
      await pass(1000)
      assert.deepEqual([puts, has('channel-name')], [['one "news"'], true])
      await save()
      await pass(1000)
      assert.deepEqual([parts.at(-1)?.add, parts.at(-1)?.remove.includes('green')], [['blue'], false])
    })

test('a role that waits after a repeat without an answer is taken away when it is unticked', async () => {
  withThree({ hidden: true })
  await openOne()
  await LEFT_TO_THEM[3]![2](saveKey)
  lost = [/^PUT /, noLink]
  await answerAll()
  lost = null
  await press('channel-role-red')
  await pass(300)
  assert.deepEqual(lit('role-red', 'role-blue'), [false, true])
  parts.length = 0
  await saveKey()
  await pass(1000)
  assert.deepEqual(parts.at(-1), { add: [], remove: ['red'] })
})

for (const by of ['the keys', 'the button']) {
  const save = by === 'the keys' ? saveKey : () => submit('channel-name')
  for (const [what, change] of [['keeps the channel to another role', { roles: ['green'] }], ['hides the channel', { roles: [], hidden: true }]] as [string, ByOther][])
    test(`a role pressed after an everyone that was refused is her pick when another owner ${what}, saved by ${by}`, async () => {
      withThree({ roles: ['blue'] })
      await openOne()
      await press('channel-seers-everyone')
      lost = [/\/roles$/, () => says(403, { error: 'not allowed' })]
      await saveKey()
      await pass(1000)
      lost = null
      assert.equal(inWindow(), 'channel visibility not saved: not allowed')
      await press('channel-role-blue')
      await elsewhere(change)
      assert.deepEqual([lit('seers-everyone', 'role-blue', 'role-green'), keys.save!.dirty], [[false, true, false], true])
      parts.length = 0
      await save()
      await pass(1000)
      assert.deepEqual([parts, seers.at(-1), inWindow()], [[{ add: ['blue'], remove: change.hidden ? [] : ['green'] }], ['blue'], ''])
    })
  test(`a role pressed after everyone was saved twice is her pick once the newer save is stored, also when the older one was refused, saved by ${by}`, async () => {
    withThree({ roles: ['blue'] })
    await openOne()
    slow = /^PUT /
    await press('channel-seers-everyone')
    await saveKey()
    type('channel-name', 'news')
    await saveKey()
    await press('channel-role-blue')
    lost = [/\/roles$/, () => says(403, { error: 'not allowed' })]
    waits.splice(0, 1)[0]!.go()
    await pass(300)
    lost = null
    for (let n = 0; n < 4; n += 1) await answerAll()
    slow = null
    await pass(1000)
    await pageNamed('news', ['green'])
    parts.length = 0
    await save()
    await pass(1000)
    assert.deepEqual([parts, inWindow()], [[{ add: ['blue'], remove: ['green'] }], ''])
  })
  test(`a role another owner gives after an everyone was stored is taken off by the role pressed meanwhile, saved by ${by}`, async () => {
    withThree({ roles: ['red'] })
    await openOne()
    slow = /^PUT /
    await press('channel-seers-everyone')
    await saveKey()
    await press('channel-role-blue')
    await answerAll()
    await pass(1000)
    slow = null
    await elsewhere({ roles: ['green'] })
    assert.deepEqual(lit('role-blue', 'role-green'), [true, false])
    await save()
    await pass(1000)
    assert.deepEqual(parts.at(-1)!.remove, ['green'])
  })
}

for (const by of ['the keys', 'the button']) {
  const save = by === 'the keys' ? saveKey : () => submit('channel-name')
  for (const [what, before, after, sent] of [
    ['a role another owner gave after that tick stays', null, ['blue', 'red'], { add: ['green'], remove: [] }],
    ['a role another owner gave and took off again is not given back', ['blue', 'red'], ['blue'], { add: ['green'], remove: [] }]
  ] as [string, string[] | null, string[], { add: string[]; remove: string[] }][])
    test(`a role ticked once the answer to the question is heard is sent alone, and ${what}, saved by ${by}`, async () => {
      withThree({ roles: ['red'] })
      await openOne()
      await press('channel-role-red')
      await elsewhere({ roles: [], hidden: true })
      await saveKey()
      await pass(1000)
      assert.match(inWindow(), /pick everyone or a role$/)
      await press('channel-role-blue')
      await elsewhere({ roles: ['blue'], hidden: false })
      if (before) await elsewhere({ roles: before })
      await press('channel-role-green')
      await elsewhere({ roles: after })
      parts.length = 0
      await save()
      await pass(1000)
      assert.deepEqual([parts, inWindow()], [[sent], ''])
    })
  test(`a role taken off before the question is not taken from another owner after a name was saved over their answer, saved by ${by}`, async () => {
    withThree({ roles: ['red'] })
    await openOne()
    await press('channel-role-red')
    await elsewhere({ roles: [], hidden: true })
    await saveKey()
    await pass(1000)
    for (let i = 0; i < 2; i += 1) await press('channel-role-blue')
    slow = /^PUT /
    type('channel-name', 'news')
    await saveKey()
    await elsewhere({ roles: ['blue'], hidden: false })
    await answerAll()
    await pass(1000)
    slow = null
    assert.deepEqual(lit('role-red', 'role-blue'), [false, true])
    await press('channel-role-green')
    await pageNamed('news', ['blue', 'red'])
    parts.length = 0
    await save()
    await pass(1000)
    assert.deepEqual([parts, inWindow()], [[{ add: ['green'], remove: [] }], ''])
  })
}

for (const by of ['the keys', 'the button']) {
  const save = by === 'the keys' ? saveKey : () => submit('channel-name')
  for (const [what, then, lights] of [['opens the channel', [], [true, true, false]], ['keeps it to another role', ['blue'], [true, true, false]]] as [string, string[], boolean[]][])
    test(`a role another owner gave and took back is sent when it is ticked after everyone, and that owner ${what}, saved by ${by}`, async () => {
      withThree({ roles: [] })
      await openOne()
      await press('channel-seers-everyone')
      await press('channel-role-red')
      await elsewhere({ roles: ['green'] })
      await elsewhere({ roles: then })
      await press('channel-role-green')
      assert.deepEqual(lit('role-red', 'role-green', 'role-blue'), lights)
      await save()
      await pass(1000)
      assert.deepEqual([...parts.at(-1)!.add].sort(), ['green', 'red'])
      assert.deepEqual([[...seers.at(-1)!].sort(), inWindow()], [['green', 'red'], ''])
    })
}

for (const by of ['the keys', 'the button']) {
  const save = by === 'the keys' ? saveKey : () => submit('channel-name')
  for (const how of ['in turn', 'at once'])
    for (const theirs of ['one', 'garden'])
      test(`the form stays on the channel when who sees it changed somewhere else, the name was stored ${how} and another owner named it #${theirs} ${theirs === 'one' ? 'again' : 'since'}, saved by ${by}`, async () => {
        const named = (name: string) => (room = { ...room, channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, name } : one)), roles: room.roles.map((one) => ({ ...one, channels: one.channels?.map((kept: string) => (kept === 'one' ? name : kept)) })) as never })
        withThree({ roles: ['blue'] })
        await openOne()
        if (how === 'at once') {
          slow = /^PUT /
          await press('channel-cooldown-15')
          await saveKey()
          slow = null
        }
        await press('channel-role-red')
        lost = [/\/roles$/, () => {
          named(theirs)
          return says(409, { error: 'changed somewhere else', code: 'save_left' })
        }]
        type('channel-name', 'news')
        await save()
        for (const { go } of waits.splice(0)) go()
        await pass(1000)
        assert.equal(has('channel-name'), true)
        assert.deepEqual([propsAt('channel-name').value, lit('role-red', 'role-blue'), inWindow()], [theirs, [false, true], 'channel visibility not saved: changed somewhere else'])
        if (theirs !== 'one') return
        await renamedTo('news')
        assert.deepEqual([propsAt('channel-name').value, keys.save!.dirty], ['news', false])
      })
}

for (const by of ['the keys', 'the button']) {
  const save = by === 'the keys' ? saveKey : () => submit('channel-name')
  for (const gone of ['with the power', 'while the power is gone'])
    for (const beside of ['nothing', 'a name', 'a cooldown', 'a second name while the first is out'])
      test(`a waiting role deleted ${gone} is told as no such role and not sent once the power is back, saved with ${beside} by ${by}`, async () => {
        await roleWaits()
        if (gone === 'while the power is gone') await mayOrder(false)
        await roleDeleted('blue')
        await mayOrder(true)
        const isSecond = beside.startsWith('a second')
        if (isSecond) {
          slow = /^PUT /
          type('channel-name', 'early')
          await saveKey()
        }
        if (isSecond || beside === 'a name') type('channel-name', 'news')
        if (beside === 'a cooldown') await press('channel-cooldown-15')
        await save()
        for (let n = 0; n < 4; n += 1) await answerAll()
        await pass(1000)
        const sent = { [beside]: ['one "early"', 'early "news"'], nothing: [], 'a name': ['one "news"'], 'a cooldown': ['one/cooldown 15'] }[beside]
        const isClosed = isSecond && by === 'the button'
        assert.deepEqual([puts, has('channel-name'), inWindow()], [sent, !isClosed, `${isClosed ? '#news' : 'channel'} visibility not saved: no such role`])
        if (!isClosed) assert.deepEqual([lit('role-red', 'role-green'), keys.save!.dirty], [[false, true], false])
      })
}

for (const by of ['the keys', 'the button']) {
  const save = by === 'the keys' ? saveKey : () => submit('channel-name')
  const aboveHer = (roles: string[]) => {
    withThree({ roles: roles.filter((id) => id !== 'yellow') })
    room = { ...room, mine: false, owner: false, perms: { ...room.perms, ban: false }, roles: [...room.roles.map((one) => ({ ...one, perms: { ...PERMS, ban: false } })), role('yellow')] } as never
    byOther({ roles })
  }
  for (const starts of [[], ['red'], ['green', 'yellow']])
  for (const [what, theirs, later] of [
    ['gives it', ['red', 'yellow'], null],
    ['gives it alone', ['yellow'], null],
    ['gives it and takes it back', ['red', 'yellow'], ['red']]
  ] as [string, string[], string[] | null][])
    test(`a role above her is shown as it is stored and neither sent nor removed when another owner ${what} after she picked everyone and two roles in a channel kept to ${starts.join(' and ') || 'nobody'}, saved by ${by}`, async () => {
      aboveHer(starts)
      await openOne()
      for (const id of ['seers-everyone', 'role-red', 'role-blue']) await press(`channel-${id}`)
      await elsewhere({ roles: theirs })
      if (later) await elsewhere({ roles: later })
      assert.deepEqual([lit('seers-everyone', 'role-red', 'role-blue', 'role-yellow'), propsAt('channel-role-yellow')['aria-disabled']], [[false, true, true, !later], true])
      parts.length = 0
      await save()
      await pass(1000)
      const { add, remove } = parts.at(-1)!
      assert.deepEqual([add.includes('blue'), add.includes('yellow'), remove.includes('yellow'), parts.length, inWindow()], [true, false, false, 1, ''])
      if (by === 'the keys') assert.deepEqual([lit('role-red', 'role-blue', 'role-yellow'), keys.save!.dirty], [[true, true, !later], false])
    })
}

const LOST_REPEATS = [
  ['a role put in the place of the one she left', { roles: ['blue', 'red'] }, 2, 'blue', 'green'],
  ['a role beside hers in a hidden channel', { hidden: true }, 3, 'red', 'blue']
] as const
const renamedTo = async (name: string) => {
  room = { ...room, channels: room.channels.map((one) => (one.name === 'one' ? { ...one, name } : one)), roles: room.roles.map((one) => ({ ...one, channels: one.channels?.map((kept: string) => (kept === 'one' ? name : kept)) })) as never }
  heard({ what: 'channel_renamed', channel: 'one', name, uid: 'one' })
  await pass(300)
}
const waitsAfterRepeat = async (starts: object, order: number, save: () => Promise<void>, meanwhile?: () => Promise<void>) => {
  withThree(starts as ByOther)
  await openOne()
  await LEFT_TO_THEM[order]![2](save)
  const held = waits.length
  breaksOnce()
  slow = null
  for (const { go } of waits.splice(0, held)) go()
  slow = /^PUT /
  await pass(300)
  assert.equal(waits.length, 1)
  await meanwhile?.()
  lost = [/^PUT /, noLink]
  await answerAll()
  lost = null
  await pass(1000)
  assert.match(inWindow(), /^channel visibility not saved: /)
  parts.length = 0
  puts.length = 0
}
for (const [what, starts, order, hers, theirs] of LOST_REPEATS)
  for (const by of ['the keys', 'the button']) {
    const save = by === 'the keys' ? saveKey : () => submit('channel-name')
    const isDone = () => (by === 'the keys' ? !keys.save!.dirty : !has('channel-name'))

    for (const arrived of [true, false])
      for (const [beside, type2] of [['name', () => type('channel-name', 'news')], ['cooldown', () => press('channel-cooldown-15')]] as const)
        test(`a role that waits after a lost repeat is sent by the next bare save when a ${beside} was sent at once before it: ${what}${arrived ? ', the repeat had arrived' : ''}, saved by ${by}`, async () => {
          await waitsAfterRepeat(starts, order, save)
          if (arrived) await elsewhere({ roles: [theirs] })
          slow = /^PUT /
          type2()
          await save()
          breaksOnce()
          await answerAll()
          if (beside === 'name') await renamedTo('news')
          assert.deepEqual([rolePuts(), lit(`role-${hers}`, `role-${theirs}`)], [[], [true, true]])
          await save()
          await pass(1000)
          assert.deepEqual([parts.at(-1), isDone()], [{ add: [hers], remove: [] }, true])
        })

    for (const [end, answer, gone] of [
      ['gets no answer', noLink, false],
      ['gets no answer, the role taken off by another owner', noLink, true],
      ['is refused', () => says(403, { error: 'not allowed' }), false],
      ['is refused, the role taken off by another owner', () => says(403, { error: 'not allowed' }), true]
    ] as const)
      test(`a role stays lit when a name was saved while its second try was out and that try ${end}: ${what}, saved by ${by}`, async () => {
        withThree(starts as ByOther)
        await openOne()
        await LEFT_TO_THEM[order]![2](save)
        const held = waits.length
        breaksOnce()
        slow = null
        for (const { go } of waits.splice(0, held)) go()
        slow = /^PUT /
        await pass(300)
        type('channel-name', 'news')
        await save()
        if (gone) await elsewhere({ roles: [theirs] })
        puts.length = 0
        lost = [/roles$/, answer]
        await answerAll()
        lost = null
        await pass(1000)
        const isStored = end === 'is refused'
        assert.equal(puts.filter((put) => put.includes('news')).length, 1)
        assert.match(inWindow(), isStored ? /^$/ : /^channel visibility not saved: /)
        assert.equal(has('channel-name'), !isStored || by === 'the keys')
        if (has('channel-name')) assert.deepEqual([lit(`role-${hers}`), keys.save!.dirty], [[true], !isStored])
        if (isStored) return
        parts.length = 0
        await save()
        await pass(1000)
        assert.deepEqual([parts.at(-1)?.add.includes(hers), isDone()], [true, true])
      })

    test(`a role that waits after a lost repeat keeps the form open when another owner renames the channel: ${what}, saved by ${by}`, async () => {
      await waitsAfterRepeat(starts, order, save)
      await renamedTo('theirs')
      assert.equal(has('channel-name'), true)
      assert.deepEqual(lit(`role-${hers}`), [true])
    })

    test(`a role another owner gives while the repeat is out and takes off after it is not given back by her save: ${what}, saved by ${by}`, async () => {
      await waitsAfterRepeat(starts, order, save, async () => {
        room = { ...room, roles: [...room.roles, role('yellow')] }
        await elsewhere({ roles: [hers, theirs, 'yellow'] })
      })
      await elsewhere({ roles: [theirs] })
      await save()
      await pass(1000)
      assert.deepEqual([parts.at(-1), isDone()], [{ add: [hers], remove: [] }, true])
    })

    test(`a role that waits after a lost repeat is sent when another owner changes who sees the channel first: ${what}, saved by ${by}`, async () => {
      await waitsAfterRepeat(starts, order, save)
      room = { ...room, roles: [...room.roles, role('yellow')] }
      await elsewhere({ roles: [theirs, 'yellow'] })
      assert.deepEqual(lit(`role-${hers}`), [true])
      await save()
      await pass(1000)
      assert.deepEqual([parts.at(-1), isDone()], [{ add: [hers], remove: [] }, true])
    })
  }

for (const by of ['the keys', 'the button'])
  for (const [when, heard, kept] of [
    ['gives one of them', ['green'], ['green', 'red']],
    ['gives one of them and then the other', ['green', 'blue'], ['green', 'blue', 'red']]
  ] as const)
    for (const opens of [false, true])
      test(`a role that waits is added beside the roles of a lost repeat another owner ${when} in a channel they had ${opens ? 'opened to everyone' : 'hidden'}, saved by ${by}`, async () => {
        const save = by === 'the keys' ? saveKey : () => submit('channel-name')
        withThree({ roles: ['red', 'blue', 'green'] })
        await openOne()
        slow = /^PUT /
        await press('channel-role-red')
        await save()
        await elsewhere({ roles: [], hidden: !opens })
        await press('channel-role-red')
        await save()
        lost = [/^PUT /, noLink]
        await answerAll()
        lost = null
        assert.match(inWindow(), /^channel visibility not saved: /)
        for (let n = 1; n <= heard.length; n += 1) await elsewhere({ roles: heard.slice(0, n), hidden: false })
        assert.deepEqual(lit('role-red', ...heard.map((id) => `role-${id}`)), [true, ...heard.map(() => true)])
        parts.length = 0
        await save()
        await pass(1000)
        const { add, remove } = parts.at(-1)!
        assert.deepEqual([add, remove.filter((id) => heard.includes(id as never))], [['red'], []])
        assert.deepEqual([...new Set([...heard, ...add])].sort(), [...kept].sort())
      })

for (const by of ['the keys', 'the button']) {
  const save = by === 'the keys' ? saveKey : () => submit('channel-name')
  const isDone = () => (by === 'the keys' ? !keys.save!.dirty : !has('channel-name'))
  const shown = () => lit('role-red', 'role-blue', 'role-green')
  const loses = async () => {
    lost = [/^PUT /, noLink]
    await answerAll()
    lost = null
    await pass(1000)
    parts.length = 0
  }
  const repeatLost = async (starts: string[], hides: boolean, meanwhile?: () => Promise<void>, isOpen = false) => {
    if (!isOpen) {
      withThree({ roles: starts })
      await openOne()
    }
    slow = /^PUT /
    await press('channel-role-red')
    await save()
    await elsewhere({ roles: [], hidden: hides })
    await press('channel-role-red')
    await save()
    breaksOnce()
    const held = waits.splice(0)
    for (const { go } of held) go()
    await pass(300)
    assert.equal(waits.length, 1)
    await meanwhile?.()
    await loses()
    assert.match(inWindow(), /^channel visibility not saved: /)
  }

  for (const hides of [false, true]) {
    const how = `${hides ? 'hidden' : 'opened to everyone'} by another owner, saved by ${by}`

    for (const at of ['in turn', 'at once'] as const)
      for (const then of ['blue is added', 'only a name is saved', 'green is taken off'] as const)
        test(`a role another owner gives while a save after a lost repeat is out is lit in the form opened again and stays until it is taken off there, ${then}, ${at}: ${how}`, async () => {
          await repeatLost(['red', 'blue', 'green'], hides)
          slow = /^PUT /
          await save()
          const went = waits.length
          await elsewhere({ roles: ['red', 'green'], hidden: false })
          await press('channel-cancel')
          await press('channel-open-one')
          const seen = shown()
          if (then === 'blue is added') await press('channel-role-blue')
          else if (then === 'green is taken off') await press('channel-role-green')
          else type('channel-name', 'news')
          await save()
          const first = parts.length
          if (at === 'at once') breaksOnce()
          await answeredInOrder()
          await pass(1500)
          const last = parts.slice(first + (at === 'at once' ? 0 : 1)).at(-1)
          assert.deepEqual([went, seen, last?.remove.includes('green') ?? false, last?.add.includes('green') ?? false, last?.add.includes('blue') ?? false], [1, [true, false, true], then === 'green is taken off', false, then === 'blue is added'])
        })

    test(`roles the page hears after a lost repeat are lit before the save and stay: ${how}`, async () => {
      await repeatLost(['red', 'blue', 'green'], hides)
      assert.deepEqual(shown(), [true, false, false])
      await elsewhere({ roles: ['green'], hidden: false })
      assert.deepEqual(shown(), [true, false, true])
      await elsewhere({ roles: ['green', 'blue'], hidden: false })
      assert.deepEqual(shown(), [true, true, true])
      await save()
      await pass(1000)
      assert.deepEqual([parts.at(-1), isDone()], [{ add: ['red'], remove: [] }, true])
    })

    test(`a role heard after a lost repeat goes dark when it is taken off again and is not given back: ${how}`, async () => {
      await repeatLost(['red', 'blue', 'green'], hides)
      await elsewhere({ roles: ['green', 'blue'], hidden: false })
      await elsewhere({ roles: ['green'], hidden: false })
      assert.deepEqual(shown(), [true, false, true])
      await save()
      await pass(1000)
      assert.deepEqual([parts.at(-1), isDone()], [{ add: ['red'], remove: [] }, true])
    })

    test(`a role heard after a lost repeat and unticked stays dark and is taken off: ${how}`, async () => {
      await repeatLost(['red', 'blue', 'green'], hides)
      await elsewhere({ roles: ['green', 'blue'], hidden: false })
      await press('channel-role-blue')
      room = { ...room, roles: [...room.roles, role('yellow')] }
      await elsewhere({ roles: ['green', 'blue', 'yellow'], hidden: false })
      assert.deepEqual([...shown(), ...lit('role-yellow')], [true, false, true, true])
      await save()
      await pass(1000)
      assert.deepEqual([parts.at(-1), isDone()], [{ add: ['red'], remove: ['blue'] }, true])
    })

    test(`the waiting role unticked after the others were heard leaves them lit: ${how}`, async () => {
      await repeatLost(['red', 'blue', 'green'], hides)
      await elsewhere({ roles: ['green', 'blue'], hidden: false })
      await press('channel-role-red')
      assert.deepEqual([...lit('seers-everyone'), ...shown()], [false, false, true, true])
      await save()
      await pass(1000)
      const last = parts.at(-1)
      assert.deepEqual([last?.add ?? [], (last?.remove ?? []).filter((id) => id !== 'red'), rolePuts().every((put) => put !== 'one/roles []')], [[], [], true])
    })

    test(`a role heard after a lost repeat stays when a second save of the waiting role is lost too: ${how}`, async () => {
      await repeatLost(['red', 'blue', 'green'], hides)
      await elsewhere({ roles: ['green', 'blue'], hidden: false })
      slow = /^PUT /
      await save()
      await loses()
      assert.deepEqual(shown(), [true, true, true])
      await save()
      await pass(1000)
      assert.deepEqual([parts.at(-1), isDone()], [{ add: ['red'], remove: [] }, true])
    })

    test(`the waiting role unticked beside another role stays dark when another owner gives it, and is taken off: ${how}`, async () => {
      await repeatLost(['red', 'blue', 'green'], hides)
      await press('channel-role-blue')
      await press('channel-role-red')
      await elsewhere({ roles: ['red'], hidden: false })
      assert.deepEqual(shown(), [false, true, false])
      await save()
      await pass(1000)
      assert.deepEqual([parts.at(-1)?.add, parts.at(-1)?.remove.includes('red'), isDone()], [['blue'], true, true])
    })

    test(`the waiting role unticked and ticked again is still sent after a lost repeat: ${how}`, async () => {
      await repeatLost(['red', 'blue', 'green'], hides)
      await press('channel-role-red')
      await press('channel-role-red')
      await elsewhere({ roles: ['green'], hidden: false })
      assert.deepEqual(shown(), [true, false, true])
      await save()
      await pass(1000)
      assert.deepEqual([parts.at(-1)?.add, parts.at(-1)?.remove.filter((id) => id !== 'blue'), isDone()], [['red'], [], true])
    })

    test(`one role lit after everyone is the whole pick after a lost repeat: ${how}`, async () => {
      await repeatLost(['red', 'blue', 'green'], hides)
      await elsewhere({ roles: ['blue'], hidden: false })
      await press('channel-seers-everyone')
      await press('channel-role-red')
      await elsewhere({ roles: ['blue', 'green'], hidden: false })
      assert.deepEqual(shown(), [true, false, false])
      await save()
      await pass(1000)
      assert.deepEqual([parts.at(-1)?.add, parts.at(-1)?.remove.includes('blue')], [['red'], true])
    })
  }

  test(`a role given after the form was left empty by another owner is lit: saved by ${by}`, async () => {
    await repeatLost(['red', 'blue', 'green'], false)
    await elsewhere({ roles: ['green'] })
    await press('channel-role-red')
    await elsewhere({ roles: [] })
    assert.deepEqual([...lit('seers-everyone'), ...shown()], [true, false, false, false])
    await elsewhere({ roles: ['blue'] })
    assert.deepEqual([...lit('seers-everyone'), ...shown()], [false, false, true, false])
  })

  const pickAnew = async (...ids: string[]) => {
    await press('channel-seers-everyone')
    for (const id of ids) await press(`channel-role-${id}`)
  }
  for (const end of ['is stored', 'gets no answer', 'is refused'])
    test(`everyone and then red and blue, saved after the second try ${end}, are all that is stored, saved by ${by}`, async () => {
      withThree({ roles: ['blue', 'red'] })
      await openOne()
      await LEFT_TO_THEM[2]![2](save)
      const held = waits.length
      breaksOnce()
      slow = null
      for (const { go } of waits.splice(0, held)) go()
      slow = /^PUT /
      await pass(300)
      await pickAnew('red', 'blue')
      if (end === 'gets no answer') lost = [/^PUT /, noLink]
      if (end === 'is refused') lost = [/^PUT /, () => says(403, { error: 'not allowed' })]
      await answerAll()
      lost = null
      await pass(1000)
      parts.length = 0
      assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue', 'role-green'), [false, true, true, false])
      await save()
      await pass(1000)
      assert.deepEqual([[...seers.at(-1)!].sort(), [...parts.at(-1)!.add].sort(), parts.at(-1)!.remove, inWindow(), isDone()], [['blue', 'red'], ['blue', 'red'], ['green'], '', true])
    })

  for (const third of ['before it is lost', 'after it was lost'])
    test(`everyone and then red pressed while the second try is out goes out as pressed when it is saved ${third}, saved by ${by}`, async () => {
      withThree({ roles: ['blue', 'red'] })
      await openOne()
      await LEFT_TO_THEM[2]![2](save)
      breaksOnce()
      for (const { go } of waits.splice(0)) go()
      await pass(300)
      await pickAnew('red')
      if (third === 'before it is lost') await save()
      breaksOnce()
      await answerAll()
      await pass(1000)
      if (third === 'after it was lost') await save()
      await pass(1000)
      assert.deepEqual([seers.at(-1), parts.at(-1)!.add, [...parts.at(-1)!.remove].sort(), inWindow(), isDone()], [['red'], ['red'], ['blue', 'green'], '', true])
    })

  for (const hides of [true, false])
    test(`everyone and then the roles the form opened with are sent when another owner ${hides ? 'hid' : 'opened'} the channel, saved by ${by}`, async () => {
      await repeatLost(['red', 'blue', 'green'], hides, () => pickAnew('red', 'blue', 'green'))
      assert.deepEqual([shown(), lit('seers-everyone')], [[true, true, true], [false]])
      await save()
      await pass(1000)
      assert.deepEqual([[...seers.at(-1)!].sort(), [...parts.at(-1)!.add].sort(), parts.at(-1)!.remove, isDone()], [['blue', 'green', 'red'], ['blue', 'green', 'red'], [], true])
    })

  for (const picks of [['red', 'blue'], ['red']])
    for (const first of ['', 'everyone pressed before the save too, '])
      for (const [end, heard] of [['', null], [', the lost try arrived', ['green', 'blue']], [', the first save arrived late', ['green']], [', all taken off by another owner but red', ['red']]] as const)
        test(`everyone and then ${picks.join(' and ')} pressed while the second try is out is the whole pick${end}, ${first}saved by ${by}`, async () => {
          const pick = async (ids: string[]) => {
            await press('channel-seers-everyone')
            for (const id of ids) await press(`channel-role-${id}`)
          }
          if (first) {
            withThree({ roles: ['red', 'green'] })
            await openOne()
            slow = /^PUT /
            await pick(['blue'])
            await save()
            await pick(['red', 'blue'])
            await save()
            breaksOnce()
            const held = waits.splice(0)
            slow = null
            for (const { go } of held) go()
            slow = /^PUT /
            await pass(300)
            await pick(picks)
            lost = [/^PUT /, noLink]
            await answerAll()
            lost = null
            await pass(1000)
            parts.length = 0
            puts.length = 0
          } else await waitsAfterRepeat({ roles: ['blue', 'red'] }, 2, save, () => pick(picks))
          assert.match(inWindow(), /^channel visibility not saved: /)
          const lights = [false, true, picks.includes('blue'), false]
          assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue', 'role-green'), lights)
          if (heard) await elsewhere({ roles: [...heard] })
          assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue', 'role-green'), lights)
          await save()
          await pass(1000)
          const { add, remove } = parts.at(-1)!
          assert.deepEqual([rolePuts().length, [...seers.at(-1)!].sort(), [...add].sort(), remove.includes('green'), remove.includes('blue'), inWindow(), isDone()], [1, [...picks].sort(), [...picks].sort(), true, !picks.includes('blue'), '', true])
        })

  for (const when of ['before she presses it', 'after she pressed it'])
    test(`everyone pressed after a lost repeat opens the channel, also when another owner changed the roles ${when}, saved by ${by}`, async () => {
      await repeatLost(['red', 'blue', 'green'], false)
      if (when === 'before she presses it') {
        await elsewhere({ roles: ['red', 'blue'] })
        await elsewhere({ roles: ['red'] })
      }
      await press('channel-seers-everyone')
      if (when === 'after she pressed it') await elsewhere({ roles: ['blue'] })
      assert.deepEqual([...lit('seers-everyone'), ...shown()], [true, false, false, false])
      puts.length = 0
      parts.length = 0
      await save()
      await pass(1000)
      assert.deepEqual([rolePuts(), parts.at(-1), isDone()], [['one/roles []'], undefined, true])
    })

  for (const pressed of ['while the second try is out', 'after it was lost'])
    test(`a channel renamed by another owner leaves the form open with the role she unticked ${pressed} dark, and the next save takes it off, saved by ${by}`, async () => {
      const untick = () => press('channel-role-red')
      await waitsAfterRepeat({ hidden: true }, 3, save, pressed === 'after it was lost' ? undefined : untick)
      if (pressed === 'after it was lost') await untick()
      await renamedTo('theirs')
      assert.deepEqual([has('channel-name'), propsAt('channel-name').value, lit('seers-everyone', 'role-red', 'role-blue')], [true, 'theirs', [false, false, true]])
      await save()
      await pass(1000)
      assert.deepEqual([rolePuts(), parts, inWindow(), isDone()], [['theirs/roles ["blue"]'], [{ add: [], remove: ['red'] }], '', true])
    })

  test(`everyone pressed after a lost repeat opens a channel another owner then hides, saved by ${by}`, async () => {
    await repeatLost(['red', 'blue', 'green'], false)
    await press('channel-seers-everyone')
    await elsewhere({ roles: [], hidden: true })
    puts.length = 0
    await save()
    await pass(1000)
    assert.deepEqual([rolePuts(), inWindow(), isDone()], [['one/roles []'], '', true])
  })

  for (const how of ['in turn', 'at once'])
    for (const given of [true, false])
      test(`a waiting role is ${given ? 'not told once another owner gave it' : 'told as not allowed'} when a name is saved ${how} after the power is gone, saved by ${by}`, async () => {
        await repeatLost(['red', 'blue', 'green'], false)
        if (given) await elsewhere({ roles: ['red', 'green'] })
        await mayOrder(false)
        if (how === 'at once') slow = /^PUT /
        puts.length = 0
        type('channel-name', 'news')
        await save()
        if (how === 'at once') {
          breaksOnce()
          await answerAll()
        }
        await pass(1000)
        assert.deepEqual([[...new Set(puts)], inWindow()], [['one "news"'], given ? '' : here('channel visibility not saved: not allowed')])
      })

  for (const how of ['in turn', 'at once'])
    for (const back of [true, false])
      test(`a role taken off beside a waiting one ${back ? 'is told as not allowed while the channel has both' : 'is not told once it left the channel and the waiting one is there'}, when a name is saved ${how} after the power is gone, saved by ${by}`, async () => {
        withThree({ roles: ['red', 'blue'] })
        await openOne()
        slow = /^PUT /
        for (const id of ['red', 'green']) await press(`channel-role-${id}`)
        await save()
        await elsewhere({ roles: [] })
        for (const id of ['red', 'green']) await press(`channel-role-${id}`)
        await save()
        breaksOnce()
        const held = waits.splice(0)
        for (const { go } of held) go()
        await pass(300)
        await loses()
        await elsewhere({ roles: back ? ['red', 'green'] : ['red'] })
        assert.deepEqual(shown(), [true, false, false])
        await mayOrder(false)
        if (how === 'at once') slow = /^PUT /
        puts.length = 0
        type('channel-name', 'news')
        await save()
        if (how === 'at once') {
          breaksOnce()
          await answerAll()
        }
        await pass(1000)
        assert.deepEqual([[...new Set(puts)], inWindow()], [['one "news"'], back ? 'channel visibility not saved: not allowed' : ''])
      })

  const ALL_MARK: [string, string[], () => Promise<void>][] = [
    ['a save that named a deleted role', ['green'], async () => {
      await press('channel-seers-everyone')
      await press('channel-role-blue')
      room = { ...room, roles: room.roles.filter((one) => one.id !== 'blue') }
      lost = [/\/roles$/, () => says(404, { error: 'no such role', code: 'role_gone' })]
      await save()
      await pass(1000)
      lost = null
    }],
    ['a second try that was left for a newer save', ['red'], async () => {
      slow = /^PUT /
      await press('channel-seers-everyone')
      await save()
      breaksOnce()
      waits.splice(0, 1)[0]!.go()
      await pass(300)
      await elsewhere({ roles: ['green'] })
      lost = [/\/roles$/, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
      await answerAll()
      lost = null
    }]
  ]
  for (const [what, starts, goes] of ALL_MARK)
    for (const beside of ['cooldown', 'name'])
      test(`a role pressed on and off after everyone ended in ${what} follows the page, and a ${beside} is saved alone, saved by ${by}`, async () => {
        withThree({ roles: starts })
        await openOne()
        await goes()
        assert.deepEqual(lit('seers-everyone', 'role-green'), [false, true])
        for (let i = 0; i < 2; i += 1) await press('channel-role-red')
        await elsewhere({ roles: [] })
        assert.deepEqual(lit('seers-everyone', 'role-green'), [true, false])
        const before = rolePuts().length
        if (beside === 'cooldown') await press('channel-cooldown-15')
        else type('channel-name', 'news')
        await save()
        await pass(1000)
        assert.deepEqual([rolePuts().length - before, isDone()], [0, true])
      })

  test(`a role pressed on and off after an everyone without an answer was heard follows another owner, saved by ${by}`, async () => {
    withThree({ roles: ['red'] })
    await openOne()
    await press('channel-seers-everyone')
    lost = [/\/roles$/, () => says(502, { error: 'bad gateway' })]
    await save()
    await pass(1000)
    lost = null
    await elsewhere({ roles: [] })
    for (let i = 0; i < 2; i += 1) await press('channel-role-blue')
    await elsewhere({ roles: ['green'] })
    assert.deepEqual(lit('seers-everyone', 'role-blue', 'role-green'), [false, false, true])
    const before = rolePuts().length
    type('channel-name', 'news')
    await save()
    await pass(1000)
    assert.deepEqual([rolePuts().length - before, isDone()], [0, true])
  })

  test(`everyone and then the same role while that role is being saved stays lit when another owner opens the channel, and is sent, saved by ${by}`, async () => {
    withThree({ roles: [] })
    await openOne()
    slow = /^PUT /
    await press('channel-role-red')
    await saveKey()
    await press('channel-seers-everyone')
    await press('channel-role-red')
    await answerAll()
    await elsewhere({ roles: [] })
    assert.deepEqual(lit('seers-everyone', 'role-red'), [false, true])
    const before = rolePuts().length
    await save()
    await pass(1000)
    assert.deepEqual([rolePuts().slice(before), isDone()], [['one/roles ["red"]'], true])
  })

  for (const pressed of ['while the second try is out', 'after it was lost'])
    test(`a form whose unticked role another owner took off before renaming the channel, unticked ${pressed}, has nothing to save, saved by ${by}`, async () => {
      const untick = () => press('channel-role-red')
      await waitsAfterRepeat({ hidden: true }, 3, save, pressed === 'after it was lost' ? undefined : untick)
      if (pressed === 'after it was lost') await untick()
      await elsewhere({ roles: ['blue'] })
      await renamedTo('theirs')
      assert.deepEqual([propsAt('channel-name').value, lit('seers-everyone', 'role-red', 'role-blue'), keys.save!.dirty], ['theirs', [false, false, true], false])
      await save()
      await pass(1000)
      assert.deepEqual([puts, inWindow(), isDone()], [[], '', true])
    })

  const OVER_HERS: [string, ByOther][] = [
    ['keeps the channel to another role', { roles: ['green'] }],
    ['keeps the channel to her role and another', { roles: ['blue', 'green'] }],
    ['hides the channel', { roles: [], hidden: true }]
  ]
  for (const [how, change] of OVER_HERS)
    for (const named of [false, true])
      test(`everyone and then the role the channel had is her pick when another owner ${how}${named ? ' after a name of hers was stored' : ''}: it stays lit and exactly it is sent, saved by ${by}`, async () => {
        withThree({ roles: ['blue'] })
        await openOne()
        if (named) {
          await press('channel-cooldown-15')
          await saveKey()
          await pass(500)
          byOther({ cooldown: 15 })
        }
        await press('channel-seers-everyone')
        await press('channel-role-blue')
        await elsewhere(change)
        assert.deepEqual([lit('seers-everyone', 'role-blue', 'role-green'), keys.save!.dirty], [[false, true, false], true])
        puts.length = 0
        parts.length = 0
        await save()
        await pass(500)
        assert.deepEqual([rolePuts(), parts.at(-1)?.add, parts.at(-1)?.remove, inWindow(), isDone()], [['one/roles ["blue"]'], ['blue'], change.roles!.includes('green') ? ['green'] : [], '', true])
      })

  for (const [how, change] of OVER_HERS)
    test(`everyone and then the role the channel had is her pick when another owner ${how} while a name is out, saved by ${by}`, async () => {
      withThree({ roles: ['blue'] })
      await openOne()
      await press('channel-seers-everyone')
      await press('channel-role-blue')
      slow = /^PUT /
      type('channel-name', 'news')
      await save()
      await elsewhere(change)
      await answerAll()
      assert.equal(has('channel-name'), true)
      assert.deepEqual(lit('seers-everyone', 'role-blue', 'role-green'), [false, true, false])
      puts.length = 0
      await save()
      await pass(500)
      assert.deepEqual([rolePuts().map((put) => put.split(' ')[1]), inWindow(), isDone()], [['["blue"]'], '', true])
    })

  for (const from of ['an open channel', 'a channel kept to another role', 'a lost second try'])
    for (const saved of [false, true])
      test(`roles picked after everyone in ${from} are exactly what is kept when another owner gives a role later${saved ? ' and takes one of them off again' : ''}, saved by ${by}`, async () => {
        if (from === 'a lost second try') await repeatLost(['red', 'green'], false)
        else {
          withThree({ roles: from.startsWith('an') ? [] : ['red', 'green'] })
          await openOne()
        }
        await press('channel-role-red')
        await press('channel-seers-everyone')
        for (const id of ['red', 'blue']) await press(`channel-role-${id}`)
        await elsewhere({ roles: from.startsWith('an') ? ['green'] : ['red', 'green'] })
        assert.deepEqual([...lit('seers-everyone'), ...shown(), keys.save!.dirty], [false, true, true, false, true])
        room = { ...room, roles: [...room.roles, role('yellow')] }
        await elsewhere({ roles: ['green', 'yellow'] })
        assert.deepEqual([...shown(), ...lit('role-yellow'), keys.save!.dirty], [true, true, false, false, true])
        if (saved) await elsewhere({ roles: ['yellow'] })
        parts.length = 0
        await save()
        await pass(1000)
        const { add, remove } = parts.at(-1) ?? { add: [], remove: [] }
        assert.deepEqual([[...add].sort(), remove.includes('yellow'), remove.includes('green') || saved, [...seers.at(-1)!].sort(), inWindow(), isDone()], [['blue', 'red'], true, true, ['blue', 'red'], '', true])
      })

  const ENDS: [string, () => Promise<void>][] = [
    ['another owner gives it', () => elsewhere({ roles: ['green', 'blue'] })],
    ['another owner gives it with a role beside it', () => elsewhere({ roles: ['green', 'blue', 'red'] })]
  ]
  for (const how of ['in turn', 'at once'])
    test(`an older list without an answer keeps its own reason when a waiting role is held back ${how}, saved by ${by}`, async () => {
      withThree({ roles: ['red', 'blue', 'green'] })
      await openOne()
      await press('channel-role-blue')
      await saveLost('roles', noLink)
      await press('channel-cancel')
      await pass(600)
      await press('channel-open-one')
      await repeatLost([], false, undefined, true)
      await mayOrder(false)
      if (how === 'at once') slow = /^PUT /
      type('channel-name', 'news')
      await save()
      if (how === 'at once') {
        breaksOnce()
        await answerAll()
      }
      await pass(1000)
      assert.equal(inWindow(), here('channel visibility not saved: could not reach the server'))
    })

  const blueDeleted = async () => {
    room = { ...room, roles: room.roles.filter((one) => one.id !== 'blue') }
    heard({ what: 'unrole', id: 'blue', channels_changed: true })
    await pass(300)
  }
  for (const beside of ['name', 'cooldown'])
    test(`the last waiting role unticked after one she had unticked was deleted from the group is not sent with a ${beside} once another owner gave a role, saved by ${by}`, async () => {
      withThree({ roles: ['red', 'blue', 'green'] })
      room = { ...room, roles: [...room.roles, role('yellow')] }
      await openOne()
      slow = /^PUT /
      for (const id of ['red', 'blue']) await press(`channel-role-${id}`)
      await save()
      await elsewhere({ roles: ['red', 'blue', 'green', 'yellow'] })
      for (const id of ['red', 'blue']) await press(`channel-role-${id}`)
      await save()
      breaksOnce()
      for (const { go } of waits.splice(0)) go()
      await pass(300)
      await loses()
      await elsewhere({ roles: ['green'] })
      assert.deepEqual([...shown(), ...lit('role-yellow')], [true, true, true, false])
      await press('channel-role-blue')
      await mayOrder(false)
      await blueDeleted()
      slow = null
      type('channel-name', 'news')
      await saveKey()
      await pass(1000)
      room = { ...room, perms: { ...room.perms, channels: true } }
      await pageNamed('news', ['green'])
      await press('channel-role-red')
      await pageNamed('news', ['green', 'yellow'])
      assert.deepEqual([lit('role-red', 'role-green', 'role-yellow'), keys.save!.dirty], [[false, true, true], false])
      puts.length = 0
      if (beside === 'name') type('channel-name', 'second')
      else await press('channel-cooldown-15')
      await save()
      await pass(1000)
      assert.deepEqual([puts, inWindow(), isDone()], [[beside === 'name' ? 'news "second"' : 'news/cooldown 15'], '', true])
    })

  for (const how of ['in turn', 'at once'])
    for (const when of ['before the name is saved', 'while the name is out'])
      test(`one of two waiting roles deleted from the group ${when} ${how} after the power is gone leaves the form, and the other is told as not allowed, saved by ${by}`, async () => {
        withThree({ roles: ['blue', 'red'] })
        await openOne()
        slow = /^PUT /
        for (const id of ['blue', 'red']) await press(`channel-role-${id}`)
        await save()
        await elsewhere({ roles: ['green'] })
        for (const id of ['blue', 'red']) await press(`channel-role-${id}`)
        await save()
        breaksOnce()
        const held = waits.splice(0)
        for (const { go } of held) go()
        await pass(300)
        await loses()
        await elsewhere({ roles: ['green'] })
        assert.deepEqual(shown(), [true, true, true])
        await mayOrder(false)
        if (when.startsWith('before')) await blueDeleted()
        slow = /^PUT /
        puts.length = 0
        type('channel-name', 'news')
        await save()
        if (how === 'at once') {
          breaksOnce()
          const out = waits.splice(0)
          for (const { go } of out) go()
          await pass(300)
        }
        if (when.startsWith('while')) await blueDeleted()
        await answerAll()
        await pass(1000)
        assert.equal(inWindow(), here('channel visibility not saved: not allowed'))
        if (by === 'the keys') {
          room = { ...room, perms: { ...room.perms, channels: true } }
          await pageNamed('news', ['green'])
          assert.deepEqual([lit('role-red', 'role-green'), keys.save!.dirty], [[true, true], true])
          puts.length = 0
          parts.length = 0
          await save()
          await pass(1000)
          assert.deepEqual([puts.length, seers.at(-1)?.slice().sort(), parts, inWindow(), isDone()], [1, ['green', 'red'], [{ add: ['red'], remove: [] }], '', true])
        }
      })

  for (const beside of ['name', 'cooldown'])
    test(`the other waiting role unticked after one was deleted from the group is not sent with a ${beside} once another owner gave a role, saved by ${by}`, async () => {
      withThree({ roles: ['red', 'blue', 'green'] })
      room = { ...room, roles: [...room.roles, role('yellow')] }
      await openOne()
      slow = /^PUT /
      for (const id of ['red', 'blue']) await press(`channel-role-${id}`)
      await save()
      await elsewhere({ roles: ['red', 'blue', 'green', 'yellow'] })
      for (const id of ['red', 'blue']) await press(`channel-role-${id}`)
      await save()
      breaksOnce()
      for (const { go } of waits.splice(0)) go()
      await pass(300)
      await loses()
      await elsewhere({ roles: ['green'] })
      assert.deepEqual([...shown(), ...lit('role-yellow')], [true, true, true, false])
      await mayOrder(false)
      await blueDeleted()
      slow = null
      type('channel-name', 'news')
      await saveKey()
      await pass(1000)
      assert.equal(inWindow(), 'channel visibility not saved: not allowed')
      room = { ...room, perms: { ...room.perms, channels: true } }
      await pageNamed('news', ['green'])
      await press('channel-role-red')
      await pageNamed('news', ['green', 'yellow'])
      assert.deepEqual([lit('role-red', 'role-green', 'role-yellow'), keys.save!.dirty], [[false, true, true], false])
      puts.length = 0
      if (beside === 'name') type('channel-name', 'second')
      else await press('channel-cooldown-15')
      await save()
      await pass(1000)
      assert.deepEqual([puts, inWindow(), isDone()], [[beside === 'name' ? 'news "second"' : 'news/cooldown 15'], '', true])
    })

  for (const how of ['in turn', 'at once'])
    for (const when of ['before the name is saved', 'while the name is out'])
      test(`a waiting role deleted from the group ${when} ${how} after the power is gone is told once as no such role and leaves the form, saved by ${by}`, async () => {
        await roleWaits()
        await mayOrder(false)
        if (when.startsWith('before')) await blueDeleted()
        slow = /^PUT /
        type('channel-name', 'news')
        await save()
        if (how === 'at once') {
          breaksOnce()
          const held = waits.splice(0)
          for (const { go } of held) go()
          await pass(300)
        }
        if (when.startsWith('while')) await blueDeleted()
        await answerAll()
        await pass(1000)
        assert.deepEqual([[...new Set(puts)], inWindow()], [['one "news"'], here('channel visibility not saved: no such role')])
        if (by === 'the keys') {
          type('channel-name', 'second')
          await save()
          await pass(1000)
          assert.deepEqual([rolePuts(), inWindow()], [[], ''])
          room = { ...room, perms: { ...room.perms, channels: true } }
          await pageNamed('second', ['green'])
          assert.deepEqual([lit('role-red', 'role-green'), keys.save!.dirty], [[false, true], false])
        }
      })

  for (const how of ['in turn', 'at once'])
    for (const [what, change] of ENDS)
      test(`a waiting role is not told when ${what} while the name is out ${how} after the power is gone, saved by ${by}`, async () => {
        await roleWaits()
        await mayOrder(false)
        slow = /^PUT /
        type('channel-name', 'news')
        await save()
        if (how === 'at once') {
          breaksOnce()
          const held = waits.splice(0)
          for (const { go } of held) go()
          await pass(300)
        }
        await change()
        await answerAll()
        await pass(1000)
        assert.deepEqual([[...new Set(puts)], inWindow()], [['one "news"'], ''])
      })

  test(`a heard role pressed off and on stays lit when another owner takes it off, and is sent, saved by ${by}`, async () => {
    await repeatLost(['red', 'blue', 'green'], false)
    await elsewhere({ roles: ['green', 'blue'] })
    await press('channel-role-blue')
    await press('channel-role-blue')
    await elsewhere({ roles: ['green'] })
    assert.deepEqual(shown(), [true, true, true])
    await save()
    await pass(1000)
    assert.deepEqual([[...(parts.at(-1)?.add ?? [])].sort(), parts.at(-1)?.remove, isDone()], [['blue', 'red'], [], true])
  })

  const PUT_BACK: [string, boolean, () => Promise<void>][] = [
    ['was left for a newer one', false, async () => {
      await elsewhere({ roles: ['blue', 'green'] })
      await press('channel-role-blue')
      lost = [/\/roles$/, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
    }],
    ['named a deleted role', false, async () => {
      await elsewhere({ roles: ['blue'] })
      await press('channel-role-blue')
      room = { ...room, roles: room.roles.filter((one) => one.id !== 'red') }
      lost = [/\/roles$/, () => says(404, { error: 'no such role', code: 'role_gone' })]
    }],
    ['asked who sees the channel', true, async () => {
      await press('channel-role-red')
      await elsewhere({ roles: ['red'], hidden: false })
    }]
  ]
  for (const [what, hides, goes] of PUT_BACK)
    for (const beside of ['cooldown', 'name'])
      test(`roles pressed before a save that ${what} follow the page afterwards, and a ${beside} is saved alone, saved by ${by}`, async () => {
        await repeatLost(['red', 'blue', 'green'], hides)
        await goes()
        await save()
        await pass(1000)
        lost = null
        const before = rolePuts().length
        await elsewhere({ roles: ['green'], hidden: false })
        assert.deepEqual(lit('role-blue', 'role-green'), [false, true])
        if (beside === 'cooldown') await press('channel-cooldown-15')
        else type('channel-name', 'news')
        await save()
        await pass(1000)
        assert.deepEqual([rolePuts().length - before, isDone()], [0, true])
      })

  for (const [what, hides, goes] of PUT_BACK)
    for (const beside of ['', ' beside a cooldown that was stored'])
      for (const left of hides ? [false, true] : [false])
        test(`a list that arrived is ${hides ? 'told while an older one may still hide the channel' : 'not told because of a role of an older one'}, after a save that ${what}${beside}${left ? ', until a newer list is left as changed somewhere else' : ''}, saved by ${by}`, async () => {
          room = { ...room, roles: [...room.roles, role('yellow')] }
          await repeatLost(['red', 'blue', 'green'], hides)
          await goes()
          if (beside) await press('channel-cooldown-60')
          await save()
          await pass(1000)
          lost = null
          await press('channel-role-yellow')
          lost = [/^PUT /, noLink]
          await save()
          await pass(1000)
          lost = null
          slow = /^PUT /
          const again = async (cooldown: number) => {
            await press('channel-cancel')
            await press('channel-open-one')
            await press(`channel-cooldown-${cooldown}`)
            await saveKey()
          }
          await again(15)
          for (const { id } of room.roles) if (lit(`role-${id}`)[0]) await press(`channel-role-${id}`)
          await elsewhere({ roles: [], hidden: true })
          await saveKey()
          await again(60)
          waits.splice(0, 1)[0]!.go()
          await pass(300)
          await elsewhere({ roles: room.roles.map((one) => one.id), hidden: false })
          await press('channel-cancel')
          await press('channel-open-one')
          for (let i = 0; i < 2; i += 1) await press('channel-role-green')
          await nameAndSave('news')
          byOther({ cooldown: 60 })
          await answerAll()
          await pass(1000)
          assert.deepEqual([inWindow(), has('channel-name')], [hides ? '#news visibility not saved: could not reach the server' : '', false])
          if (!hides) return
          await pageNamed('news', room.roles.map((one) => one.id))
          await press('channel-open-news')
          await press('channel-role-green')
          if (left) lost = [/\/roles$/, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
          await submit('channel-name')
          await pass(1000)
          lost = null
          if (left) {
            assert.deepEqual([inWindow(), has('channel-name')], ['channel visibility not saved: changed somewhere else', true])
            await press('channel-cooldown-30')
            await submit('channel-name')
            await pass(1000)
          }
          assert.deepEqual([inWindow(), has('channel-name')], ['', false])
        })

  test(`only roles the page holds are lit beside the waiting one when another was unticked while the repeat is out, saved by ${by}`, async () => {
    await repeatLost(['red', 'blue', 'green'], false, () => press('channel-role-green'))
    assert.deepEqual(shown(), [true, false, false])
    await elsewhere({ roles: ['green', 'blue'] })
    assert.deepEqual(shown(), [true, true, false])
    await save()
    await pass(1000)
    assert.deepEqual([parts.at(-1), isDone()], [{ add: ['red'], remove: ['green'] }, true])
  })

  for (const beside of ['cooldown', 'name'])
    test(`a role pressed on and off in a hidden channel follows the page after a save that named a deleted role, and a ${beside} is saved alone, saved by ${by}`, async () => {
      await repeatLost(['red', 'blue', 'green'], true)
      for (let i = 0; i < 2; i += 1) await press('channel-role-blue')
      room = { ...room, roles: room.roles.filter((one) => one.id !== 'red') }
      lost = [/\/roles$/, () => says(404, { error: 'no such role', code: 'role_gone' })]
      await save()
      await pass(1000)
      lost = null
      const before = rolePuts().length
      await elsewhere({ roles: ['blue'], hidden: false })
      assert.deepEqual(lit('seers-everyone', 'role-blue'), [false, true])
      if (beside === 'cooldown') await press('channel-cooldown-15')
      else type('channel-name', 'news')
      await save()
      await pass(1000)
      assert.deepEqual([rolePuts().length - before, isDone()], [0, true])
    })

  test(`a role unticked while the repeat is out stays dark when the page hears it and is taken off, saved by ${by}`, async () => {
    await repeatLost(['red', 'blue'], false, () => press('channel-role-blue'))
    await elsewhere({ roles: ['blue'] })
    assert.deepEqual(shown(), [true, false, false])
    await save()
    await pass(1000)
    assert.deepEqual([parts.at(-1), isDone()], [{ add: ['red'], remove: ['blue'] }, true])
  })

  test(`a role given after her list went out stays when a name goes out with that list once more, saved by ${by}`, async () => {
    await repeatLost(['red', 'blue', 'green'], false)
    slow = /^PUT /
    await save()
    await elsewhere({ roles: ['green'] })
    type('channel-name', 'news')
    await save()
    breaksOnce()
    await answerAll()
    assert.deepEqual(parts.at(-1), { add: ['red'], remove: ['blue'] })
  })

  for (const hides of [false, true]) {
    const how = `${hides ? 'hidden' : 'opened to everyone'} by another owner, saved by ${by}`

    test(`a waiting role another owner gave is taken off when it is unticked: ${how}`, async () => {
      await repeatLost(['red', 'blue', 'green'], hides)
      await elsewhere({ roles: ['red', 'green'], hidden: false })
      assert.deepEqual(shown(), [true, false, true])
      await press('channel-role-red')
      await save()
      await pass(1000)
      assert.deepEqual([parts.at(-1)?.add, parts.at(-1)?.remove.includes('red'), parts.at(-1)?.remove.includes('green')], [[], true, false])
    })

    test(`a waiting role another owner gave alone ${hides ? 'asks who sees the channel' : 'opens the channel to everyone'} when it is unticked: ${how}`, async () => {
      await repeatLost(['red', 'blue', 'green'], hides)
      await elsewhere({ roles: ['red'], hidden: false })
      await press('channel-role-red')
      await save()
      await pass(1000)
      if (hides) assert.deepEqual([parts, inWindow(), has('channel-name')], [[], 'channel visibility not saved: pick everyone or a role', true])
      else assert.deepEqual([rolePuts().at(-1), parts.at(-1)?.add, parts.at(-1)?.remove.includes('red'), isDone()], ['one/roles []', [], true, true])
    })

    for (const again of [false, true])
      test(`a waiting role another owner gave alone and took off again leaves nothing to save${again ? ', and the form shows the role given next' : ''}: ${how}`, async () => {
        await repeatLost(['red', 'blue', 'green'], hides)
        await elsewhere({ roles: ['red'], hidden: false })
        await elsewhere({ roles: [], hidden: hides })
        assert.deepEqual([shown(), lit('seers-everyone')], [[false, false, false], [!hides]])
        if (again) {
          await elsewhere({ roles: ['green'], hidden: false })
          assert.deepEqual([shown(), lit('seers-everyone')], [[false, false, true], [false]])
        }
        const before = rolePuts().length
        await save()
        await pass(1000)
        assert.deepEqual([rolePuts().length - before, isDone()], [0, true])
      })

    test(`a waiting role another owner gave and took off again is not given back: ${how}`, async () => {
      await repeatLost(['red', 'blue', 'green'], hides)
      await elsewhere({ roles: ['red', 'green'], hidden: false })
      await elsewhere({ roles: ['green'], hidden: false })
      assert.deepEqual(shown(), [false, false, true])
      await save()
      await pass(1000)
      assert.deepEqual(parts.flatMap((part) => part?.add ?? []), [])
    })
  }
}

const offTheChannel = async (roles: string[]) => {
  byOther({ roles })
  await elsewhere({})
}
for (const by of ['the keys', 'the button']) {
  const save = by === 'the keys' ? saveKey : () => submit('channel-name')
  for (const how of ['in turn', 'at once'])
    test(`a role ticked beside a waiting one and taken back while its save is out is taken away by the next save, saved by ${by}, ${how}`, async () => {
      await roleWaits()
      slow = /^PUT /
      await press('channel-role-red')
      await save()
      await press('channel-role-red')
      if (how === 'at once') breaksOnce()
      await answerAll()
      assert.deepEqual([has('channel-name'), lit('role-red', 'role-blue', 'role-green')], [true, [false, true, true]])
      await offTheChannel(['red', 'blue', 'green'])
      parts.length = 0
      await save()
      await pass(1000)
      assert.deepEqual([parts.at(-1), by === 'the keys' ? keys.save!.dirty : has('channel-name')], [{ add: [], remove: ['red'] }, false])
    })

  test(`another owner's role swapped out and back beside a waiting one while that save is out is given back by the next save, saved by ${by}`, async () => {
    await roleWaits()
    slow = /^PUT /
    await press('channel-role-green')
    await press('channel-role-red')
    await save()
    await press('channel-role-red')
    await press('channel-role-green')
    await answerAll()
    assert.deepEqual([has('channel-name'), lit('role-red', 'role-blue', 'role-green')], [true, [false, true, true]])
    parts.length = 0
    await save()
    await pass(1000)
    assert.deepEqual(parts.at(-1), { add: ['green'], remove: ['red'] })
  })

  test(`a role ticked beside a waiting one and taken back after its save got no answer is taken away together with a name, saved by ${by}`, async () => {
    await roleWaits()
    await press('channel-role-red')
    lost = [/roles$/, NO_ANSWER[0]![1]]
    await save()
    lost = null
    await pass(1000)
    await press('channel-role-red')
    await offTheChannel(['red', 'blue', 'green'])
    parts.length = 0
    puts.length = 0
    type('channel-name', 'news')
    await save()
    await pass(1000)
    assert.deepEqual([parts.at(-1)?.remove, puts.at(-1)], [['red'], 'one "news"'])
  })

  test(`a name saved while the second try is out does not make a later save give back the role that waited, saved by ${by}`, async () => {
    withThree({ roles: ['blue', 'red'] })
    await openOne()
    await LEFT_TO_THEM[2]![2](save)
    const held = waits.length
    breaksOnce()
    slow = null
    for (const { go } of waits.splice(0, held)) go()
    slow = /^PUT /
    await pass(300)
    type('channel-name', 'news')
    await save()
    lost = [/roles$/, () => {
      lost = null
      return says(503, { error: 'broke' })
    }]
    await answerAll()
    await pass(1000)
    assert.equal(by === 'the keys' ? keys.save!.dirty : has('channel-name'), false)
    await offTheChannel(['green'])
    if (!has('channel-name')) await press('channel-open-one')
    parts.length = 0
    assert.deepEqual(lit('role-blue'), [false])
    await save()
    await pass(1000)
    assert.deepEqual(parts, [])
  })

  test(`roles ticked again while everyone is being saved from a form that waited all go out once the page heard that everyone, saved by ${by}`, async () => {
    await waitsAfterRepeat({ roles: ['blue', 'red'] }, 2, save)
    slow = /^PUT /
    await press('channel-seers-everyone')
    await save()
    for (const id of ['blue', 'green']) await press(`channel-role-${id}`)
    await elsewhere({ roles: [] })
    await answerAll()
    assert.deepEqual([has('channel-name'), lit('role-red', 'role-blue', 'role-green')], [true, [false, true, true]])
    parts.length = 0
    await save()
    await pass(1000)
    assert.deepEqual([parts.at(-1)?.add.sort(), by === 'the keys' ? keys.save!.dirty : has('channel-name')], [['blue', 'green'], false])
  })

  test(`a role that waited is not given back when another owner swapped their own for it and took it off again, saved by ${by}`, async () => {
    await roleWaits()
    await elsewhere({ roles: ['blue'] })
    await elsewhere({ roles: ['red'] })
    assert.deepEqual(lit('role-red', 'role-blue', 'role-green'), [true, false, false])
    await save()
    await pass(1000)
    assert.deepEqual(parts, [])
  })

  test(`a name closes the form once another owner swapped their own role for the one that waited, saved by ${by}`, async () => {
    await roleWaits()
    await elsewhere({ roles: ['blue'] })
    type('channel-name', 'news')
    await save()
    await pass(1000)
    assert.deepEqual([puts, by === 'the keys' ? keys.save!.dirty : has('channel-name')], [['one "news"'], false])
  })

  for (const [what, starts, order, hers, theirs] of LOST_REPEATS)
    for (const pressed of ['while the second try is out', 'after it was lost'])
      for (const arrived of [true, false]) {
        const offAndOn = async () => {
          for (const _ of [1, 2]) await press(`channel-role-${hers}`)
        }
        const waitsPressed = async () => {
          await waitsAfterRepeat(starts, order, save, pressed === 'while the second try is out' ? offAndOn : undefined)
          if (pressed === 'after it was lost') await offAndOn()
          if (arrived) await elsewhere({ roles: [theirs] })
          assert.deepEqual(lit(`role-${hers}`, `role-${theirs}`), [true, true])
        }
        const when = `${what}, ${pressed}${arrived ? ', and it had arrived' : ''}, saved by ${by}`
        test(`a role that waits and is pressed off and on is sent by the next save: ${when}`, async () => {
          await waitsPressed()
          await save()
          await pass(1000)
          assert.deepEqual([parts.at(-1), by === 'the keys' ? keys.save!.dirty : has('channel-name')], [{ add: [hers], remove: [] }, false])
        })
        test(`a role that waits and is pressed off and on keeps the form open when another owner renames the channel: ${when}`, async () => {
          await waitsPressed()
          await renamedTo('theirs')
          assert.equal(has('channel-name'), true)
          assert.deepEqual(lit(`role-${hers}`), [true])
        })
      }
}

for (const [what, starts, order, pressed, shown, part] of [
  ['the role she kept is unticked', { roles: ['blue', 'red'] }, 2, 'role-red', [false, true, true], { add: ['blue'], remove: ['red'] }],
  ['the role she ticked again is unticked', { roles: ['blue', 'red'] }, 2, 'role-blue', [false, false, true], { add: [], remove: ['blue'] }],
  ['a role is ticked in a channel that was hidden', { hidden: true }, 3, 'role-green', [true, true, true], { add: ['red', 'green'], remove: [] }],
  ['her only role is unticked in a channel that was hidden', { hidden: true }, 3, 'role-red', [false, true, false], { add: [], remove: ['red'] }]
] as const)
  for (const by of ['the keys', 'the button'])
    test(`another owner's role stays when ${what} while the repeat is out and that repeat gets no answer, saved by ${by}`, async () => {
      const save = by === 'the keys' ? saveKey : () => submit('channel-name')
      await waitsAfterRepeat(starts, order, save, () => press(`channel-${pressed}`))
      assert.deepEqual(lit('role-red', 'role-blue', 'role-green'), shown)
      await save()
      await pass(1000)
      assert.deepEqual([parts.at(-1), by === 'the keys' ? keys.save!.dirty : has('channel-name')], [part, false])
    })

for (const by of ['the keys', 'the button']) {
  const save = by === 'the keys' ? saveKey : () => submit('channel-name')
  const untickedAgain = async (breaks: boolean) => {
    withThree({ roles: ['red', 'blue'] })
    await openOne()
    slow = /^PUT /
    await press('channel-role-red')
    await save()
    await elsewhere({ roles: [], hidden: true })
    await press('channel-role-red')
    await save()
    if (breaks) {
      breaksOnce()
      for (const { go } of waits.splice(0)) go()
      await pass(300)
      assert.equal(waits.length, 1)
    }
    await press('channel-role-red')
    if (breaks) lost = [/^PUT /, noLink]
    await answerAll()
    lost = null
  }

  for (const [then, meanwhile] of [
    ['', []],
    [' and is opened and hidden again by them', [false, true]]
  ] as const)
    test(`a role she never touched goes dark with a channel another owner hid when the other one is unticked while the repeat is out and that repeat gets no answer, and her save asks: the channel stays hidden${then}, saved by ${by}`, async () => {
      await untickedAgain(true)
      const shown = () => has('channel-name') && lit('seers-everyone', 'role-red', 'role-blue')
      const lostLine = 'channel visibility not saved: could not reach the server'
      assert.deepEqual([shown(), inWindow()], [[false, false, false], lostLine])
      for (const hidden of meanwhile) await elsewhere({ roles: [], hidden })
      assert.deepEqual([shown(), inWindow(), keys.save!.dirty], [[false, false, false], lostLine, true])
      parts.length = 0
      puts.length = 0
      await save()
      await pass(1000)
      assert.deepEqual([puts, parts, shown(), inWindow()], [[], [], [false, false, false], 'channel visibility not saved: pick everyone or a role'])
    })

  test(`a role left lit is not given a channel another owner hid when the other one is unticked while its save waits and the connection holds, saved by ${by}`, async () => {
    await untickedAgain(false)
    assert.deepEqual([parts, inWindow()], [[{ add: [], remove: ['red'] }, { add: ['red'], remove: [] }], ''])
  })

  const savesOnce = async (shown: boolean[], sent: { add: string[]; remove: string[] } | null) => {
    assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue', 'role-green'), shown)
    assert.equal(inWindow(), 'channel visibility not saved: could not reach the server')
    parts.length = 0
    puts.length = 0
    await save()
    await pass(1000)
    const part = parts.at(-1)
    assert.deepEqual([puts.length, part ? { add: [...part.add].sort(), remove: part.remove } : null], [sent ? 1 : 0, sent])
    assert.deepEqual([by === 'the keys' ? keys.save!.dirty : has('channel-name'), inWindow()], [false, ''])
  }

  for (const [what, pressed, shown, sent] of [
    ['and nothing is sent', ['blue'], [true, false, false, false], null],
    ['and a role ticked beside it is sent', ['blue', 'green'], [false, false, false, true], { add: ['green'], remove: ['blue'] }]
  ] as const)
    test(`a role she never touched is not put on the everyone another owner picked while the repeat was out, ${what}, saved by ${by}`, async () => {
      await waitsAfterRepeat({ roles: ['blue', 'red'] }, 2, save, async () => {
        await elsewhere({ roles: [] })
        for (const id of pressed) await press(`channel-role-${id}`)
      })
      await savesOnce([...shown], sent && { add: [...sent.add], remove: [...sent.remove] })
    })

  test(`a role she never touched goes dark with a channel another owner hid, and the role ticked again and the one ticked beside it are sent, saved by ${by}`, async () => {
    withThree({ roles: ['red', 'blue'] })
    await openOne()
    slow = /^PUT /
    await press('channel-role-red')
    await save()
    await elsewhere({ roles: [], hidden: true })
    await press('channel-role-red')
    await save()
    breaksOnce()
    for (const { go } of waits.splice(0)) go()
    await pass(300)
    assert.equal(waits.length, 1)
    await press('channel-role-green')
    lost = [/^PUT /, noLink]
    await answerAll()
    lost = null
    await savesOnce([false, true, false, true], { add: ['green', 'red'], remove: [] })
  })

  const rolesKept = () => room.roles.filter((one) => (one.channels as string[]).includes('one')).map((one) => one.id).sort()
  const openedBefore = async (meanwhile?: ByOther, heardFirst = false) => {
    withThree({ roles: ['red', 'blue'] })
    await openOne()
    slow = /^PUT /
    await press('channel-role-red')
    if (heardFirst) await elsewhere({ roles: [] })
    await save()
    if (!heardFirst) await elsewhere({ roles: [] })
    await press('channel-role-red')
    await save()
    breaksOnce()
    for (const { go } of waits.splice(0)) go()
    await pass(300)
    assert.equal(waits.length, 1)
    if (meanwhile) await elsewhere(meanwhile)
    await press('channel-role-red')
    lost = [/^PUT /, noLink]
    await answerAll()
    lost = null
  }
  const lostBefore = 'channel visibility not saved: could not reach the server'
  const allLit = () => has('channel-name') && lit('seers-everyone', 'role-red', 'role-blue', 'role-green')
  const savesNothing = async () => {
    parts.length = 0
    puts.length = 0
    await save()
    await pass(1000)
    assert.deepEqual([puts, parts], [[], []])
  }

  for (const [what, after, shown, told] of [
    ['everyone is lit as on the page', undefined, [true, false, false, false], lostBefore],
    ['the role another owner picked since is lit alone', { roles: ['green'] }, [false, false, false, true], lostBefore],
    ['the line goes when that repeat arrives after all', { roles: ['blue'] }, [false, false, true, false], '']
  ] as [string, ByOther | undefined, boolean[], string][])
    test(`a role she never touched goes dark when another owner opened the channel before the break, and her save sends nothing: ${what}, saved by ${by}`, async () => {
      await openedBefore(undefined, !told)
      if (after) await elsewhere(after)
      assert.deepEqual([allLit(), inWindow()], [shown, lostBefore])
      await savesNothing()
      assert.deepEqual([allLit(), inWindow(), keys.save!.dirty], [by === 'the keys' ? shown : false, here(told), false])
    })

  for (const [when, meanwhile, after] of [
    ['while the repeat was out', { roles: [], hidden: true }, undefined],
    ['after it was lost', undefined, { roles: [], hidden: true }]
  ] as [string, ByOther | undefined, ByOther | undefined][])
    test(`a role she never touched goes dark when another owner opened the channel before the break and hid it ${when}, and her save asks, saved by ${by}`, async () => {
      await openedBefore(meanwhile)
      if (after) await elsewhere(after)
      const none = [false, false, false, false]
      assert.deepEqual([allLit(), inWindow(), keys.save!.dirty], [none, lostBefore, true])
      for (let n = 0; n < 2; n += 1) {
        await savesNothing()
        assert.deepEqual([allLit(), inWindow(), keys.save!.dirty], [none, 'channel visibility not saved: pick everyone or a role', true])
      }
      await press('channel-role-green')
      await save()
      await pass(1000)
      assert.deepEqual([puts.length, parts[0]?.add], [1, ['green']])
    })

  test(`everyone is lit and nothing is sent when another owner opens the channel again that was hidden while the repeat was out, saved by ${by}`, async () => {
    await openedBefore({ roles: [], hidden: true })
    await elsewhere({ roles: [], hidden: false })
    assert.deepEqual([allLit(), inWindow()], [[true, false, false, false], lostBefore])
    await savesNothing()
    assert.deepEqual([allLit(), inWindow()], [by === 'the keys' ? [true, false, false, false] : false, here(lostBefore)])
  })

  const leftDark = async (by: 'her' | 'the page') => {
    const starts = by === 'her' ? ['blue', 'red'] : ['blue']
    withThree({ roles: starts })
    await openOne()
    await press('channel-role-blue')
    if (by === 'her') await elsewhere({ roles: ['blue'] })
    slow = /^PUT /
    await save()
    if (by === 'the page') await elsewhere({ roles: ['blue', 'green'] })
    await press('channel-role-blue')
    await save()
    if (by === 'her') {
      breaksOnce()
      for (const { go } of waits.splice(0)) go()
      await pass(300)
      await press('channel-role-blue')
    }
    lost = [/^PUT /, noLink]
    await answerAll()
    lost = null
    slow = null
    if (by === 'the page') {
      await press('channel-role-blue')
      await elsewhere({ roles: ['blue'] })
    }
  }
  const darkForm = () => [has('channel-name') && lit('seers-everyone', 'role-red', 'role-blue', 'role-green'), keys.save!.dirty]
  const DARK = [[false, false, false, false], true]
  const savesDark = async () => {
    parts.length = 0
    puts.length = 0
    await save()
    await pass(1000)
    assert.deepEqual(darkForm(), DARK)
  }

  for (const role of ['green', 'blue'])
    for (const left of ['her', 'the page'] as const)
      test(`${role} ticked and unticked in a form left dark by ${left} after a lost repeat lights no everyone, and her save does not open the channel, saved by ${by}`, async () => {
        await leftDark(left)
        assert.deepEqual(darkForm(), DARK)
        await press(`channel-role-${role}`)
        await press(`channel-role-${role}`)
        assert.deepEqual([darkForm(), inWindow()], [DARK, 'channel visibility not saved: could not reach the server'])
        await savesDark()
        if (left === 'her') {
          assert.deepEqual([puts, parts[0]?.add, [...parts[0]!.remove].sort()], [['one/roles ["blue"]'], [], role === 'green' ? ['blue', 'green'] : ['blue']])
          await savesDark()
        }
        assert.deepEqual([puts, parts, inWindow()], [[], [], 'channel visibility not saved: pick everyone or a role'])
      })

  for (const left of ['her', 'the page'] as const)
    test(`a role another owner gave, unticked with the one she ticked in a form left dark by ${left} after a lost repeat, lights no everyone and is taken off alone, saved by ${by}`, async () => {
      await leftDark(left)
      await press('channel-role-green')
      await elsewhere({ roles: ['blue', 'red'] })
      await press('channel-role-green')
      await press('channel-role-red')
      assert.deepEqual(darkForm(), DARK)
      await savesDark()
      assert.deepEqual([puts.length, puts[0]?.includes('[]'), parts[0]?.add, [...parts[0]!.remove].sort()], [1, false, [], ['blue', 'green', 'red']])
    })

  test(`her save asks who sees the channel and sends no role when the page shows it hidden and still lists a role, in a form left dark after a lost repeat, saved by ${by}`, async () => {
    await leftDark('her')
    await elsewhere({ roles: ['blue'], hidden: true })
    assert.deepEqual([rolesKept(), room.channels.find((one) => one.name === 'one')!.hidden], [['blue'], true])
    parts.length = 0
    puts.length = 0
    await save()
    await pass(1000)
    assert.deepEqual([puts, parts, allLit(), inWindow()], [[], [], [false, false, false, false], 'channel visibility not saved: pick everyone or a role'])
  })

  test(`everyone she presses after a role ticked and unticked in a form left dark after a lost repeat opens the channel, saved by ${by}`, async () => {
    await leftDark('her')
    await press('channel-role-green')
    await press('channel-role-green')
    await press('channel-seers-everyone')
    parts.length = 0
    puts.length = 0
    await save()
    await pass(1000)
    assert.deepEqual([puts, inWindow()], [['one/roles []'], ''])
  })
  const lostOnce = async (role: string, ...then: string[]) => {
    withThree({ roles: ['red', 'blue'] })
    await openOne()
    await press(`channel-role-${role}`)
    lost = [/^PUT /, noLink]
    await save()
    await pass(1000)
    lost = null
    for (const id of then) await press(`channel-role-${id}`)
  }
  const bare = [false, false, false, false]
  const asksTwice = async () => {
    for (let n = 0; n < 2; n += 1) {
      await savesNothing()
      assert.deepEqual([allLit(), inWindow(), keys.save!.dirty], [bare, 'channel visibility not saved: pick everyone or a role', true])
    }
  }

  for (const [what, pressed, gives] of [
    ['a role ticked and unticked', ['green', 'green'], true],
    ['a role taken off', ['red'], false]
  ] as const) {
    test(`roles she never touched go dark with a channel another owner hid after the save of ${what} was lost, and her save asks, saved by ${by}`, async () => {
      await lostOnce(...(pressed as unknown as [string, ...string[]]))
      await elsewhere({ roles: [], hidden: true })
      assert.deepEqual([allLit(), inWindow(), keys.save!.dirty], [bare, lostBefore, true])
      await asksTwice()
    })

    test(`everyone is lit and nothing is sent when another owner opens the channel after the save of ${what} was lost, and ${gives ? 'the line stays while the role can still arrive' : 'the line goes as that save can change nothing'}, saved by ${by}`, async () => {
      await lostOnce(...(pressed as unknown as [string, ...string[]]))
      await elsewhere({ roles: [] })
      assert.deepEqual([allLit(), inWindow()], [[true, false, false, false], lostBefore])
      await savesNothing()
      assert.deepEqual([allLit(), inWindow(), keys.save!.dirty], [by === 'the keys' ? [true, false, false, false] : false, gives ? here(lostBefore) : '', false])
      await shut()
      await pass(1000)
      assert.deepEqual(stage.shown, gives ? [NOTED] : [])
    })
  }

  for (const [why, answer] of NO_ANSWER) {
    const told = why === 'a 503' ? 'database error' : 'could not reach the server'
    const takenOff = async (...news: ByOther[]) => {
      withThree({ roles: ['red', 'blue'] })
      await openOne()
      await press('channel-role-red')
      lost = [/^PUT /, answer]
      await save()
      await pass(1000)
      lost = null
      assert.equal(inWindow(), `channel visibility not saved: ${told}`)
      for (const one of news) await elsewhere(one)
      puts.length = 0
    }
    const isOver = async () => {
      assert.deepEqual([rolePuts(), inWindow()], [[], ''])
      await shut()
      await pass(1000)
      assert.deepEqual(stage.shown, [])
    }

    for (const how of ['alone', 'in turn', 'at once'])
      for (const [what, news] of [
        ['opens the channel', [{ roles: [] }]],
        ['hides the channel and then gives it to a role she did not touch', [{ roles: [], hidden: true }, { roles: ['green'], hidden: false }]]
      ] as [string, ByOther[]][])
        test(`the line of a role taken off that ended with ${why} goes when another owner ${what}, after a save ${how === 'alone' ? 'of nothing' : `of a name sent ${how}`}, and nothing is told when settings are closed, saved by ${by}`, async () => {
          await takenOff(...news)
          await savesBeside(how)
          await isOver()
        })
  }

  const bothTakenBack = async () => {
    withThree({ roles: ['red', 'blue'] })
    await openOne()
    slow = /^PUT /
    await press('channel-role-red')
    await press('channel-role-green')
    await save()
    await press('channel-role-red')
    await save()
    breaksOnce()
    for (const { go } of waits.splice(0)) go()
    await pass(300)
    assert.equal(waits.length, 1)
    await elsewhere({ roles: [] })
    await press('channel-role-red')
    await press('channel-role-green')
  }
  const losesBoth = async () => {
    lost = [/^PUT /, noLink]
    await answerAll()
    lost = null
    await pass(1000)
  }

  test(`a role taken off and one ticked in one save, both taken back while the repeat is out, leave everyone lit in a channel another owner opened, and the lost one is told while it can still arrive, saved by ${by}`, async () => {
    await bothTakenBack()
    await losesBoth()
    assert.deepEqual([allLit(), inWindow()], [[true, false, false, false], lostBefore])
    await savesNothing()
    assert.deepEqual([allLit(), inWindow()], [by === 'the keys' ? [true, false, false, false] : false, here(lostBefore)])
  })

  test(`a role taken off and one ticked in one save, both taken back while the repeat is out, are told in a notice when settings close before that repeat is lost, and nothing else is sent, saved by ${by}`, async () => {
    await bothTakenBack()
    await save()
    await shut()
    puts.length = 0
    await losesBoth()
    assert.deepEqual([stage.shown, puts.filter((one) => one === 'one/roles ["blue"]')], [['group-action-error: not saved: could not reach the server'], []])
  })

  for (const [where, after, shown] of [
    ['hides the channel', { roles: [], hidden: true }, [false, true, false, false]],
    ['opens the channel', { roles: [] }, [false, true, false, false]],
    ['keeps the channel to another role', { roles: ['green'] }, [false, true, false, true]]
  ] as [string, ByOther, boolean[]][])
    test(`a role ticked again after its save was lost is sent and the one she never touched goes dark when another owner ${where}, saved by ${by}`, async () => {
      await lostOnce('red', 'red')
      await elsewhere(after)
      await savesOnce(shown, { add: ['red'], remove: [] })
    })

  for (const role of ['green', 'red'])
    test(`roles she never touched go dark when another owner hides the channel after ${role} was pressed and put back, saved by ${by}`, async () => {
      withThree({ roles: ['red', 'blue'] })
      await openOne()
      await press(`channel-role-${role}`)
      await press(`channel-role-${role}`)
      await elsewhere({ roles: [], hidden: true })
      assert.deepEqual([allLit(), inWindow(), keys.save!.dirty], [bare, '', false])
      await savesNothing()
      assert.deepEqual([allLit(), inWindow()], [by === 'the keys' ? bare : false, ''])
    })

  type Mark = { props?: { roles?: { id: string }[]; hidden?: boolean } }
  const headSays = () => {
    const [head] = propsAt('channel-form').children as { props: { children: Mark[] } }[]
    const { roles, hidden } = head!.props.children.find((one) => one?.props?.roles)!.props!
    return roles!.map((one) => one.id).join(' ') || (hidden ? 'hidden' : 'everyone')
  }

  for (const left of ['her', 'the page'] as const)
    test(`the head of a form left dark by ${left} names the role the channel is kept to, and hidden only once it is, saved by ${by}`, async () => {
      await leftDark(left)
      assert.deepEqual([darkForm()[0], headSays()], [DARK[0], 'blue'])
      await elsewhere({ roles: [], hidden: true })
      assert.deepEqual([darkForm()[0], headSays()], [DARK[0], 'hidden'])
      await press('channel-role-green')
      assert.equal(headSays(), 'green')
    })

  test(`the head of a hidden channel says hidden while nothing is lit after a role was ticked and unticked, saved by ${by}`, async () => {
    withThree({ roles: [], hidden: true })
    await openOne()
    await press('channel-role-red')
    assert.equal(headSays(), 'red')
    await press('channel-role-red')
    assert.deepEqual([allLit(), headSays()], [[false, false, false, false], 'hidden'])
  })

  for (const left of ['her', 'the page'] as const) {
    test(`everyone pressed in a form left dark by ${left} while a name is saved stays lit, and the form stays open, saved by ${by}`, async () => {
      await leftDark(left)
      type('channel-name', 'news')
      slow = /^PUT /
      puts.length = 0
      await submit('channel-name')
      await press('channel-seers-everyone')
      await answerAll()
      assert.deepEqual([allLit(), keys.save!.dirty, puts.some((one) => one.endsWith('/roles []'))], [[true, false, false, false], true, false])
      puts.length = 0
      await save()
      await pass(1000)
      assert.deepEqual([rolePuts().map((one) => one.split(' ')[1]), inWindow(), has('channel-name')], [['[]'], '', by === 'the keys'])
    })
  }

  for (const when of ['before', 'after'])
    test(`everyone pressed while the last role is taken off is not put out when that is stored, and is saved ${when} it is stored without a question, saved by ${by}`, async () => {
      await leftDark('her')
      storing = true
      slow = /^PUT /
      puts.length = 0
      await save()
      await press('channel-seers-everyone')
      if (when === 'before') await saveKey()
      await answerAll()
      assert.deepEqual([allLit(), inWindow()], [[true, false, false, false], ''])
      if (when === 'after') await save()
      await pass(1000)
      assert.deepEqual([rolePuts().map((one) => one.split(' ')[1]), inWindow()], [['["blue"]', '[]'], ''])
      assert.deepEqual([rolesKept(), room.channels.find((one) => one.name === 'one')!.hidden ?? false], [[], false])
    })

  for (const when of ['before the break', 'while the repeat is out'])
    test(`the last role taken off that the page shows as hidden ${when} is asked about when it gets no answer, and is not sent again, saved by ${by}`, async () => {
      await leftDark('her')
      slow = /^PUT /
      await save()
      const seen = () => elsewhere({ roles: [], hidden: true })
      if (when === 'before the break') await seen()
      breaksOnce()
      for (const { go } of waits.splice(0)) go()
      await pass(300)
      if (when !== 'before the break') await seen()
      lost = [/^PUT /, noLink]
      await answerAll()
      lost = null
      const PICKS = 'channel visibility not saved: pick everyone or a role'
      assert.deepEqual([darkForm(), inWindow()], [DARK, PICKS])
      await savesNothing()
      assert.deepEqual([darkForm(), inWindow()], [DARK, PICKS])
    })

  const numbered = (save_seq: number) => {
    room = { ...room, channels: room.channels.map((one) => ({ ...one, save_seq })) } as never
  }
  const addStillOut = async (hidden = true, save_seq?: number, isGivenUp = false, adds = ['green']) => {
    withThree({ roles: ['red', 'blue'] })
    if (adds.includes('yellow')) room = { ...room, roles: [...room.roles, role('yellow')] }
    if (save_seq !== undefined) numbered(save_seq)
    await openOne()
    await press('channel-role-red')
    for (const id of adds) await press(`channel-role-${id}`)
    await elsewhere({ roles: [], hidden })
    slow = /^PUT /
    await save()
    await press('channel-role-red')
    for (const id of adds) await press(`channel-role-${id}`)
    await save()
    if (isGivenUp) globalThis.dispatchEvent(new Event('pagehide'))
    else {
      breaksOnce()
      for (const { go } of waits.splice(0)) go()
    }
    await pass(300)
    assert.equal(waits.length, isGivenUp ? 2 : 1)
    await press('channel-role-red')
    lost = [/^PUT /, noLink]
    await answerAll()
    lost = null
    slow = null
    assert.deepEqual([allLit(), inWindow(), keys.save!.dirty], [[!hidden, false, false, false], lostBefore, hidden])
  }
  const PICK_ONE = 'channel visibility not saved: pick everyone or a role'

  for (const [when, lands, shown, sent, kept] of [
    ['landed and the page has not heard of it', () => byOther({ roles: ['green'] }), [false, false, true, false], { add: ['blue'], remove: ['green'] }, ['blue']],
    ['did not land', () => undefined, [false, false, true, false], { add: ['blue'], remove: ['green'] }, ['blue']],
    ['landed and the page has heard of it', () => elsewhere({ roles: ['green'] }), [false, false, true, true], { add: ['blue'], remove: [] }, ['blue', 'green']]
  ] as [string, () => unknown, boolean[], { add: string[]; remove: string[] }, string[]][])
    test(`a role ticked after a lost repeat that gave another one is saved with what she sees when that repeat ${when}, saved by ${by}`, async () => {
      await addStillOut(false)
      storing = true
      await lands()
      await press('channel-role-blue')
      assert.deepEqual(allLit(), shown)
      await savesOnce(shown, sent)
      assert.deepEqual([rolesKept(), inWindow()], [kept, ''])
    })

  test(`everyone pressed while a lost repeat can still give a role is sent once, saved by ${by}`, async () => {
    await addStillOut(false)
    storing = true
    await press('channel-seers-everyone')
    puts.length = 0
    await save()
    await pass(1000)
    assert.deepEqual([puts, rolesKept(), inWindow()], [['one/roles []'], [], ''])
    if (by === 'the button') return
    puts.length = 0
    await save()
    await pass(1000)
    assert.deepEqual(puts, [])
  })

  test(`everyone that is lit after a lost repeat and was not pressed is not sent while that repeat can still give a role, saved by ${by}`, async () => {
    await addStillOut(false)
    await press('channel-role-blue')
    await press('channel-role-blue')
    puts.length = 0
    await save()
    await pass(1000)
    assert.deepEqual(puts, [])
  })

  for (const how of ['alone', 'in turn', 'at once'])
    for (const ends of ['can still give a role', 'then lands', 'is then left by the api but the first request can still arrive'])
      test(`a role ticked and unticked after a lost repeat sends nothing, and the line stays after a save ${how === 'alone' ? 'of nothing' : `of a name sent ${how}`} while that repeat ${ends}, saved by ${by}`, async () => {
        await addStillOut(false, 7)
        await press('channel-role-blue')
        await press('channel-role-blue')
        puts.length = 0
        await savesBeside(how)
        assert.deepEqual([rolePuts(), inWindow()], [[], here(lostBefore)])
        if (by === 'the keys') assert.deepEqual([allLit(), keys.save!.dirty], [only('everyone'), false])
        if (ends !== 'can still give a role') {
          numbered(8)
          await elsewhere({ roles: [ends === 'then lands' ? 'green' : 'red'] })
          if (by === 'the keys' && how !== 'in turn') assert.deepEqual(allLit(), only(ends === 'then lands' ? 'green' : 'red'))
        }
        await shut()
        await pass(1000)
        assert.deepEqual([rolePuts(), stage.shown], [[], ends === 'then lands' ? [] : [NOTED]])
      })

  test(`a role she took back that a lost repeat still gives to a hidden channel is lit and asked about at her save, saved by ${by}`, async () => {
    await addStillOut()
    await elsewhere({ roles: ['green'], hidden: false })
    assert.deepEqual([allLit(), inWindow(), keys.save!.dirty], [[false, false, false, false], lostBefore, true])
    await savesNothing()
    assert.deepEqual([allLit(), inWindow()], [[false, false, false, true], PICK_ONE])
  })

  test(`a role she took back that a lost repeat gives to a hidden channel after her save asked is asked about again and lit, saved by ${by}`, async () => {
    await addStillOut()
    await savesNothing()
    assert.deepEqual([allLit(), inWindow()], [[false, false, false, false], PICK_ONE])
    await elsewhere({ roles: ['green'], hidden: false })
    assert.deepEqual([has('channel-name'), keys.save!.dirty], [true, true])
    await savesNothing()
    assert.deepEqual([allLit(), inWindow()], [[false, false, false, true], PICK_ONE])
  })
  const NOTED = 'group-action-error: not saved: could not reach the server'
  const savesBeside = async (how: string) => {
    if (how === 'alone') return savesNothing()
    slow = /^PUT /
    type('channel-name', 'news')
    await save()
    if (how === 'at once') {
      await press('channel-cooldown-15')
      await save()
      await heldTwice(async () => {})
    }
    await answerAll()
  }

  for (const how of ['alone', 'in turn', 'at once'])
    for (const after of [undefined, { roles: ['green'] }] as (ByOther | undefined)[]) {
      const where = after ? 'kept to another role since' : 'opened before the break'
      test(`the line of a lost repeat stays after a save ${how === 'alone' ? 'of nothing' : `of a name sent ${how}`} in a channel ${where}, saved by ${by}`, async () => {
        await openedBefore()
        if (after) await elsewhere(after)
        await savesBeside(how)
        assert.equal(inWindow(), here(lostBefore))
      })

      test(`a lost repeat that can still arrive is told in a notice when settings are closed after a save ${how === 'alone' ? 'of nothing' : `of a name sent ${how}`} in a channel ${where}, saved by ${by}`, async () => {
        await openedBefore()
        if (after) await elsewhere(after)
        await savesBeside(how)
        assert.deepEqual(stage.shown, [])
        await shut()
        await pass(1000)
        assert.deepEqual(stage.shown, [NOTED])
      })
    }

  for (const when of ['before', 'after'])
    test(`a lost repeat that can still arrive is told under its own channel when a rename is answered ${when} another channel is opened and refused, saved by ${by}`, async () => {
      await openedBefore()
      slow = /^PUT /
      type('channel-name', 'news')
      await save()
      if (when === 'before') await answerAll()
      if (find('channel-cancel')) await press('channel-cancel')
      await press('channel-open-two')
      slow = /^PUT /
      await press('channel-cooldown-15')
      await submit('channel-name')
      await answersFor('/two/', [/two/, () => says(403, { error: 'not allowed' })])
      await press('channel-cancel')
      if (when === 'after') await answerAll()
      const [theirs, lostTry] = ['#two cooldown not saved: not allowed', '#news visibility not saved: could not reach the server']
      assert.deepEqual(inWindow().split('; ').sort(), [lostTry, theirs].sort())
      await shut()
      await pass(1000)
      assert.deepEqual([stage.shown, whats.at(-1)], [[NOTED], '#news visibility'])
    })

  for (const read of ['in the line', 'in a notice'])
    test(`the words of a lost repeat read ${read} do not come back in the notice of another channel refused after its form closed, saved by ${by}`, async () => {
      await openedBefore(undefined, true)
      scrolled = read === 'in a notice'
      await savesNothing()
      notice.close?.()
      await settle()
      if (find('channel-cancel')) await press('channel-cancel')
      await press('channel-open-two')
      slow = /^PUT /
      await press('channel-cooldown-15')
      await submit('channel-name')
      await press('channel-cancel')
      scrolled = true
      await answersFor('/two/', [/two/, () => says(403, { error: 'not allowed' })])
      assert.deepEqual([stage.shown, whats.at(-1)], [['group-manage-notice: not saved: not allowed'], '#two cooldown'])
      assert.equal(inWindow(), '#one visibility not saved: could not reach the server; #two cooldown not saved: not allowed')
    })

  test(`a lost repeat kept over a save of another channel takes the new name of its channel in the line and when settings close, saved by ${by}`, async () => {
    await openedBefore(undefined, true)
    await savesNothing()
    if (find('channel-cancel')) await press('channel-cancel')
    await press('channel-open-two')
    slow = /^PUT /
    await press('channel-cooldown-15')
    await submit('channel-name')
    await answerAll()
    await renamedTo('theirs')
    assert.equal(inWindow(), '#theirs visibility not saved: could not reach the server')
    await shut()
    await pass(1000)
    assert.deepEqual([stage.shown, whats.at(-1)], [[NOTED], '#theirs visibility'])
  })

  for (const end of ['stored', 'refused'])
    test(`the words of a lost repeat kept over a save of another channel leave the line when it arrives, the other save ${end}, saved by ${by}`, async () => {
      await openedBefore(undefined, true)
      await savesNothing()
      if (find('channel-cancel')) await press('channel-cancel')
      await press('channel-open-two')
      slow = /^PUT /
      await press('channel-cooldown-15')
      await submit('channel-name')
      assert.equal(inWindow(), '#one visibility not saved: could not reach the server')
      await elsewhere({ roles: ['blue'] })
      assert.equal(inWindow(), '')
      if (end === 'refused') await answersFor('/two/', [/two/, () => says(403, { error: 'not allowed' })])
      else await answerAll()
      assert.equal(inWindow(), end === 'refused' ? 'channel cooldown not saved: not allowed' : '')
      await shut()
      await pass(1000)
      assert.deepEqual(stage.shown, [])
    })

  for (const [what, reason] of [['cooldown', 'not allowed'], ['name', 'name taken']] as const)
    test(`a refused ${what} beside a lost repeat stays in the line alone when that repeat arrives after a save of another channel, saved by ${by}`, async () => {
      await openedBefore(undefined, true)
      if (what === 'cooldown') await press('channel-cooldown-15')
      else type('channel-name', 'news')
      lost = [/^PUT /, () => says(what === 'name' ? 409 : 403, { error: reason })]
      await save()
      await pass(300)
      lost = null
      if (find('channel-cancel')) await press('channel-cancel')
      await press('channel-open-two')
      await press('channel-cooldown-15')
      await submit('channel-name')
      await pass(300)
      assert.equal(inWindow(), `#one visibility and ${what} not saved: could not reach the server, ${reason}`)
      await elsewhere({ roles: ['blue'] })
      assert.equal(inWindow(), `#one ${what} not saved: ${reason}`)
      await shut()
      await pass(1000)
      assert.deepEqual(stage.shown, [])
    })

  for (const how of ['alone', 'at once'])
    test(`a lost repeat that arrived after a save ${how === 'alone' ? 'of nothing' : 'of a name sent at once'} is not told when settings are closed, saved by ${by}`, async () => {
      await openedBefore(undefined, true)
      await savesBeside(how)
      await elsewhere({ roles: ['blue'] })
      await shut()
      await pass(1000)
      assert.deepEqual(stage.shown, [])
    })

  const gone = async (id: string) => {
    room = { ...room, roles: room.roles.filter((one) => one.id !== id) }
    heard({ what: 'unrole', id, channels_changed: true })
    await pass(300)
  }
  const landedBesideGreen = async () => {
    byOther({ roles: ['blue'] })
    await elsewhere({ roles: ['blue', 'green'] })
  }
  const LINE_GOES: [string, () => Promise<void>, () => Promise<void>][] = [
    ['landed beside a role another owner added', () => openedBefore(undefined, true), landedBesideGreen],
    ['would keep the channel to a role that was deleted', () => openedBefore(undefined, true), () => gone('blue')],
    ['would give a role that was deleted', () => addStillOut(false), () => gone('green')]
  ]
  for (const how of ['in turn', 'at once'])
    for (const [what, presses, refuses, reason] of [
      ['name', () => type('channel-name', 'news'), [/^PUT .*\/channels\/[\w-]+$/, () => says(409, { error: 'name taken' })], 'name taken'],
      ['cooldown', () => press('channel-cooldown-15'), [/\/cooldown$/, () => says(403, { error: 'not allowed' })], 'not allowed']
    ] as [string, () => unknown, [RegExp, () => Response], string][])
      test(`a ${what} refused ${how} is told beside the lost repeat that can still arrive, each with its own reason, saved by ${by}`, async () => {
        await openedBefore(undefined, true)
        slow = /^PUT /
        await presses()
        await save()
        if (how === 'at once') {
          await (what === 'name' ? press('channel-cooldown-15') : type('channel-name', 'news'))
          await save()
          await heldTwice(async () => {})
        }
        lost = refuses
        await answerAll()
        lost = null
        assert.equal(inWindow(), `channel visibility and ${what} not saved: could not reach the server, ${reason}`)
        assert.deepEqual(allLit(), [true, false, false, false])
        puts.length = 0
        await save()
        await pass(1000)
        assert.deepEqual([rolePuts(), puts.length], [[], 1])
      })

  const hiddenAfterLost = async (adds: boolean) => {
    const pressed = adds ? ['red', 'green'] : ['red']
    withThree({ roles: ['red', 'blue'] })
    await openOne()
    for (const id of pressed) await press(`channel-role-${id}`)
    await elsewhere({ roles: [], hidden: true })
    slow = /^PUT /
    await save()
    for (const id of pressed) await press(`channel-role-${id}`)
    await save()
    breaksOnce()
    for (const { go } of waits.splice(0)) go()
    await pass(300)
    await press('channel-role-red')
    lost = [/^PUT /, noLink]
    await answerAll()
    lost = null
    slow = null
    assert.deepEqual([allLit(), inWindow()], [[false, false, false, false], lostBefore])
  }
  const only = (...ids: string[]) => ['everyone', 'red', 'blue', 'green'].map((id) => ids.includes(id))

  for (const [what, adds, gives] of [
    ['a lost repeat that took a role off', false, 'green'],
    ['a lost repeat that still gives another role', true, 'blue']
  ] as const) {
    test(`a role another owner gives a hidden channel after ${what} is lit at once and her save sends nothing, saved by ${by}`, async () => {
      await hiddenAfterLost(adds)
      await elsewhere({ roles: [gives], hidden: false })
      assert.deepEqual([allLit(), inWindow(), keys.save!.dirty], [only(gives), lostBefore, false])
      await savesNothing()
      assert.deepEqual([allLit(), inWindow()], [by === 'the keys' ? only(gives) : false, adds ? here(lostBefore) : ''])
      if (!adds) return
      await elsewhere({ roles: [gives, 'green'] })
      await shut()
      await pass(1000)
      assert.deepEqual(stage.shown, [])
    })

    for (const when of ['before', 'after'])
      test(`red ticked ${when} another owner gives a hidden channel a role after ${what} is lit beside that role, and both are kept, saved by ${by}`, async () => {
        await hiddenAfterLost(adds)
        if (when === 'before') await press('channel-role-red')
        await elsewhere({ roles: [gives], hidden: false })
        if (when === 'after') await press('channel-role-red')
        assert.deepEqual(allLit(), only('red', gives))
        storing = true
        parts.length = 0
        await save()
        await pass(1000)
        assert.deepEqual([parts.map((part) => part?.add), rolesKept(), inWindow()], [[['red']], ['red', gives].sort(), ''])
      })
  }

  for (const how of ['alone', 'in turn', 'at once'])
    test(`everyone is lit when another owner opens a hidden channel that a lost repeat can still keep to a role, and the line stays after a save ${how === 'alone' ? 'of nothing' : `of a name sent ${how}`}, saved by ${by}`, async () => {
      await addStillOut()
      await elsewhere({ roles: [], hidden: false })
      assert.deepEqual([allLit(), inWindow(), keys.save!.dirty], [only('everyone'), lostBefore, false])
      puts.length = 0
      await savesBeside(how)
      assert.deepEqual([rolePuts(), inWindow()], [[], here(lostBefore)])
      if (by === 'the keys') assert.deepEqual(allLit(), only('everyone'))
      await shut()
      await pass(1000)
      assert.deepEqual(stage.shown, [NOTED])
    })

  for (const back of ['news', 'one'])
    for (const how of ['in turn', 'at once'])
      test(`the line of a lost repeat stays when the name ${back === 'news' ? 'that is still being saved' : 'from before'} is typed back and saved ${how}, saved by ${by}`, async () => {
        await openedBefore(undefined, true)
        puts.length = 0
        slow = /^PUT /
        for (const name of back === 'news' ? ['news', 'more', 'news'] : ['news', 'one']) {
          type('channel-name', name)
          await save()
        }
        if (how === 'at once') await heldTwice(async () => {})
        await answerAll()
        assert.deepEqual([rolePuts(), inWindow()], [[], here(lostBefore)])
        await shut()
        await pass(1000)
        assert.deepEqual(stage.shown, [NOTED])
      })

  for (const how of ['alone', 'in turn', 'at once'])
    for (const adds of [false, true])
      test(`a repeat answered with changed somewhere else ${adds ? 'that would give a role ' : ''}is told so, and the line goes after a save ${how === 'alone' ? 'of nothing' : `of a name sent ${how}`}, saved by ${by}`, async () => {
        withThree({ roles: ['red', 'blue'] })
        await openOne()
        const pressed = adds ? ['red', 'green'] : ['red']
        for (const id of pressed) await press(`channel-role-${id}`)
        slow = /^PUT /
        await save()
        await elsewhere({ roles: [] })
        for (const id of pressed) await press(`channel-role-${id}`)
        await save()
        breaksOnce()
        for (const { go } of waits.splice(0)) go()
        await pass(300)
        await press('channel-role-red')
        lost = [/^PUT /, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
        await answerAll()
        lost = null
        assert.deepEqual([allLit(), inWindow()], [only('everyone'), 'channel visibility not saved: changed somewhere else'])
        puts.length = 0
        await savesBeside(how)
        assert.deepEqual([rolePuts(), inWindow()], [[], ''])
        if (by === 'the keys') assert.deepEqual(allLit(), only('everyone'))
        await shut()
        await pass(1000)
        assert.deepEqual(stage.shown, [])
      })

  for (const how of ['alone', 'in turn', 'at once']) {
    const saved = how === 'alone' ? 'of nothing' : `of a name sent ${how}`
    for (const [what, start, ends] of LINE_GOES)
      for (const when of ['before', 'after'])
        test(`the line of a lost repeat that ${what} ${when} a save ${saved} goes, and nothing is told when settings are closed, saved by ${by}`, async () => {
          await start()
          if (when === 'before') await ends()
          puts.length = 0
          await savesBeside(how)
          if (when === 'after') await ends()
          assert.deepEqual([rolePuts(), when === 'before' ? inWindow() : ''], [[], ''])
          await shut()
          await pass(1000)
          assert.deepEqual(stage.shown, [])
        })

    test(`the line of a lost repeat stays when a role it does not give was deleted before a save ${saved}, saved by ${by}`, async () => {
      await openedBefore(undefined, true)
      await gone('red')
      puts.length = 0
      await savesBeside(how)
      assert.deepEqual([rolePuts(), inWindow()], [[], here(lostBefore)])
    })

    test(`a role she took back that a lost repeat can still give to a channel another owner opened is told until it arrives, after a save ${saved}, saved by ${by}`, async () => {
      await addStillOut(false)
      puts.length = 0
      await savesBeside(how)
      assert.deepEqual([rolePuts(), inWindow()], [[], here(lostBefore)])
      if (by === 'the keys') assert.deepEqual(allLit(), [true, false, false, false])
      await shut()
      await pass(1000)
      assert.deepEqual(stage.shown, [NOTED])
    })

    test(`a role she took back that a lost repeat gave to a channel another owner opened is lit and no longer told after a save ${saved}, saved by ${by}`, async () => {
      await addStillOut(false)
      await elsewhere({ roles: ['green'] })
      assert.deepEqual(allLit(), [false, false, false, true])
      puts.length = 0
      await savesBeside(how)
      assert.deepEqual([rolePuts(), inWindow()], [[], ''])
      await shut()
      await pass(1000)
      assert.deepEqual(stage.shown, [])
    })
  }

  test(`a role she took back that a lost repeat can still give to a channel another owner opened is told again by every save of the open form, saved by ${by}`, async () => {
    await addStillOut(false)
    for (const name of ['', 'news', '']) {
      if (name && has('channel-name')) type('channel-name', name)
      puts.length = 0
      if (has('channel-name')) await save()
      await pass(1000)
      assert.deepEqual([rolePuts(), inWindow()], [[], here(lostBefore)])
    }
  })

  for (const how of ['alone', 'in turn', 'at once']) {
    const saved = how === 'alone' ? 'of nothing' : `of a name sent ${how}`
    for (const [what, change] of [
      ['keeps the opened channel to one role and it gave the other', { roles: ['red'] }],
      ['hides the opened channel', { roles: [], hidden: true }]
    ] as [string, ByOther][])
      test(`the line of a lost repeat stays when another owner ${what} while the first request can still arrive because its connection broke, after a save ${saved}, and is told when settings are closed, saved by ${by}`, async () => {
        await addStillOut(false, 7)
        numbered(8)
        await elsewhere(change)
        puts.length = 0
        await savesBeside(how)
        assert.deepEqual([rolePuts(), inWindow()], [[], here(lostBefore)])
        await shut()
        await pass(1000)
        assert.deepEqual(stage.shown, [NOTED])
      })

    test(`the line of a lost repeat stays when another owner changed only the cooldown, after a save ${saved}, and is told when settings are closed, saved by ${by}`, async () => {
      await addStillOut(false, 7)
      numbered(8)
      await elsewhere({ cooldown: 60 })
      puts.length = 0
      await savesBeside(how)
      assert.deepEqual([rolePuts(), inWindow()], [[], here(lostBefore)])
      await shut()
      await pass(1000)
      assert.deepEqual(stage.shown, [NOTED])
    })
  }

  for (const [what, change] of [
    ['keeps the opened channel to one role', { roles: ['red'] }],
    ['hides the opened channel', { roles: [], hidden: true }]
  ] as [string, ByOther][])
    for (const how of ['alone', 'in turn', 'at once'])
      test(`the line of a lost repeat stays when another owner ${what} while the first request can still arrive because she left the page before its answer and came back, after a save ${how === 'alone' ? 'of nothing' : `of a name sent ${how}`}, and is told when settings are closed, saved by ${by}`, async () => {
        await addStillOut(false, 7, true)
        numbered(8)
        await elsewhere(change)
        puts.length = 0
        await savesBeside(how)
        assert.deepEqual([rolePuts(), inWindow()], [[], here(lostBefore)])
        await shut()
        await pass(1000)
        assert.deepEqual(stage.shown, [NOTED])
      })

  test(`the line of a lost repeat stays when another owner makes a role with the channel, saved by ${by}`, async () => {
    await addStillOut(false, 7)
    numbered(8)
    room = { ...room, roles: [...room.roles, { ...room.roles.find((one) => one.id === 'red')!, id: 'keepers', name: 'keepers', channels: ['one'] }] as never }
    heard({ what: 'seers' })
    await pass(300)
    puts.length = 0
    await save()
    await pass(1000)
    assert.deepEqual([rolePuts(), inWindow()], [[], here(lostBefore)])
  })

  test(`the line of a lost repeat stays when another owner keeps the channel to a role and opens it again, while the first request can still arrive because its connection broke, saved by ${by}`, async () => {
    await addStillOut(false, 7)
    numbered(8)
    await elsewhere({ roles: ['red'] })
    await savesNothing()
    numbered(9)
    await elsewhere({ roles: [] })
    await shut()
    await pass(1000)
    assert.deepEqual(stage.shown, [NOTED])
  })

  test(`the line of a lost save goes when another owner changes who sees the channel and every request of hers carried its number, saved by ${by}`, async () => {
    withThree({ roles: ['red', 'blue'] })
    numbered(7)
    await openOne()
    slow = /^PUT /
    await press('channel-cooldown-15')
    await saveKey()
    await press('channel-role-green')
    await saveKey()
    turns.length = 0
    waits.splice(0, 1)[0]!.go()
    await pass(300)
    assert.deepEqual(rolePuts(), [])
    lost = [/^PUT /, noLink]
    await answerAll()
    lost = null
    assert.deepEqual([(turns as { seen?: number }[]).map(({ seen }) => seen).slice(-2), inWindow()], [[7, 7], lostBefore])
    await press('channel-role-green')
    numbered(8)
    await elsewhere({ roles: [] })
    puts.length = 0
    await savesBeside('alone')
    assert.deepEqual([rolePuts(), inWindow()], [[], ''])
    await shut()
    await pass(1000)
    assert.deepEqual(stage.shown, [])
  })

  const allCarried = async () => {
    withThree({ roles: ['red', 'blue'] })
    numbered(7)
    await openOne()
    slow = /^PUT /
    await press('channel-cooldown-15')
    await saveKey()
    await press('channel-role-red')
    await press('channel-role-green')
    await elsewhere({ roles: [] })
    await saveKey()
    turns.length = 0
    waits.splice(0, 1)[0]!.go()
    await pass(300)
    await press('channel-role-red')
    await press('channel-role-green')
    await saveKey()
    breaksOnce()
    for (const { go } of waits.splice(0)) go()
    await pass(300)
    await press('channel-role-red')
    lost = [/^PUT /, noLink]
    await answerAll()
    lost = null
    slow = null
    assert.deepEqual([(turns as { seen?: number }[]).map(({ seen }) => seen), allLit(), inWindow()], [[undefined, 7, 7], [true, false, false, false], lostBefore])
  }
  const makesRole = (channels: string[]) => {
    room = { ...room, roles: [...room.roles, { ...room.roles.find((one) => one.id === 'red')!, id: 'late', name: 'late', channels }] } as never
  }

  for (const [what, moss, ends] of [
    ['and changes it back, both heard', async () => {
      numbered(8)
      await elsewhere({ roles: ['red'] })
      numbered(9)
      await elsewhere({ roles: [] })
    }, true],
    ['by keeping it to a role made after her press', async () => {
      makesRole([])
      await elsewhere({})
      numbered(8)
      await elsewhere({ roles: ['late'] })
    }, true],
    ['only by making a role with the channel in it, and changes the cooldown', async () => {
      makesRole(['one'])
      numbered(8)
      await elsewhere({ cooldown: 60 })
    }, false]
  ] as [string, () => Promise<void>, boolean][])
    for (const how of ['alone', 'in turn'])
      test(`the line of a lost save ${ends ? 'goes' : 'stays'} when every request of hers carried its number and another owner changes who sees the channel ${what}, after a save ${how === 'alone' ? 'of nothing' : 'of a name'}, saved by ${by}`, async () => {
        await allCarried()
        await moss()
        puts.length = 0
        await savesBeside(how)
        assert.deepEqual([rolePuts(), inWindow()], [[], ends ? '' : here(lostBefore)])
        await shut()
        await pass(1000)
        assert.deepEqual(stage.shown, ends ? [] : [NOTED])
      })

  for (const [carried, starts] of [
    ['the first request carried no number', () => addStillOut(false, 7)],
    ['every request of hers carried its number', allCarried]
  ] as [string, () => Promise<void>][])
    for (const before of [true, false])
      test(`a role another owner gives after a lost save of it is his, and her next save of another role leaves it on${before ? ', also when he kept the channel to a third role before' : ''}, when ${carried}, saved by ${by}`, async () => {
        await starts()
        storing = true
        if (before) {
          numbered(8)
          await elsewhere({ roles: ['red'] })
        }
        await press('channel-role-blue')
        numbered(9)
        await elsewhere({ roles: before ? ['red', 'green'] : ['green'] })
        parts.length = 0
        puts.length = 0
        await save()
        await pass(1000)
        assert.deepEqual([rolePuts().length, parts, rolesKept()], [1, [{ add: ['blue'], remove: [] }], before ? ['blue', 'green', 'red'] : ['blue', 'green']])
        if (by === 'the keys') assert.deepEqual(allLit(), [false, before, true, true])
        assert.equal(inWindow(), '')
        await shut()
        await pass(1000)
        assert.deepEqual(stage.shown, [])
      })

  const GREEN = [false, false, false, true]
  const BOTH = [false, false, true, true]
  for (const [then, first, next, shown, part, kept] of [
    ['and her save adds her own role alone', ['role-blue'], [], BOTH, { add: ['blue'], remove: [] }, ['blue', 'green']],
    ['and her save takes it off once she unticks it', ['role-blue'], ['role-green'], [false, false, true, false], { add: ['blue'], remove: ['green'] }, ['blue']],
    ['and everyone she presses after it opens the channel', ['role-blue'], ['seers-everyone'], [true, false, false, false], null, []],
    ['also when everyone was lit because she took the last role off', ['role-red'], [], GREEN, { add: [], remove: ['red'] }, ['green']]
  ] as [string, string[], string[], boolean[], { add: string[]; remove: string[] } | null, string[]][])
    for (const starts of [() => addStillOut(false, 7), allCarried])
      test(`a role a lost save of hers may still add lights as soon as her page hears it on the channel, before her save, ${then}, when ${starts === allCarried ? 'every request of hers carried its number' : 'the first request carried no number'}, saved by ${by}`, async () => {
        await starts()
        storing = true
        const isRedOff = first.includes('role-red')
        if (isRedOff) {
          numbered(8)
          await elsewhere({ roles: ['red'] })
        }
        for (const id of first) await press(`channel-${id}`)
        numbered(9)
        await elsewhere({ roles: isRedOff ? ['red', 'green'] : ['green'] })
        assert.deepEqual(allLit(), isRedOff ? GREEN : BOTH)
        for (const id of next) await press(`channel-${id}`)
        assert.deepEqual(allLit(), shown)
        parts.length = 0
        puts.length = 0
        await save()
        await pass(1000)
        assert.deepEqual([rolePuts().length, parts.filter(Boolean), rolesKept(), inWindow()], [1, part ? [part] : [], kept, ''])
        if (by === 'the keys') assert.deepEqual(allLit(), shown)
      })

  for (const starts of [() => addStillOut(false, 7), allCarried])
    test(`a role a lost save of hers may still add stays dark beside the role she picked after everyone, and her save takes it off, when ${starts === allCarried ? 'every request of hers carried its number' : 'the first request carried no number'}, saved by ${by}`, async () => {
      await starts()
      storing = true
      await press('channel-seers-everyone')
      await press('channel-role-blue')
      numbered(9)
      await elsewhere({ roles: ['green'] })
      assert.deepEqual(allLit(), [false, false, true, false])
      parts.length = 0
      puts.length = 0
      await save()
      await pass(1000)
      assert.deepEqual([rolePuts().length, parts, rolesKept(), inWindow()], [1, [{ add: ['blue'], remove: ['green'] }], ['blue'], ''])
      if (by === 'the keys') assert.deepEqual(allLit(), [false, false, true, false])
    })

  for (const how of ['alone', 'in turn', 'at once'])
    for (const starts of [() => addStillOut(false, 7), allCarried])
      test(`the line of a lost save ${starts === allCarried ? 'goes' : 'stays'} when the role it may still add was heard on the channel and is taken off again, ${starts === allCarried ? 'when every request of hers carried its number' : 'and is told when settings are closed'}, after a save ${how === 'alone' ? 'of nothing' : `of a name sent ${how}`}, saved by ${by}`, async () => {
        await starts()
        numbered(8)
        await elsewhere({ roles: ['green'] })
        numbered(9)
        await elsewhere({ roles: [] })
        puts.length = 0
        await savesBeside(how)
        const stays = starts !== allCarried
        assert.deepEqual([rolePuts(), inWindow()], [[], stays ? here(lostBefore) : ''])
        if (stays && by === 'the keys') {
          await savesBeside('alone')
          assert.equal(inWindow(), here(lostBefore))
        }
        whats.length = 0
        await shut()
        await pass(1000)
        assert.deepEqual([stage.shown, whats], stays ? [[NOTED], [how === 'alone' ? '#one visibility' : '#news visibility']] : [[], []])
      })

  test(`a role a lost save of hers may still add does not light over the everyone she pressed, saved by ${by}`, async () => {
    await addStillOut(false, 7)
    storing = true
    await press('channel-seers-everyone')
    numbered(8)
    await elsewhere({ roles: ['green'] })
    assert.deepEqual(allLit(), [true, false, false, false])
    await save()
    await pass(1000)
    assert.deepEqual([rolesKept(), inWindow()], [[], ''])
  })

  for (const ticksFirst of [false, true])
    test(`a role a lost save of hers had added beside a role that is deleted since does not light over the everyone she pressed${ticksFirst ? ' after another role' : ''}, saved by ${by}`, async () => {
      await addStillOut(false, 7, false, ['green', 'yellow'])
      room = { ...room, roles: room.roles.filter((one) => one.id !== 'yellow') }
      await elsewhere({ roles: [] })
      assert.deepEqual(allLit(), only('everyone'))
      if (ticksFirst) await press('channel-role-blue')
      await press('channel-seers-everyone')
      numbered(8)
      await elsewhere({ roles: ['green'] })
      assert.deepEqual([allLit(), inWindow()], [only('everyone'), here(lostBefore)])
      storing = true
      puts.length = 0
      await save()
      await pass(1000)
      assert.deepEqual([rolePuts(), rolesKept(), allLit(), inWindow()], [['one/roles []'], [], by === 'the keys' && only('everyone'), ''])
    })

  for (const [why, answer] of NO_ANSWER)
    test(`the line of a role ticked in a save that ended with ${why}, and unticked, stays when another owner opens the channel, and is told when settings are closed, saved by ${by}`, async () => {
      const told = `not saved: ${why === 'a 503' ? 'database error' : 'could not reach the server'}`
      withThree({ roles: ['red', 'blue'] })
      numbered(7)
      await openOne()
      await press('channel-role-green')
      lost = [/^PUT /, answer]
      await save()
      await pass(1000)
      lost = null
      await press('channel-role-green')
      numbered(8)
      await elsewhere({ roles: [] })
      puts.length = 0
      await savesBeside('alone')
      await shut()
      await pass(1000)
      assert.deepEqual(stage.shown, [`group-action-error: ${told}`])
    })

  for (const ends of ['stored', 'answered with changed somewhere else, as another owner kept the channel to theirs meanwhile'])
    test(`a lost save is told no more once a later list of the same form, that waited behind a cooldown, is ${ends}, saved by ${by}`, async () => {
      await addStillOut(false, 7)
      slow = /^PUT /
      await press('channel-cooldown-15')
      await saveKey()
      await press('channel-role-blue')
      await saveKey()
      turns.length = 0
      waits.splice(0, 1)[0]!.go()
      await pass(300)
      if (ends === 'stored') storing = true
      else {
        byOther({ roles: ['green'] })
        lost = [/^PUT /, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
      }
      slow = null
      await answerAll()
      lost = null
      assert.equal((turns as { seen?: number }[]).at(-1)?.seen, 7)
      numbered(9)
      heard({ what: 'seers' })
      await pass(300)
      assert.deepEqual([rolesKept(), allLit()], ends === 'stored' ? [['blue'], only('blue')] : [['green'], only('green')])
      puts.length = 0
      await savesBeside('alone')
      assert.deepEqual([rolePuts(), inWindow()], [[], ''])
      await shut()
      await pass(1000)
      assert.deepEqual(stage.shown, [])
    })

  const LEFT = 'answered with changed somewhere else after it waited behind a cooldown while another owner kept the channel to theirs'
  const KEPT = 'stored after it waited behind a cooldown while another owner kept the channel to theirs'
  for (const [save_seq, endings] of [[undefined, ['stored', KEPT]], [7, ['stored', LEFT]]] as [number | undefined, string[]][])
    for (const ends of endings)
      test(`the line of a lost repeat goes, and is not told when settings are closed, once a list she saves after opening the channel again is ${ends}${save_seq ? '' : ', without a number'}, saved by ${by}`, async () => {
        await addStillOut(false, save_seq)
        await savesNothing()
        if (has('channel-name')) await press('channel-cancel')
        await press('channel-open-one')
        if (ends === 'stored') {
          await press('channel-role-blue')
          await save()
        } else {
          slow = /^PUT /
          await press('channel-cooldown-15')
          await saveKey()
          await press('channel-role-blue')
          await saveKey()
          turns.length = 0
          waits.splice(0, 1)[0]!.go()
          await pass(300)
          byOther({ roles: ['green'] })
          if (ends === LEFT) lost = [/^PUT /, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
          else storing = true
          slow = null
          await answerAll()
          assert.equal((turns as { seen?: number }[]).at(-1)?.seen, save_seq)
          if (save_seq) numbered(9)
          heard({ what: 'seers' })
          await pass(300)
          assert.deepEqual([rolesKept(), allLit()], ends === LEFT ? [['green'], only('green')] : [['blue', 'green'], [false, false, true, true]])
        }
        await pass(1000)
        lost = null
        if (!has('channel-name')) await press('channel-open-one')
        await savesNothing()
        assert.equal(inWindow(), '')
        await shut()
        await pass(1000)
        assert.deepEqual(stage.shown, [])
      })

  const pickedAfterEveryone = async (save_seq?: number) => {
    withThree({ roles: ['red'] })
    if (save_seq) numbered(save_seq)
    await openOne()
    slow = /^PUT /
    await press('channel-seers-everyone')
    await save()
    await press('channel-role-blue')
    await save()
    globalThis.dispatchEvent(new Event('pagehide'))
    await pass(300)
    assert.equal(waits.length, 2)
    parts.length = 0
    lost = [/^PUT /, noLink]
    await answerAll()
    lost = null
    slow = null
    await pass(1000)
    assert.deepEqual([rolePuts().at(-1), parts, inWindow()], ['one/roles ["blue"]', [], lostBefore])
    if (!has('channel-name')) await press('channel-open-one')
    await press('channel-role-blue')
  }

  const wholeListLost = async () => {
    withThree({ roles: ['red', 'green'] })
    numbered(7)
    await openOne()
    slow = /^PUT /
    await press('channel-seers-everyone')
    await save()
    if (!has('channel-name')) await press('channel-open-one')
    await press('channel-role-blue')
    await save()
    globalThis.dispatchEvent(new Event('pagehide'))
    await pass(300)
    lost = [/^PUT /, noLink]
    await answerAll()
    lost = null
    slow = null
    await pass(1000)
    assert.deepEqual([rolePuts().at(-1), inWindow()], ['one/roles ["blue"]', lostBefore])
    if (!has('channel-name')) await press('channel-open-one')
  }
  const redDeleted = async () => {
    room = { ...room, roles: room.roles.filter((one) => one.id !== 'red') }
    numbered(8)
    await elsewhere({ roles: ['green'] })
  }
  const closesTold = async () => {
    whats.length = 0
    await shut()
    await pass(1000)
    return [stage.shown, whats]
  }

  for (const ends of ['is told when settings are closed', 'is not told once that list arrived'])
    test(`the line of a lost list of roles picked after everyone stays over a save of nothing in the form opened again after cancel, and ${ends}, saved by ${by}`, async () => {
      await wholeListLost()
      await press('channel-cancel')
      await press('channel-open-one')
      await redDeleted()
      assert.deepEqual([lit('seers-everyone', 'role-blue', 'role-green'), inWindow()], [[false, false, true], lostBefore])
      await savesNothing()
      assert.equal(inWindow(), here(lostBefore))
      const arrives = ends.startsWith('is not')
      if (arrives) {
        numbered(9)
        await elsewhere({ roles: ['blue'] })
      }
      assert.deepEqual(await closesTold(), arrives ? [[], []] : [[NOTED], ['#one visibility']])
    })

  for (const ends of ['is told when settings are closed without a save', 'is not told when that list arrived before settings are closed'])
    test(`a lost list of roles picked after everyone and taken back ${ends}, saved by ${by}`, async () => {
      await wholeListLost()
      await press('channel-role-blue')
      await redDeleted()
      assert.deepEqual([lit('seers-everyone', 'role-blue', 'role-green'), inWindow()], [[true, false, false], lostBefore])
      const arrives = ends.startsWith('is not')
      if (arrives) {
        numbered(9)
        await elsewhere({ roles: ['blue'] })
      }
      assert.deepEqual(await closesTold(), arrives ? [[], []] : [[NOTED], ['#one visibility']])
    })

  for (const how of ['alone', 'in turn', 'at once'])
    test(`the line of a lost list of roles picked after everyone stays in a channel open to everyone, after a save ${how === 'alone' ? 'of nothing' : `of a name sent ${how}`}, and is told when settings are closed, saved by ${by}`, async () => {
      await pickedAfterEveryone()
      await elsewhere({ roles: [] })
      assert.deepEqual(allLit(), [true, false, false, false])
      puts.length = 0
      await savesBeside(how)
      assert.deepEqual([rolePuts(), inWindow()], [[], here(lostBefore)])
      await shut()
      await pass(1000)
      assert.deepEqual(stage.shown, [NOTED])
    })

  test(`the line of a lost list of roles picked after everyone goes once a role of it is deleted, saved by ${by}`, async () => {
    await pickedAfterEveryone()
    room = { ...room, roles: room.roles.filter((role) => role.id !== 'blue') }
    await elsewhere({ roles: [] })
    await savesNothing()
    assert.equal(inWindow(), '')
    await shut()
    await pass(1000)
    assert.deepEqual(stage.shown, [])
  })

  test(`a lost list of roles picked after everyone is told no more once another owner deleted the role the channel was kept to and opened it, heard in one read, saved by ${by}`, async () => {
    await pickedAfterEveryone(7)
    room = { ...room, roles: room.roles.filter((role) => role.id !== 'red') }
    numbered(8)
    await elsewhere({ roles: [], hidden: false })
    puts.length = 0
    await savesBeside('alone')
    assert.deepEqual([rolePuts(), inWindow()], [[], ''])
    await shut()
    await pass(1000)
    assert.deepEqual(stage.shown, [])
  })

  for (const how of ['alone', 'in turn', 'at once'])
    for (const isHers of [true, false])
      test(`the line of a lost list of roles picked after everyone ${isHers ? 'stays when the channel is read open at a higher number, which her own everyone without an answer can have done' : 'goes when another owner keeps the channel to another role first and opens it then'}, after a save ${how === 'alone' ? 'of nothing' : `of a name sent ${how}`}, saved by ${by}`, async () => {
        await pickedAfterEveryone(7)
        if (!isHers) {
          numbered(8)
          await elsewhere({ roles: ['green'] })
        }
        numbered(9)
        await elsewhere({ roles: [] })
        puts.length = 0
        await savesBeside(how)
        assert.deepEqual([rolePuts(), inWindow()], [[], isHers ? here(lostBefore) : ''])
        whats.length = 0
        await shut()
        await pass(1000)
        assert.deepEqual([stage.shown, whats], isHers ? [[NOTED], [how === 'alone' ? '#one visibility' : '#news visibility']] : [[], []])
      })

  test(`everyone is sent again over a lost list of roles picked after it while the channel is kept to a role, saved by ${by}`, async () => {
    await pickedAfterEveryone()
    await elsewhere({ roles: ['blue'] })
    puts.length = 0
    await save()
    await pass(1000)
    assert.deepEqual([rolePuts(), inWindow()], [['one/roles []'], ''])
    await shut()
    await pass(1000)
    assert.deepEqual(stage.shown, [])
  })

  test(`a role lost in a save stays lit and is sent again when another owner changes who sees the channel, saved by ${by}`, async () => {
    withThree({ roles: ['red', 'blue'] })
    numbered(7)
    await openOne()
    await press('channel-role-green')
    lost = [/^PUT /, noLink]
    await save()
    await pass(1000)
    lost = null
    numbered(8)
    await elsewhere({ roles: ['red'] })
    assert.deepEqual([lit('role-green'), inWindow()], [[true], lostBefore])
    parts.length = 0
    await save()
    await pass(1000)
    assert.deepEqual([parts[0]?.add, inWindow()], [['green'], ''])
  })

  for (const how of ['alone', 'in turn', 'at once'])
    test(`everyone pressed while a repeat is out that is answered with changed somewhere else is told so, and a save ${how === 'alone' ? 'of nothing' : `of a name sent ${how}`} does not say it could not reach the server, saved by ${by}`, async () => {
      withThree({ roles: ['red', 'blue'] })
      await openOne()
      for (const id of ['red', 'green']) await press(`channel-role-${id}`)
      slow = /^PUT /
      await save()
      for (const id of ['red', 'green']) await press(`channel-role-${id}`)
      await save()
      breaksOnce()
      for (const { go } of waits.splice(0)) go()
      await pass(300)
      await elsewhere({ roles: [] })
      await press('channel-seers-everyone')
      lost = [/^PUT /, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
      await answerAll()
      lost = null
      assert.deepEqual([allLit(), inWindow()], [only('everyone'), 'channel visibility not saved: changed somewhere else'])
      await savesBeside(how)
      assert.equal(inWindow(), '')
      await shut()
      await pass(1000)
      assert.deepEqual(stage.shown, [])
    })

  for (const beside of [false, true])
    test(`everyone does not light by itself when the waiting role is unticked after the repeat was lost and another owner takes the last other one off, and her save asks${beside ? ' and stores the name beside it' : ''}, saved by ${by}`, async () => {
      const shown = () => has('channel-name') && lit('seers-everyone', 'role-red', 'role-green')
      withThree({ roles: ['red'] })
      await openOne()
      slow = /^PUT /
      await press('channel-role-red')
      await save()
      await elsewhere({ roles: ['red', 'green'] })
      await press('channel-role-red')
      await save()
      lost = [/^PUT /, noLink]
      await answerAll()
      lost = null
      assert.deepEqual(shown(), [false, true, true])
      await press('channel-role-red')
      await elsewhere({ roles: ['red'] })
      assert.deepEqual([shown(), inWindow(), keys.save!.dirty], [[false, false, false], 'channel visibility not saved: could not reach the server', true])
      parts.length = 0
      puts.length = 0
      if (beside) type('channel-name', 'news')
      await save()
      await pass(1000)
      assert.deepEqual([puts, parts, shown(), inWindow()], [beside ? ['one "news"'] : [], [], [false, false, false], 'channel visibility not saved: pick everyone or a role'])
      await save()
      await pass(1000)
      assert.deepEqual([parts, shown(), inWindow()], [[], [false, false, false], 'channel visibility not saved: pick everyone or a role'])
      puts.length = 0
      await press('channel-role-green')
      await save()
      await pass(1000)
      assert.deepEqual([puts.length, parts], [1, [{ add: ['green'], remove: ['red'] }]])
    })

  test(`a role ticked in a channel another owner hid is added alone when the repeat gets no answer, saved by ${by}`, async () => {
    withThree({ roles: ['red', 'blue'] })
    await openOne()
    slow = /^PUT /
    await press('channel-role-red')
    await save()
    await elsewhere({ roles: [], hidden: true })
    await press('channel-role-red')
    await save()
    breaksOnce()
    for (const { go } of waits.splice(0)) go()
    await pass(300)
    await press('channel-role-red')
    await press('channel-role-green')
    lost = [/^PUT /, noLink]
    await answerAll()
    lost = null
    assert.deepEqual(lit('role-red', 'role-blue', 'role-green'), [false, false, true])
    parts.length = 0
    await save()
    await pass(1000)
    assert.deepEqual(parts.at(-1)?.add, ['green'])
  })
}

for (const by of ['the keys', 'the button'])
  for (const lostAgain of [false, true])
    test(`the last role of a channel, unticked while the repeat is out after another owner took the other one off, is taken off alone when that repeat gets no answer, and the next save asks${lostAgain ? ', also when its own save was lost first' : ''}, saved by ${by}`, async () => {
      const save = by === 'the keys' ? saveKey : () => submit('channel-name')
      const shown = () => lit('seers-everyone', 'role-red', 'role-blue')
      withThree({ roles: ['blue', 'red'] })
      await openOne()
      await press('channel-role-blue')
      await elsewhere({ roles: ['blue'] })
      slow = /^PUT /
      await save()
      await press('channel-role-blue')
      await save()
      breaksOnce()
      for (const { go } of waits.splice(0)) go()
      await pass(300)
      assert.equal(waits.length, 1)
      await press('channel-role-blue')
      const loses = async () => {
        lost = [/^PUT /, noLink]
        await answerAll()
        lost = null
        assert.match(inWindow(), /could not reach the server$/)
        assert.deepEqual([shown(), keys.save!.dirty], [[false, false, false], true])
      }
      await loses()
      if (lostAgain) {
        slow = /^PUT /
        puts.length = 0
        await save()
        await loses()
        assert.deepEqual(puts, ['one/roles ["blue"]', 'one/roles ["blue"]'])
      }
      slow = /^PUT /
      parts.length = 0
      puts.length = 0
      await save()
      await answerAll()
      assert.deepEqual([puts, parts, inWindow()], [['one/roles ["blue"]'], [{ add: [], remove: ['blue'] }], ''])
      byOther({ roles: [], hidden: true })
      assert.deepEqual(has('channel-name') && shown(), [false, false, false])
      parts.length = 0
      await nameAndSave('second')
      await pass(500)
      assert.match(inWindow(), /pick everyone or a role$/)
      assert.deepEqual(parts, [])
    })

for (const by of ['the keys', 'the button'])
  for (const arrived of [false, true])
    test(`a role taken off a hidden channel beside another owner's and ticked again leaves that owner's alone when the repeat gets no answer${arrived ? ' and had arrived' : ''}, saved by ${by}`, async () => {
      withThree({ hidden: true })
      await openOne()
      await LEFT_TO_THEM[3]![2](by === 'the keys' ? saveKey : () => submit('channel-name'))
      lost = [/^PUT /, noLink]
      await answerAll()
      lost = null
      await elsewhere({ roles: arrived ? ['blue'] : ['red', 'blue'] })
      assert.deepEqual(lit('role-red', 'role-blue', 'role-green'), [true, true, false])
      puts.length = 0
      parts.length = 0
      await nameAndSave('news')
      await pass(1000)
      assert.deepEqual([puts, has('channel-name')], [['one "news"'], true])
      await saveKey()
      await pass(1000)
      assert.deepEqual(parts, [{ add: ['red'], remove: [] }])
    })

test('a name saved after two roles taken back while the connection broke does not open the channel another owner kept to one of them', async () => {
  await openOne()
  slow = /^PUT /
  await press('channel-role-red')
  await press('channel-role-blue')
  await elsewhere({ roles: ['red'] })
  await saveKey()
  await press('channel-role-red')
  await press('channel-role-blue')
  await saveKey()
  breaksOnce()
  await answerAll()
  slow = null
  puts.length = 0
  await nameAndSave('news')
  await pass(1000)
  assert.deepEqual(puts, ['one "news"'])
})

test('a role another owner took off while an everyone from before cancel was on its way does not come back with a name', async () => {
  room = { ...room, roles: [...room.roles, role('green')] }
  byOther({ roles: ['red', 'green'] })
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-seers-everyone')
  await press('channel-cancel')
  await press('channel-open-one')
  await press('channel-role-red')
  await press('channel-role-blue')
  await elsewhere({ roles: ['red'] })
  await saveKey()
  breaksOnce()
  await answerAll()
  slow = null
  await elsewhere({ roles: ['blue'] })
  puts.length = 0
  await nameAndSave('news')
  await pass(1000)
  assert.deepEqual(puts, ['one "news"'])
})

test('a role another owner took off is not given back with the role an older save took away', async () => {
  room = { ...room, roles: [...room.roles, role('green')] }
  byOther({ roles: ['blue', 'red', 'green'] })
  await openOne()
  slow = /^PUT /
  await press('channel-role-blue')
  await elsewhere({ roles: ['blue', 'red'] })
  await saveKey()
  await press('channel-role-blue')
  await saveKey()
  breaksOnce()
  await answerAll()
  slow = null
  parts.length = 0
  await nameAndSave('news')
  await pass(1000)
  assert.deepEqual(parts.map((part) => part?.add), [['blue']])
})

test('a role another owner took off after two saves got no answer does not come back with the next save', async () => {
  room = { ...room, roles: [...room.roles, role('green')] }
  byOther({ roles: ['red', 'green'] })
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-seers-everyone')
  await press('channel-cancel')
  await press('channel-open-one')
  await press('channel-role-red')
  await press('channel-role-blue')
  await saveKey()
  lost = [/^PUT /, noLink]
  waits.splice(0, 1)[0]!.go()
  await pass(500)
  for (const { go } of waits.splice(0)) go()
  await pass(1000)
  lost = null
  slow = null
  await elsewhere({ roles: ['red'] })
  puts.length = 0
  parts.length = 0
  await saveKey()
  await pass(1000)
  assert.deepEqual([puts.length, parts[0]?.add?.includes('green')], [1, false])
})

test("another owner's only role is not taken away when it is one of two that were saved without an answer and taken back", async () => {
  await openOne()
  await press('channel-role-red')
  await press('channel-role-blue')
  await saveLost('roles', NO_ANSWER[0]![1])
  await press('channel-role-red')
  await press('channel-role-blue')
  await elsewhere({ roles: ['red'] })
  puts.length = 0
  await submit('channel-name')
  assert.deepEqual(puts, [])
})

test('a role taken back in a channel another owner opened meanwhile is asked about when both saves are sent at once', async () => {
  byOther({ hidden: true })
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-role-red')
  await elsewhere({ roles: [], hidden: false })
  await pickAndSave('channel-role-red')
  breaksOnce()
  await answerAll()
  assert.deepEqual([has('channel-name'), lit('seers-everyone', 'role-red')], [true, [true, false]])
  assert.match(inWindow(), /pick everyone or a role$/)
})

test('a role taken back after a save without an answer keeps what changed elsewhere', async () => {
  await openOne()
  await press('channel-role-red')
  await saveLost('roles', NO_ANSWER[0]![1])
  await press('channel-role-red')
  await elsewhere({ roles: [], hidden: true })
  puts.length = 0
  await submit('channel-name')
  assert.deepEqual(puts, [])
})

test('a role taken back after a save without an answer asks for a pick and shows the last sure save', async () => {
  byOther({ hidden: true })
  await openOne()
  await press('channel-seers-everyone')
  await saveKey()
  await press('channel-role-red')
  await saveLost('roles', NO_ANSWER[0]![1])
  await press('channel-role-red')
  puts.length = 0
  await submit('channel-name')
  assert.deepEqual([puts, has('channel-name'), lit('seers-everyone', 'role-red')], [[], true, [true, false]])
  assert.match(String(inManage()), /pick everyone or a role$/)
  await pass(500)
  await submit('channel-name')
  assert.deepEqual([puts, has('channel-name')], [['one/roles []'], false])
})

const askedOverEveryone = async (since = 500) => {
  byOther({ hidden: true })
  await openOne()
  await press('channel-seers-everyone')
  await saveKey()
  await press('channel-role-red')
  await saveLost('roles', NO_ANSWER[0]![1])
  await press('channel-role-red')
  await submit('channel-name')
  assert.deepEqual([has('channel-name'), lit('seers-everyone', 'role-red', 'role-blue')], [true, [true, false, false]])
  await pass(since)
  puts.length = 0
  parts.length = 0
}

for (const [role, shown] of [['red', [false, true, false]], ['blue', [false, false, true]]] as const)
  test(`after the question the form follows the page to ${role === 'red' ? 'the role in doubt' : "another owner's role"}, and a name saved alone sends only the name`, async () => {
    await askedOverEveryone()
    await elsewhere({ roles: [role], hidden: false })
    assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), shown)
    await nameAndSave('solo')
    assert.deepEqual([puts, has('channel-name')], [['one "solo"'], false])
  })

for (const how of ['in turn', 'at once'])
  for (const [what, saves, sent] of [
    ['name', () => nameAndSave('solo'), 'one "solo"'],
    ['cooldown', () => pickAndSave('channel-cooldown-15'), 'one/cooldown 15']
  ] as const)
    test(`a ${what} saved alone while the question is up, ${how}, sends only the ${what}`, async () => {
      await askedOverEveryone()
      const asked = inWindow()
      assert.match(asked, /pick everyone or a role$/)
      if (how === 'at once') {
        slow = /^PUT /
        await saves()
        breaksOnce()
        await answerAll()
      } else await saves()
      assert.deepEqual([[...new Set(puts)], has('channel-name'), inWindow()], [[sent], true, asked])
      assert.deepEqual([lit('seers-everyone', 'role-red'), propsAt('channel-name').value], [[true, false], what === 'name' ? 'solo' : 'one'])
    })

for (const how of ['in turn', 'at once'])
  for (const [what, saves, sent] of [
    ['name', () => nameAndSave('solo'), 'one "solo"'],
    ['cooldown', () => pickAndSave('channel-cooldown-15'), 'one/cooldown 15']
  ] as const)
    test(`the second click of a double click that saves a ${what} beside the question does not answer it, ${how}`, async () => {
      await askedOverEveryone()
      slow = /^PUT /
      await saves()
      await pass(100)
      if (how === 'at once') {
        breaksOnce()
        waits.splice(0, 1)[0]!.go()
        for (let i = 0; i < 20 && waits.length === 0; i += 1) await pass(50)
      }
      assert.equal(waits.length, 1)
      waits.splice(0, 1)[0]!.go()
      await settle()
      await settle()
      assert.equal(propsAt('channel-save').disabled, false)
      await submit('channel-name')
      await answerAll()
      assert.deepEqual([[...new Set(puts)], has('channel-name'), inWindow()], [[sent], true, 'channel visibility not saved: pick everyone or a role'])
      puts.length = 0
      await submit('channel-name')
      assert.deepEqual([rolePuts().length, puts.length, has('channel-name')], [1, 1, false])
    })

const endsJustNow = async (how: string) => {
  await pass(100)
  if (how === 'at once') {
    breaksOnce()
    waits.splice(0, 1)[0]!.go()
    for (let i = 0; i < 20 && waits.length === 0; i += 1) await pass(50)
  }
  assert.equal(waits.length, 1)
  slow = null
  waits.splice(0, 1)[0]!.go()
  await settle()
  await settle()
  await pass(100)
  puts.length = 0
}

for (const [over, starts] of [['a role in doubt', () => askedOverEveryone()], ['a hidden channel', () => askedAboutHidden()]] as const)
  for (const how of ['in turn', 'at once'])
    for (const [what, saves, then, changes, sent] of [
      ['name', () => nameAndSave('solo'), 'a cooldown picked', () => press('channel-cooldown-15'), 'solo/cooldown 15'],
      ['name', () => nameAndSave('solo'), 'another name typed', async () => type('channel-name', 'duo'), 'solo "duo"'],
      ['cooldown', () => pickAndSave('channel-cooldown-15'), 'a name typed', async () => type('channel-name', 'solo'), 'one "solo"'],
      ['cooldown', () => pickAndSave('channel-cooldown-15'), 'another cooldown picked', () => press('channel-cooldown-60'), 'one/cooldown 60']
    ] as const)
      test(`${then} while a ${what} saved beside the question about ${over} is out is saved by the first press right after it, ${how}`, async () => {
        await starts()
        slow = /^PUT /
        await saves()
        await changes()
        await endsJustNow(how)
        await submit('channel-name')
        assert.deepEqual([puts, has('channel-name')], [[sent], true])
        assert.match(inWindow(), /pick everyone or a role$/)
        puts.length = 0
        await submit('channel-name')
        assert.deepEqual([puts, has('channel-name')], [[], true])
      })

for (const how of ['in turn', 'at once'])
  for (const [what, saves, sent] of [
    ['name', () => nameAndSave('solo'), 'solo/roles []'],
    ['cooldown', () => pickAndSave('channel-cooldown-15'), 'one/roles []']
  ] as const)
    test(`everyone pressed and saved right after a ${what} saved beside the question ends is the answer, ${how}`, async () => {
      await askedOverEveryone()
      slow = /^PUT /
      await saves()
      await endsJustNow(how)
      await press('channel-seers-everyone')
      await submit('channel-name')
      assert.deepEqual([puts, has('channel-name'), inWindow()], [[sent], false, ''])
    })

for (const how of ['in turn', 'at once'])
  test(`the second click of a double click does not answer the question when an older save ends between the two, ${how}`, async () => {
    await askedOverEveryone()
    slow = /^PUT /
    await nameAndSave('solo')
    await pass(600)
    await pickAndSave('channel-cooldown-15')
    if (how === 'at once') breaksOnce()
    waits.splice(0, 1)[0]!.go()
    for (let i = 0; i < 20 && waits.length === 0; i += 1) await pass(10)
    await submit('channel-name')
    slow = null
    for (const { go } of waits.splice(0)) go()
    await settle()
    await settle()
    await pass(50)
    await submit('channel-name')
    await pass(50)
    assert.deepEqual([rolePuts(), has('channel-name')], [[], true])
    assert.match(inWindow(), /pick everyone or a role$/)
    await pass(600)
    await submit('channel-name')
    assert.deepEqual([rolePuts().length, has('channel-name')], [1, false])
  })

for (const how of ['in turn', 'at once'])
  for (const [ends, gives] of [
    ['refused', () => says(409, { error: 'name taken' })],
    ['not answered', noLink]
  ] as const)
    for (const [what, saves, back] of [
      ['name', () => nameAndSave('solo'), async () => type('channel-name', 'one')],
      ['cooldown', () => pickAndSave('channel-cooldown-15'), () => press('channel-cooldown-0')]
    ] as const)
      test(`the second click of a double click does not answer the question when another ${what} is ${ends} between the two, ${how}`, async () => {
        await askedOverEveryone(0)
        slow = /^PUT /
        await saves()
        await back()
        await pass(20)
        await submit('channel-name')
        assert.equal(waits.length, 1)
        if (how === 'at once') {
          breaksOnce()
          waits.splice(0, 1)[0]!.go()
          for (let i = 0; i < 20 && waits.length === 0; i += 1) await pass(10)
        }
        slow = null
        lost = [/^PUT /, gives]
        for (const { go } of waits.splice(0)) go()
        await settle()
        await settle()
        lost = null
        await pass(20)
        await submit('channel-name')
        await pass(20)
        assert.deepEqual([rolePuts(), has('channel-name')], [[], true])
        assert.match(inWindow(), /pick everyone or a role/)
        await pass(600)
        await press('channel-seers-everyone')
        await submit('channel-name')
        assert.deepEqual([rolePuts(), has('channel-name')], [['one/roles []'], false])
      })

const endsAtOnceOr = async (how: string) => {
  if (how === 'at once') {
    breaksOnce()
    waits.splice(0, 1)[0]!.go()
    for (let i = 0; i < 20 && waits.length === 0; i += 1) await pass(10)
  }
  slow = null
  for (const { go } of waits.splice(0)) go()
  await settle()
  await settle()
}
const holdsTheClick = async () => {
  puts.length = 0
  await submit('channel-name')
  await pass(20)
  assert.deepEqual([rolePuts(), has('channel-name')], [[], true])
  assert.match(inWindow(), /pick everyone or a role/)
  assert.deepEqual(puts, [])
  await pass(600)
  await press('channel-seers-everyone')
  await submit('channel-name')
  assert.equal(rolePuts().length, 1)
}
for (const how of ['in turn', 'at once'])
  for (const when of ['while her name is out', 'right after her name is stored'])
    test(`the second click of a double click does not answer the question when another owner's cooldown is heard ${when}, ${how}`, async () => {
      await askedOverEveryone()
      slow = /^PUT /
      await nameAndSave('solo')
      const news = async () => {
        byOther({ roles: [], hidden: false, cooldown: 15 })
        if (when !== 'while her name is out') room = { ...room, channels: room.channels.map((one) => (one.name === 'one' ? { ...one, name: 'solo' } : one)) }
        heard({ what: 'seers' })
        await pass(200)
      }
      if (when === 'while her name is out') await news()
      await endsAtOnceOr(how)
      if (when !== 'while her name is out') await news()
      await pass(50)
      await holdsTheClick()
    })

for (const how of ['in turn', 'at once'])
  for (const [what, saves] of [
    ['name', () => nameAndSave('solo')],
    ['cooldown', () => pickAndSave('channel-cooldown-15')]
  ] as const)
    test(`the second click of a double click does not answer the question when the api leaves her ${what} for another owner's, ${how}`, async () => {
      await askedOverEveryone()
      slow = /^PUT /
      await saves()
      byOther({ roles: [], hidden: false, ...(what === 'cooldown' && { cooldown: 60 }) })
      if (how === 'at once') {
        breaksOnce()
        waits.splice(0, 1)[0]!.go()
        for (let i = 0; i < 20 && waits.length === 0; i += 1) await pass(10)
      }
      lost = [/^PUT /, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
      slow = null
      for (const { go } of waits.splice(0)) go()
      await settle()
      await settle()
      lost = null
      await pass(50)
      await holdsTheClick()
    })

test('a name put back and saved right after the save that changed it ends is sent, also when it was saved just before', async () => {
  await askedOverEveryone()
  await nameAndSave('solo')
  await pass(50)
  slow = /^PUT /
  await nameAndSave('duo')
  type('channel-name', 'solo')
  await pass(50)
  slow = null
  for (const { go } of waits.splice(0)) go()
  await settle()
  await settle()
  await pass(50)
  puts.length = 0
  await submit('channel-name')
  assert.deepEqual([puts, has('channel-name')], [['duo "solo"'], true])
})

test('everyone pressed and saved right after settings first ask is the answer', async () => {
  await askedOverEveryone(100)
  await press('channel-seers-everyone')
  await submit('channel-name')
  assert.deepEqual([puts, has('channel-name'), inWindow()], [['one/roles []'], false, ''])
})

for (const [answer, gives, sent] of [
  ['pressing save once more', async () => {}, 'solo/roles []'],
  ['everyone', () => press('channel-seers-everyone'), 'solo/roles []'],
  ['a role', () => press('channel-role-blue'), 'solo/roles ["blue"]']
] as const)
  for (const how of ['in turn', 'at once'])
    test(`after a name saved alone ${how} the question is still answered by ${answer}`, async () => {
      await askedOverEveryone()
      if (how === 'at once') {
        slow = /^PUT /
        await nameAndSave('solo')
        breaksOnce()
        await answerAll()
        slow = null
      } else await nameAndSave('solo')
      await pass(1000)
      puts.length = 0
      parts.length = 0
      await gives()
      await submit('channel-name')
      assert.deepEqual([puts, has('channel-name'), inWindow()], [[sent], false, ''])
      if (answer === 'a role') assert.deepEqual(parts, [{ add: ['blue'], remove: ['red'] }])
    })

for (const how of ['in turn', 'at once'])
  for (const [what, saves, back] of [
    ['name', () => nameAndSave('solo'), () => nameAndSave('one')],
    ['cooldown', () => pickAndSave('channel-cooldown-15'), () => pickAndSave('channel-cooldown-0')]
  ] as const)
    for (const [news, heard] of [
      ['', null],
      [" and another owner's role is heard", 'blue'],
      [' and the role in doubt is heard', 'red']
    ] as const)
      for (const twice of [false, true])
        test(`a ${what} put back${twice ? ' and saved twice' : ''} while its save beside the question is out${news} is not the answer, ${how}`, async () => {
          await askedOverEveryone()
          slow = /^PUT /
          await saves()
          if (heard) await elsewhere({ roles: [heard], hidden: false })
          await back()
          if (twice) {
            await pass(1000)
            assert.equal(propsAt('channel-save').disabled, false)
            await submit('channel-name')
          }
          if (how === 'at once') breaksOnce()
          await answerAll()
          assert.deepEqual(rolePuts(), [])
          if (heard) {
            const last = what === 'cooldown' ? 'one/cooldown 0' : how === 'at once' ? 'one "one"' : 'solo "one"'
            assert.deepEqual([puts.at(-1), has('channel-name'), inWindow()], [last, false, ''])
            return
          }
          assert.deepEqual([has('channel-name'), lit('seers-everyone', 'role-red'), inWindow()], [true, [true, false], 'channel visibility not saved: pick everyone or a role'])
          puts.length = 0
          await pass(1000)
          await submit('channel-name')
          assert.deepEqual([rolePuts().length, has('channel-name'), inWindow()], [1, false, ''])
        })

for (const how of ['in turn', 'at once'])
  for (const [what, saves, back, last] of [
    ['name', async () => (type('channel-name', 'solo'), saveKey()), async () => (type('channel-name', 'one'), saveKey()), how === 'at once' ? 'one "one"' : 'solo "one"'],
    ['cooldown', async () => (await press('channel-cooldown-15'), saveKey()), async () => (await press('channel-cooldown-0'), saveKey()), 'one/cooldown 0']
  ] as const)
    for (const [news, heard] of [
      ["another owner's role", 'blue'],
      ['the role in doubt', 'red']
    ] as const)
      test(`a ${what} put back by the keys while its save beside the question is out and ${news} is heard leaves the form open and clean, ${how}`, async () => {
        await askedOverEveryone()
        slow = /^PUT /
        await saves()
        await elsewhere({ roles: [heard], hidden: false })
        await back()
        if (how === 'at once') breaksOnce()
        await answerAll()
        assert.deepEqual([rolePuts(), puts.at(-1), has('channel-name')], [[], last, true])
        assert.deepEqual([lit('seers-everyone', 'role-red', 'role-blue'), inWindow(), keys.save!.dirty], [[false, heard === 'red', heard === 'blue'], '', false])
      })

test('a second save alike to a name saved alone keeps the question in the window', async () => {
  await askedOverEveryone()
  slow = /^PUT /
  await nameAndSave('solo')
  await pass(1000)
  assert.equal(propsAt('channel-save').disabled, true)
  await pickAndSave('channel-cooldown-15')
  await pass(1000)
  await pickAndSave('channel-cooldown-0')
  await answerAll()
  assert.deepEqual([puts, has('channel-name'), inWindow()], [['one "solo"'], true, 'channel visibility not saved: pick everyone or a role'])
})

test('a name saved alone and heard is not read as the answer when a second save waits and the connection breaks', async () => {
  await askedOverEveryone()
  slow = /^PUT /
  await nameAndSave('solo')
  room = { ...room, channels: room.channels.map((one) => (one.name === 'one' ? { ...one, name: 'solo', hidden: false } : one)) }
  await elsewhere({})
  await pickAndSave('channel-cooldown-15')
  breaksOnce()
  await answerAll()
  assert.deepEqual([rolePuts(), has('channel-name')], [[], true])
})

test('a name saved alone, heard, cancelled and opened again is not read as the answer when a second save waits and the connection breaks', async () => {
  await askedOverEveryone()
  slow = /^PUT /
  type('channel-name', 'solo')
  await saveKey()
  room = { ...room, channels: room.channels.map((one) => (one.name === 'one' ? { ...one, name: 'solo', hidden: false } : one)) }
  await elsewhere({})
  await press('channel-cancel')
  await press('channel-open-solo')
  await pickAndSave('channel-cooldown-15')
  breaksOnce()
  await answerAll()
  assert.deepEqual([rolePuts(), puts.at(-1)], [[], 'solo/cooldown 15'])
})

for (const how of ['in turn', 'at once'])
  for (const [what, saves] of [['name', () => type('channel-name', 'solo')], ['cooldown', () => press('channel-cooldown-15')]] as const)
    test(`after the question a ${what} saved ${how} in a form that followed the page keeps the role in doubt`, async () => {
      await askedOverEveryone()
      room = { ...room, roles: [...room.roles, role('green')] }
      await elsewhere({ roles: ['blue'], hidden: false })
      if (how === 'at once') slow = /^PUT /
      await saves()
      await saveKey()
      if (how === 'at once') {
        breaksOnce()
        await answerAll()
      }
      await pass(1000)
      assert.deepEqual([rolePuts(), has('channel-name')], [[], true])
      await press('channel-role-green')
      await saveKey()
      await pass(1000)
      assert.deepEqual(parts, [{ add: ['green'], remove: ['red'] }])
    })

const askedOverHidden = async () => {
  await openOne()
  await press('channel-role-red')
  await saveKey()
  await elsewhere({ roles: ['red'] })
  await press('channel-role-red')
  await elsewhere({ roles: [], hidden: true })
  puts.length = 0
}
for (const how of ['in turn', 'at once', 'in the save that asks'])
  for (const [what, change, sent] of [
    ['name', () => type('channel-name', 'solo'), 'one "solo"'],
    ['cooldown', () => press('channel-cooldown-15'), 'one/cooldown 15']
  ] as const)
    test(`a ${what} saved ${how} over the question about a hidden channel is sent, and the question stays`, async () => {
      await askedOverHidden()
      if (how !== 'in the save that asks') {
        await submit('channel-name')
        await pass(600)
      }
      if (how === 'at once') slow = /^PUT /
      await change()
      await submit('channel-name')
      if (how === 'at once') {
        breaksOnce()
        await answerAll()
      }
      await pass(1000)
      assert.deepEqual([[...new Set(puts)], has('channel-name'), lit('seers-everyone', 'role-red', 'role-blue')], [[sent], true, [false, false, false]])
      assert.match(inWindow(), /^(channel visibility not saved: )?pick everyone or a role$/)
      slow = null
      puts.length = 0
      await press('channel-seers-everyone')
      await submit('channel-name')
      assert.deepEqual([rolePuts().length, has('channel-name')], [1, false])
    })

test('a refused name beside the question about a hidden channel is told with its own reason', async () => {
  await askedOverHidden()
  await submit('channel-name')
  await pass(600)
  lost = REFUSES_NAME
  await nameAndSave('solo')
  lost = null
  assert.deepEqual([inWindow(), has('channel-name')], ['channel visibility and name not saved: pick everyone or a role, name taken', true])
})

test('a refused name beside the question about a role in doubt is told with its own reason', async () => {
  await askedOverEveryone()
  lost = REFUSES_NAME
  await nameAndSave('solo')
  lost = null
  assert.deepEqual([inWindow(), has('channel-name')], ['channel visibility and name not saved: pick everyone or a role, name taken', true])
})

const heldTwice = async (between: () => Promise<void>) => {
  lost = [/^PUT /, noLink]
  waits.splice(0, 1)[0]!.go()
  await pass(500)
  lost = null
  await between()
}
const ONE_PART = [
  ['name', () => nameAndSave('solo')],
  ['cooldown', () => pickAndSave('channel-cooldown-15')]
] as const

for (const how of ['in turn', 'at once'])
  for (const [what, saves] of ONE_PART)
    for (const [whose, heard] of [['the role in doubt', 'red'], ["another owner's role", 'blue']] as const)
      test(`${whose} heard while a ${what} saved beside the question is out, ${how}, ends the question and the form closes`, async () => {
        await askedOverEveryone()
        slow = /^PUT /
        await saves()
        const news = () => elsewhere({ roles: [heard], hidden: false })
        if (how === 'at once') await heldTwice(news)
        else await news()
        await answerAll()
        assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [[], false, ''])
      })

for (const how of ['in turn', 'at once'])
  for (const heard of ['red', 'blue'])
    test(`a name refused ${how} beside the question is told alone when ${heard} is heard while it is out`, async () => {
      await askedOverEveryone()
      slow = /^PUT /
      await nameAndSave('solo')
      const news = () => elsewhere({ roles: [heard], hidden: false })
      if (how === 'at once') await heldTwice(news)
      else await news()
      lost = REFUSES_NAME
      await answerAll()
      lost = null
      assert.deepEqual([inWindow(), has('channel-name'), lit('seers-everyone', 'role-red', 'role-blue')], ['channel name not saved: name taken', true, [false, heard === 'red', heard === 'blue']])
    })

for (const asked of ['already asks', 'first asks'])
  for (const how of ['in turn', 'at once'])
    test(`a name refused ${how} in a save while settings ${asked === 'first asks' ? 'first ask' : 'already ask'} who sees a hidden channel names both parts${asked === 'first asks' && how === 'at once' ? '' : ', and the name alone once her role is heard'}`, async () => {
      if (asked === 'already asks') await askedOverEveryone()
      else {
        byOther({ hidden: true })
        await openOne()
        await press('channel-seers-everyone')
        await saveKey()
        await press('channel-role-red')
        await saveLost('roles', NO_ANSWER[0]![1])
        await press('channel-role-red')
      }
      slow = /^PUT /
      await nameAndSave('solo')
      if (how === 'at once') await heldTwice(async () => {})
      lost = REFUSES_NAME
      await answerAll()
      lost = null
      assert.equal(inWindow(), 'channel visibility and name not saved: pick everyone or a role, name taken')
      if (asked === 'first asks' && how === 'at once') return
      await elsewhere({ roles: ['red'], hidden: false })
      assert.equal(inWindow(), 'channel name not saved: name taken')
    })

test('the keys leave the form open without a question when the role in doubt is heard while a name saved beside it is out', async () => {
  await askedOverEveryone()
  slow = /^PUT /
  type('channel-name', 'solo')
  await saveKey()
  await elsewhere({ roles: ['red'], hidden: false })
  await answerAll()
  assert.deepEqual([has('channel-name'), inWindow(), lit('seers-everyone', 'role-red'), keys.save!.dirty], [true, '', [false, true], false])
})

const hiddenThenOnAndOff = async () => {
  await openOne()
  await elsewhere({ roles: [], hidden: true })
  await press('channel-role-red')
  await press('channel-role-red')
  puts.length = 0
}
const hiddenAfterOnAndOff = async () => {
  await openOne()
  await press('channel-role-red')
  await press('channel-role-red')
  await elsewhere({ roles: [], hidden: true })
  puts.length = 0
}
for (const [from, starts] of [['a stored role was taken off', () => askedOverHidden()], ['a role was ticked on and off', hiddenAfterOnAndOff], ['a role was ticked on and off once it was hidden', hiddenThenOnAndOff]] as const)
  for (const how of ['in turn', 'at once'])
    for (const [what, saves] of ONE_PART) {
      test(`a hidden channel opened again while a ${what} saved beside the question is out, ${how}, ends the question and the form closes, after ${from}`, async () => {
        await starts()
        slow = /^PUT /
        await saves()
        const news = () => elsewhere({ roles: [], hidden: false })
        if (how === 'at once') await heldTwice(news)
        else await news()
        await answerAll()
        assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [[], false, ''])
      })
      test(`a hidden channel kept to a role while a ${what} saved beside the question is out, ${how}, ends the question and the form closes on that role, after ${from}`, async () => {
        await starts()
        slow = /^PUT /
        await saves()
        const news = () => elsewhere({ roles: ['blue'], hidden: false })
        if (how === 'at once') await heldTwice(news)
        else await news()
        await answerAll()
        assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [[], false, ''])
      })
      test(`a hidden channel kept to a role while a ${what} saved by the keys beside the question is out, ${how}, leaves that role lit and nothing asked, after ${from}`, async () => {
        await starts()
        slow = /^PUT /
        await (what === 'name' ? type('channel-name', 'solo') : press('channel-cooldown-15'))
        await saveKey()
        const news = () => elsewhere({ roles: ['blue'], hidden: false })
        if (how === 'at once') await heldTwice(news)
        else await news()
        await answerAll()
        assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [[], true, ''])
        assert.deepEqual([lit('seers-everyone', 'role-red', 'role-blue'), keys.save!.dirty], [[false, false, true], false])
      })
    }

for (const how of ['in turn', 'at once'])
  test(`a name refused ${how} beside the question about a hidden channel is told alone when the channel is opened again while it is out`, async () => {
    await askedOverHidden()
    slow = /^PUT /
    await nameAndSave('solo')
    const news = () => elsewhere({ roles: [], hidden: false })
    if (how === 'at once') await heldTwice(news)
    else await news()
    lost = REFUSES_NAME
    await answerAll()
    lost = null
    assert.deepEqual([rolePuts(), inWindow(), has('channel-name'), lit('seers-everyone', 'role-red')], [[], 'channel name not saved: name taken', true, [true, false]])
  })

const THREE_SAVES = [
  ['a cooldown and back', () => nameAndSave('solo'), () => pickAndSave('channel-cooldown-15'), () => pickAndSave('channel-cooldown-0')],
  ['another name and back', () => nameAndSave('solo'), () => nameAndSave('news'), () => nameAndSave('solo')]
] as const
for (const [over, starts] of [['a hidden channel', () => askedOverHidden()], ['a role in doubt', () => askedOverEveryone()]] as const)
  for (const [which, first, second, third] of THREE_SAVES)
    for (const taken of [false, true])
      test(`a third save alike to a name that is out keeps the question about ${over} in the window, after ${which}${taken ? ', the name refused' : ''}`, async () => {
        await starts()
        slow = /^PUT /
        await first()
        await second()
        await third()
        if (taken) lost = REFUSES_NAME
        await answerAll()
        lost = null
        assert.deepEqual([puts, has('channel-name')], [['one "solo"'], true])
        const words = inWindow()
        assert.match(words, /pick everyone or a role/)
        assert.equal(words.includes('name taken'), taken)
      })

for (const how of ['in turn', 'at once'])
  for (const when of ['before the press', 'while it is out'])
    test(`a channel hidden ${when} of a name saved beside a role in doubt, ${how}, ends the question and the form closes`, async () => {
      await askedOverEveryone()
      const news = () => elsewhere({ roles: [], hidden: true })
      if (when === 'before the press') await news()
      slow = /^PUT /
      await nameAndSave('solo')
      const then = when === 'before the press' ? async () => {} : news
      if (how === 'at once') await heldTwice(then)
      else await then()
      await answerAll()
      assert.deepEqual([[...new Set(puts)], has('channel-name'), inWindow()], [['one "solo"'], false, ''])
    })

for (const how of ['in turn', 'at once', 'in the save that asks'])
  for (const [what, saves, sent] of [
    ['name', () => nameAndSave('solo'), 'one "solo"'],
    ['cooldown', () => pickAndSave('channel-cooldown-15'), 'one/cooldown 15']
  ] as const)
    test(`a ${what} saved ${how} is sent when the form followed to a hidden channel and a role was ticked on and off, and the question and the doubt stay`, async () => {
      await askedOverEveryone()
      await elsewhere({ roles: [], hidden: true })
      await press('channel-role-blue')
      await press('channel-role-blue')
      if (how !== 'in the save that asks') {
        await submit('channel-name')
        await pass(600)
      }
      assert.deepEqual(puts, [])
      if (how === 'at once') slow = /^PUT /
      await saves()
      if (how === 'at once') {
        breaksOnce()
        await answerAll()
      }
      await pass(1000)
      assert.deepEqual([[...new Set(puts)], has('channel-name'), lit('seers-everyone', 'role-red', 'role-blue')], [[sent], true, [false, false, false]])
      assert.match(inWindow(), /pick everyone or a role$/)
      puts.length = 0
      await submit('channel-name')
      assert.deepEqual([puts, has('channel-name')], [[], true])
      await press('channel-role-blue')
      await pass(600)
      await submit('channel-name')
      assert.deepEqual([parts, has('channel-name')], [[{ add: ['blue'], remove: ['red'] }], false])
    })
for (const [what, change, sent] of [
  ['name', () => type('channel-name', 'solo'), 'one "solo"'],
  ['cooldown', () => press('channel-cooldown-15'), 'one/cooldown 15']
] as const)
  for (const heard of ['while it is out', 'after it is stored'])
    test(`a ${what} in the save that first asks is not left unsaved and untold when her own late role is heard ${heard}`, async () => {
      byOther({ hidden: true })
      await openOne()
      await press('channel-seers-everyone')
      await saveKey()
      await press('channel-role-red')
      await saveLost('roles', NO_ANSWER[0]![1])
      await press('channel-role-red')
      puts.length = 0
      await change()
      slow = /^PUT /
      await submit('channel-name')
      if (heard === 'while it is out') await elsewhere({ roles: ['red'], hidden: false })
      await answerAll()
      if (heard === 'after it is stored') {
        assert.match(inWindow(), /pick everyone or a role$/)
        await elsewhere({ roles: ['red'], hidden: false })
      }
      assert.deepEqual([puts, inWindow()], [[sent], ''])
      if (has('channel-name')) assert.deepEqual([keys.save!.dirty, lit('role-red')], [false, [true]])
    })

for (const how of ['in turn', 'at once'])
  for (const [what, change] of [
    ['name', async () => type('channel-name', 'solo')],
    ['cooldown', () => press('channel-cooldown-15')]
  ] as const)
    test(`a hidden channel kept to a role while a ${what} saved as settings first ask is out still asks while her own role can arrive, ${how}`, async () => {
      await askedOverEveryone()
      await elsewhere({ roles: [], hidden: true })
      await press('channel-role-blue')
      await press('channel-role-blue')
      await change()
      slow = /^PUT /
      await submit('channel-name')
      const news = () => elsewhere({ roles: ['blue'], hidden: false })
      if (how === 'at once') await heldTwice(news)
      else await news()
      await answerAll()
      assert.deepEqual([rolePuts(), has('channel-name')], [[], true])
      assert.match(inWindow(), /pick everyone or a role$/)
    })

for (const [role, shown] of [['red', [false, true, false]], ['blue', [false, false, true]]] as const)
  for (const [ends, why] of [['refused', 'name taken'], ['stored', '']] as const)
    for (const when of ['while it is out', 'after it'])
      test(`${role} heard ${when} ends the question of the save that first asks when that is sent at once and its name is ${ends}`, async () => {
        byOther({ hidden: true })
        await openOne()
        await press('channel-seers-everyone')
        await saveKey()
        await press('channel-role-red')
        await saveLost('roles', NO_ANSWER[0]![1])
        await press('channel-role-red')
        puts.length = 0
        slow = /^PUT /
        type('channel-name', 'solo')
        await saveKey()
        const news = async () => {
          byOther({ roles: [role], hidden: false })
          if (ends === 'stored' && when === 'after it')
            room = { ...room, channels: room.channels.map((one) => (one.name === 'one' ? { ...one, name: 'solo' } : one)), roles: room.roles.map((one) => ({ ...one, channels: one.id === role ? ['solo'] : [] })) as never }
          heard({ what: 'seers' })
          await pass(300)
        }
        await heldTwice(when === 'after it' ? async () => {} : news)
        if (ends === 'refused') lost = REFUSES_NAME
        await answerAll()
        lost = null
        if (when === 'after it') {
          assert.match(inWindow(), /pick everyone or a role/)
          await news()
        }
        assert.deepEqual([rolePuts(), has('channel-name'), lit('seers-everyone', 'role-red', 'role-blue')], [[], true, shown])
        assert.doesNotMatch(inWindow(), /pick everyone or a role/)
        assert.match(inWindow(), new RegExp(`${why}$`))
        assert.equal(keys.save!.dirty, ends === 'refused')
        await pass(600)
        lost = null
        puts.length = 0
        await submit('channel-name')
        assert.deepEqual([rolePuts(), has('channel-name')], [[], false])
      })

const askedAboutHidden = async () => {
  await askedOverHidden()
  await submit('channel-name')
  await pass(600)
  assert.match(inWindow(), /pick everyone or a role$/)
  puts.length = 0
}
const askedInDoubtAndHidden = async () => {
  await askedOverEveryone()
  await elsewhere({ roles: [], hidden: true })
  await press('channel-role-blue')
  await press('channel-role-blue')
  await submit('channel-name')
  await pass(600)
  assert.match(inWindow(), /pick everyone or a role$/)
}
const QUESTIONS = [
  ['a role in doubt', () => askedOverEveryone()],
  ['a hidden channel', askedAboutHidden],
  ['a role in doubt on a hidden channel', askedInDoubtAndHidden]
] as const

for (const [over, starts] of QUESTIONS) {
  test(`the line of the question about ${over} goes when the form is cancelled`, async () => {
    await starts()
    assert.match(inWindow(), /pick everyone or a role$/)
    await press('channel-cancel')
    assert.deepEqual([has('channel-name'), inWindow()], [false, ''])
  })

  test(`the line of the question about ${over} leaves the reason of a refused name when the form is cancelled`, async () => {
    await starts()
    lost = REFUSES_NAME
    await nameAndSave('solo')
    lost = null
    assert.equal(inWindow(), 'channel visibility and name not saved: pick everyone or a role, name taken')
    await press('channel-cancel')
    assert.equal(inWindow(), here('channel name not saved: name taken', 'one'))
  })

  test(`the line of the question about ${over} leaves the reasons of a refused cooldown and a refused name, each with its part, when the form is cancelled`, async () => {
    await starts()
    lost = [/^PUT /, () => (puts.at(-1)!.includes('/cooldown') ? says(403, { error: 'not allowed' }) : says(409, { error: 'name taken' }))]
    await press('channel-cooldown-15')
    await nameAndSave('solo')
    lost = null
    assert.equal(inWindow(), 'channel visibility, cooldown and name not saved: pick everyone or a role, not allowed, name taken')
    await press('channel-cancel')
    assert.equal(inWindow(), here('channel cooldown and name not saved: not allowed, name taken', 'one'))
  })

  test(`the form that asks about ${over} closes at once when the power to answer is gone, and says so`, async () => {
    await starts()
    if (over === 'a role in doubt') byOther({ roles: [], hidden: false })
    await mayOrder(false, false)
    assert.deepEqual([has('channel-name'), inWindow(), puts], [false, here('channel visibility not saved: not allowed'), []])
  })

  test(`the form that asks about ${over} closes at once when the power to answer is gone while a name is out`, async () => {
    await starts()
    slow = /^PUT /
    await nameAndSave('solo')
    await mayOrder(false, false)
    assert.deepEqual([has('channel-name'), inWindow()], [false, here('channel visibility not saved: not allowed')])
    await answerAll()
    assert.deepEqual([puts, inWindow()], [['one "solo"'], here('channel visibility not saved: not allowed')])
  })

  for (const how of ['in turn', 'at once'])
    for (const ends of ['stored', 'refused'])
      test(`settings closed while a name saved beside the question about ${over} is out do not repeat the question, the name ${ends} ${how}`, async () => {
        await starts()
        slow = /^PUT /
        await nameAndSave('solo')
        await shut()
        if (how === 'at once') await heldTwice(async () => {})
        if (ends === 'refused') lost = REFUSES_NAME
        await answerAll()
        lost = null
        assert.deepEqual([rolePuts(), stage.shown], [[], ends === 'stored' ? [] : ['group-action-error: not saved: name taken']])
        if (ends === 'refused') assert.equal(notice.lead ?? whats.at(-1), '#one name')
      })
}

for (const heard of ['red', 'blue'])
  test(`the line of the question goes when the page hears ${heard}`, async () => {
    await askedOverEveryone()
    await elsewhere({ roles: [heard], hidden: false })
    assert.deepEqual([has('channel-name'), lit('seers-everyone', 'role-red', 'role-blue'), inWindow()], [true, [false, heard === 'red', heard === 'blue'], ''])
  })

test('the line of the question about a hidden channel goes when it is opened again, and stays when it is kept to a role', async () => {
  await askedAboutHidden()
  await elsewhere({ roles: ['blue'], hidden: false })
  assert.match(inWindow(), /pick everyone or a role$/)
  await elsewhere({ roles: [], hidden: false })
  assert.equal(inWindow(), '')
})

test('the line of the question stays while an answer is picked and not saved', async () => {
  await askedOverEveryone()
  const asked = inWindow()
  await press('channel-seers-everyone')
  assert.equal(inWindow(), asked)
  await press('channel-role-blue')
  assert.equal(inWindow(), asked)
})

test('a question that settings closed early never told is told on the page', async () => {
  await askedOverHidden()
  slow = /^PUT /
  await nameAndSave('solo')
  await shut()
  await answerAll()
  assert.deepEqual(stage.shown, ['group-action-error: not saved: pick everyone or a role'])
})

const pressesSave = async (how: string) => {
  assert.deepEqual([propsAt('channel-save').disabled, keys.save!.dirty], [false, true])
  await (how === 'the button' ? submit('channel-name') : saveKey())
}
for (const how of ['the button', 'the keys'])
  for (const when of ['in turn', 'at once'])
    for (const [what, saves, name] of [
      ['name', () => nameAndSave('solo'), 'solo'],
      ['cooldown', () => pickAndSave('channel-cooldown-15'), 'one']
    ] as const)
      test(`everyone pressed and saved by ${how} while a ${what} saved beside the question is out is sent as the answer, ${when}`, async () => {
        await askedOverEveryone()
        slow = /^PUT /
        await saves()
        assert.equal(propsAt('channel-save').disabled, true)
        await press('channel-seers-everyone')
        await pressesSave(how)
        if (when === 'at once') breaksOnce()
        await answerAll()
        assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [[`${when === 'at once' ? 'one' : name}/roles []`], how === 'the keys', ''])
        await elsewhere({ roles: [], hidden: false })
        assert.equal(inWindow(), '')
      })

for (const [what, change, name] of [
  ['name', async () => type('channel-name', 'solo'), 'solo'],
  ['cooldown', () => press('channel-cooldown-15'), 'one']
] as const)
  test(`everyone pressed and saved while a ${what} saved as settings first ask is out is sent as the answer, and only once`, async () => {
    byOther({ hidden: true })
    await openOne()
    await press('channel-seers-everyone')
    await saveKey()
    await press('channel-role-red')
    await saveLost('roles', NO_ANSWER[0]![1])
    await press('channel-role-red')
    await change()
    puts.length = 0
    slow = /^PUT /
    await submit('channel-name')
    await press('channel-seers-everyone')
    await pressesSave('the button')
    await submit('channel-name')
    await answerAll()
    assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [[`${name}/roles []`], false, ''])
  })

test('everyone pressed while a name saved as settings first ask is out and not saved yet keeps the form open', async () => {
  byOther({ hidden: true })
  await openOne()
  await press('channel-seers-everyone')
  await saveKey()
  await press('channel-role-red')
  await saveLost('roles', NO_ANSWER[0]![1])
  await press('channel-role-red')
  puts.length = 0
  slow = /^PUT /
  await nameAndSave('solo')
  await press('channel-seers-everyone')
  await answerAll()
  assert.deepEqual([rolePuts(), has('channel-name'), lit('seers-everyone', 'role-red'), propsAt('channel-save').disabled], [[], true, [true, false], false])
  await submit('channel-name')
  assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [['solo/roles []'], false, ''])
})

test('the save button is off while the answer to the question is out', async () => {
  await askedOverEveryone()
  slow = /^PUT /
  await press('channel-seers-everyone')
  await submit('channel-name')
  assert.equal(propsAt('channel-save').disabled, true)
  await answerAll()
  assert.deepEqual([rolePuts(), has('channel-name')], [['one/roles []'], false])
})

test('the save button stays off while everyone is out once more after no answer', async () => {
  byOther({ hidden: true })
  await openOne()
  await press('channel-seers-everyone')
  await saveLost('roles', NO_ANSWER[0]![1])
  slow = /^PUT /
  await submit('channel-name')
  assert.equal(propsAt('channel-save').disabled, true)
  await answerAll()
  assert.equal(has('channel-name'), false)
})

for (const when of ['in turn', 'at once'])
  test(`everyone pressed while a name saved beside the question is out and not saved yet keeps the form open, ${when}`, async () => {
    await askedOverEveryone()
    slow = /^PUT /
    await nameAndSave('solo')
    await press('channel-seers-everyone')
    if (when === 'at once') breaksOnce()
    await answerAll()
    assert.deepEqual([rolePuts(), has('channel-name'), lit('seers-everyone', 'role-red'), propsAt('channel-save').disabled], [[], true, [true, false], false])
    await submit('channel-name')
    assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [['solo/roles []'], false, ''])
  })

for (const [which, gives, why] of [
  ['refused', () => says(403, { error: 'not allowed' }), 'not allowed'],
  ['not answered', NO_ANSWER[0]![1], 'could not reach the server']
] as const)
  test(`everyone saved as the answer while a name is out and ${which} is told and the form stays open`, async () => {
    await askedOverEveryone()
    slow = /^PUT /
    await nameAndSave('solo')
    await press('channel-seers-everyone')
    await pressesSave('the button')
    lost = [/\/roles$/, gives]
    await answerAll()
    lost = null
    assert.equal(has('channel-name'), true)
    assert.match(inWindow(), new RegExp(why))
  })

for (const typed of [false, true])
  test(`a question cancelled while a name saved alone is out is not told by a save of the form opened again${typed ? ' with another name' : ''}`, async () => {
    await askedOverEveryone()
    slow = /^PUT /
    await nameAndSave('solo')
    await press('channel-cancel')
    await press('channel-open-one')
    if (typed) type('channel-name', 'news')
    await submit('channel-name')
    breaksOnce()
    await answerAll()
    assert.deepEqual([puts.at(-1), has('channel-name'), inWindow()], [typed ? 'one "news"' : 'one "solo"', false, ''])
  })

test('cancel after a name saved alone takes the line of the question away', async () => {
  await askedOverEveryone()
  await nameAndSave('solo')
  await press('channel-cancel')
  assert.deepEqual([has('channel-name'), inWindow()], [false, ''])
})

test('a role in doubt the page hears after a cooldown saved alone ends the question', async () => {
  await askedOverEveryone()
  await pickAndSave('channel-cooldown-15')
  await elsewhere({ roles: ['red'], cooldown: 15 })
  assert.deepEqual([lit('seers-everyone', 'role-red'), keys.save!.dirty], [[false, true], false])
})

test('everyone saved as the answer to the question is sent again when the page hears the role in doubt and the connection breaks', async () => {
  await askedOverEveryone()
  slow = /^PUT /
  await submit('channel-name')
  await elsewhere({ roles: ['red'], hidden: false })
  breaksOnce()
  await answerAll()
  assert.deepEqual([puts, has('channel-name')], [['one/roles []', 'one/roles []'], false])
})

for (const answer of ['pressing save once more', 'everyone'])
  test(`the question answered by ${answer} sends the whole empty list again when the page heard another owner's role, and is told`, async () => {
    await askedOverEveryone()
    if (answer === 'everyone') await press('channel-seers-everyone')
    slow = /^PUT /
    await submit('channel-name')
    await elsewhere({ roles: ['blue'], hidden: false })
    lost = [/^PUT /, () => {
      lost = [/\/roles$/, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
      return noLink()
    }]
    await answerAll()
    lost = null
    assert.deepEqual([puts, parts.flatMap((part) => part ?? []), has('channel-name'), inWindow()], [['one/roles []', 'one/roles []'], [], true, 'channel visibility not saved: changed somewhere else'])
    assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), [false, false, true])
    puts.length = 0
    await nameAndSave('solo')
    assert.deepEqual([puts, has('channel-name')], [['one "solo"'], false])
  })

for (const [what, saves, sent, after] of [
  ['name', () => nameAndSave('solo'), 'one "solo"', 'solo/roles []'],
  ['cooldown', () => pickAndSave('channel-cooldown-15'), 'one/cooldown 15', 'one/roles []']
] as const)
  for (const ends of ['stored', 'refused'] as const)
    test(`a ${what} in the save that makes settings ask is sent alone by it and the question stays, the ${what} ${ends}`, async () => {
      byOther({ hidden: true })
      await openOne()
      await press('channel-seers-everyone')
      await saveKey()
      await press('channel-role-red')
      await saveLost('roles', NO_ANSWER[0]![1])
      await press('channel-role-red')
      puts.length = 0
      if (ends === 'refused') lost = [/^PUT /, () => says(409, { error: 'not now' })]
      await saves()
      lost = null
      assert.deepEqual([puts, has('channel-name'), lit('seers-everyone', 'role-red')], [[sent], true, [true, false]])
      assert.match(inWindow(), ends === 'refused' ? /pick everyone or a role, not now$/ : /pick everyone or a role$/)
      await submit('channel-name')
      assert.deepEqual([rolePuts(), has('channel-name')], [[], true])
      if (ends === 'refused') return
      await pass(500)
      puts.length = 0
      await submit('channel-name')
      assert.deepEqual([puts, has('channel-name')], [[after], false])
    })

for (const heard of ['red', 'blue'])
  test(`the form closes when ${heard} is heard while a name in the save that makes settings ask is out`, async () => {
    byOther({ hidden: true })
    await openOne()
    await press('channel-seers-everyone')
    await saveKey()
    await press('channel-role-red')
    await saveLost('roles', NO_ANSWER[0]![1])
    await press('channel-role-red')
    puts.length = 0
    slow = /^PUT /
    await nameAndSave('solo')
    await elsewhere({ roles: [heard], hidden: false })
    await answerAll()
    assert.deepEqual([puts, has('channel-name'), inWindow()], [['one "solo"'], false, ''])
  })

for (const [what, saves, sent] of [
  ['name', () => nameAndSave('solo'), 'one "solo"'],
  ['cooldown', () => pickAndSave('channel-cooldown-15'), 'one/cooldown 15']
] as const)
  test(`a ${what} saved alone while the question is up and left without an answer does not open the channel over the role in doubt the page then hears`, async () => {
    await askedOverEveryone()
    lost = [/^PUT /, NO_ANSWER[0]![1]]
    await saves()
    await pass(1000)
    lost = null
    await elsewhere({ roles: ['red'], hidden: false })
    assert.deepEqual(lit('seers-everyone', 'role-red'), [false, true])
    puts.length = 0
    await saveKey()
    await pass(1000)
    assert.deepEqual([...new Set(puts)], [sent])
  })

test("after the question a role picked beside another owner's does not give theirs back once it was swapped", async () => {
  await askedOverEveryone()
  room = { ...room, roles: [...room.roles, role('green'), role('keepers')] }
  await elsewhere({ roles: ['blue'], hidden: false })
  await press('channel-role-green')
  await elsewhere({ roles: ['keepers'] })
  await submit('channel-name')
  assert.deepEqual([parts, has('channel-name')], [[{ add: ['green'], remove: ['red'] }], false])
})

test('after the question the role in doubt is still taken away when the form followed the page twice', async () => {
  await askedOverEveryone()
  room = { ...room, roles: [...room.roles, role('green'), role('keepers')] }
  await elsewhere({ roles: ['blue'], hidden: false })
  await elsewhere({ roles: ['keepers'] })
  await press('channel-role-green')
  await submit('channel-name')
  assert.deepEqual([puts, parts], [['one/roles ["keepers","green"]'], [{ add: ['green'], remove: ['red'] }]])
})

test('a role saved before cancel and left without an answer stays lit in the form opened again, and is sent with a role picked after another owner kept the channel to one', async () => {
  room = { ...room, roles: [...room.roles, role('green')] }
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-role-red')
  await press('channel-cancel')
  await press('channel-open-one')
  await press('channel-cooldown-15')
  await saveKey()
  lost = [/^PUT /, noLink]
  await answerAll()
  lost = null
  await elsewhere({ roles: ['blue'] })
  assert.deepEqual(lit('role-red', 'role-blue', 'role-green'), [true, false, false])
  await press('channel-role-green')
  parts.length = 0
  await saveKey()
  await pass(1000)
  assert.deepEqual(parts.at(-1), { add: ['red', 'green'], remove: [] })
})

test('a role saved before cancel and left for the one another owner gave is not taken away by a role picked after the form followed', async () => {
  room = { ...room, roles: [...room.roles, role('green')] }
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-role-red')
  await press('channel-cancel')
  await press('channel-open-one')
  await elsewhere({ roles: ['blue'] })
  lost = [ROLES_PUT, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
  await answerAll()
  lost = null
  assert.deepEqual(lit('role-red', 'role-blue', 'role-green'), [false, true, false])
  await press('channel-role-green')
  parts.length = 0
  await saveKey()
  await pass(1000)
  assert.deepEqual(parts.at(-1), { add: ['green'], remove: [] })
})

test('a role picked after the form followed the page takes the role in doubt away too', async () => {
  await askedOverEveryone()
  room = { ...room, roles: [...room.roles, role('green')] }
  await elsewhere({ roles: ['blue'], hidden: false })
  await press('channel-role-green')
  await submit('channel-name')
  assert.deepEqual([puts, parts.at(-1)], [['one/roles ["blue","green"]'], { add: ['green'], remove: ['red'] }])
})

test('after the question the form follows every change of the page, and does not give back a role its owner took away', async () => {
  await askedOverEveryone()
  room = { ...room, roles: [...room.roles, role('green')] }
  await elsewhere({ roles: ['blue'], hidden: false })
  await elsewhere({ roles: ['green'], hidden: false })
  assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue', 'role-green'), [false, false, false, true])
  await press('channel-role-red')
  await submit('channel-name')
  assert.deepEqual(puts, ['one/roles ["green","red"]'])
})

for (const [beside, also] of [['name', () => type('channel-name', 'news')], ['cooldown', () => press('channel-cooldown-15')]] as const)
  for (const behind of [false, true])
    for (const back of [['red'], ['red', 'green']])
      test(`${back.join(' and ')} pressed back and not saved stays unsaved when everyone and a ${beside}${behind ? ' saved behind it' : ''} are sent again after a break`, async () => {
        room = { ...room, roles: [...room.roles, role('green')] }
        byOther({ roles: ['red'] })
        await openOne()
        slow = /^PUT /
        await press('channel-seers-everyone')
        if (behind) await saveKey()
        await also()
        await submit('channel-name')
        for (const id of back) await press(`channel-role-${id}`)
        await elsewhere({ roles: [] })
        breaksOnce()
        await answerAll()
        assert.equal(has('channel-name'), true)
        parts.length = 0
        await submit('channel-name')
        await pass(1000)
        assert.deepEqual(parts.map((part) => part?.add.sort()), [[...back].sort()])
      })

test('a hidden channel whose everyone is taken back and not saved is asked about when that everyone is sent again beside a name', async () => {
  byOther({ hidden: true })
  await openOne()
  slow = /^PUT /
  await press('channel-seers-everyone')
  await nameAndSave('news')
  for (const _ of [1, 2]) await press('channel-role-red')
  await elsewhere({ roles: [], hidden: false })
  breaksOnce()
  await answerAll()
  await submit('channel-name')
  assert.equal(has('channel-name'), true)
  assert.match(inWindow(), /pick everyone or a role$/)
})

test("a role picked while everyone is being saved does not take away the role another owner picks again before the answer is lost", async () => {
  room = { ...room, roles: [...room.roles, role('green')] }
  byOther({ roles: ['red'] })
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-seers-everyone')
  await press('channel-role-green')
  await elsewhere({ roles: [] })
  await elsewhere({ roles: ['red'] })
  lost = [/roles$/, NO_ANSWER[0]![1]]
  await answerAll()
  lost = null
  parts.length = 0
  await submit('channel-name')
  assert.deepEqual(parts, [{ add: ['green'], remove: [] }])
})

const heardAndLost = async (starts: ByOther, back: string[], ...heard: ByOther[]) => {
  room = { ...room, roles: [...room.roles, role('green'), role('purple')] }
  byOther(starts)
  await openOne()
  slow = /^PUT /
  await press('channel-seers-everyone')
  await saveKey()
  for (const id of back) await press(`channel-role-${id}`)
  for (const one of heard) await elsewhere(one)
  lost = [/roles$/, NO_ANSWER[0]![1]]
  await answerAll()
  lost = null
  puts.length = 0
  parts.length = 0
}

test('everyone taken back, heard as stored and hidden again by another owner neither asks nor holds a name when its answer is lost', async () => {
  await heardAndLost({ hidden: true }, ['red', 'red'], { roles: [], hidden: false }, { roles: [], hidden: true })
  await nameAndSave('news')
  assert.deepEqual([puts, has('channel-name'), inWindow()], [['one "news"'], false, ''])
})

test('everyone heard as stored is not sent again when it is pressed once more after its answer was lost', async () => {
  await heardAndLost({ roles: ['red'] }, [], { roles: [] })
  await press('channel-seers-everyone')
  await submit('channel-name')
  assert.deepEqual([puts, has('channel-name')], [[], false])
})

for (const ends of ['its answer was lost', 'the connection broke behind a name'])
  test(`a role picked after the form followed another owner does not give theirs back once it was swapped, when everyone was heard before and ${ends}`, async () => {
    if (ends === 'its answer was lost') await heardAndLost({ roles: ['red'] }, [], { roles: [] }, { roles: ['blue'] })
    else {
      room = { ...room, roles: [...room.roles, role('green'), role('purple')] }
      byOther({ roles: ['red'] })
      await openOne()
      slow = /^PUT /
      await press('channel-seers-everyone')
      await saveKey()
      await elsewhere({ roles: [] })
      await elsewhere({ roles: ['blue'] })
      type('channel-name', 'news')
      await saveKey()
      lost = [/^PUT /, () => {
        lost = [/one$/, NO_ANSWER[0]![1]]
        return noLink()
      }]
      await answerAll()
      lost = null
    }
    await press('channel-role-green')
    await elsewhere({ roles: ['purple'] })
    parts.length = 0
    await submit('channel-name')
    assert.deepEqual(parts, [{ add: ['green'], remove: [] }])
  })

test('everyone given as the answer stays wanted when the page was everyone all along and other news comes while its save is lost', async () => {
  await askedOverEveryone()
  slow = /^PUT /
  await saveKey()
  await elsewhere({ roles: [], hidden: false })
  lost = [/roles$/, NO_ANSWER[0]![1]]
  await answerAll()
  lost = null
  await elsewhere({ roles: ['red'] })
  assert.deepEqual(lit('seers-everyone', 'role-red'), [true, false])
  puts.length = 0
  await submit('channel-name')
  assert.deepEqual([puts, has('channel-name')], [['one/roles []'], false])
})

test('everyone given as the answer and told as not allowed is sent once the power is back', async () => {
  await askedOverEveryone()
  await press('channel-seers-everyone')
  await mayOrder(false)
  await saveKey()
  assert.match(inWindow(), /not allowed$/)
  await mayOrder(true)
  await saveKey()
  await pass(1000)
  assert.deepEqual(rolePuts(), ['one/roles []'])
})

for (const between of [true, false])
  test(`everyone pressed again${between ? ' after a role' : ''} while the first everyone is out does not go out with a later name over another owner's role`, async () => {
    byOther({ hidden: true })
    await openOne()
    slow = /^PUT /
    await press('channel-seers-everyone')
    await saveKey()
    if (between) await press('channel-role-red')
    await press('channel-seers-everyone')
    await elsewhere({ roles: [], hidden: false })
    await answerAll()
    assert.equal(keys.save!.dirty, false)
    await elsewhere({ roles: ['blue'] })
    puts.length = 0
    await nameKeyed('news')
    assert.deepEqual(puts, ['one "news"'])
  })

test("everyone the page held when its press went out at once does not take another owner's role after the next break", async () => {
  byOther({ hidden: true })
  room = { ...room, roles: [...room.roles, role('green')] }
  await openOne()
  await elsewhere({ roles: [], hidden: false })
  slow = /^PUT /
  await nameKeyed('news')
  await press('channel-seers-everyone')
  await nameKeyed('third')
  lost = [/^PUT /, () => {
    lost = null
    return noLink()
  }]
  waits.splice(0, 1)[0]!.go()
  await pass(500)
  await elsewhere({ roles: ['blue'] })
  await press('channel-role-green')
  await saveKey()
  lost = [/^PUT /, noLink]
  for (const { go } of waits.splice(0)) go()
  await pass(500)
  lost = null
  await answerAll()
  assert.deepEqual(parts.at(-1), { add: ['green'], remove: [] })
})

test('everyone saved again after the question stays wanted when that save gets no answer and the page hears the role in doubt', async () => {
  await askedOverEveryone()
  await saveLost('roles', NO_ANSWER[0]![1])
  await elsewhere({ roles: ['red'], hidden: false })
  assert.deepEqual(lit('seers-everyone', 'role-red'), [true, false])
  puts.length = 0
  await nameAndSave('solo')
  assert.deepEqual([puts, has('channel-name'), lit('seers-everyone', 'role-red')], [['one "solo"'], true, [true, false]])
})

test('after the question in a channel another owner opened meanwhile the form follows that owner to the role in doubt, and a name saved alone sends only the name', async () => {
  byOther({ hidden: true })
  await openOne()
  await press('channel-role-red')
  await saveLost('roles', NO_ANSWER[0]![1])
  await elsewhere({ roles: [], hidden: false })
  await pickAndSave('channel-role-red')
  assert.deepEqual([has('channel-name'), lit('seers-everyone', 'role-red')], [true, [true, false]])
  await pass(500)
  await elsewhere({ roles: ['red'] })
  assert.deepEqual(lit('seers-everyone', 'role-red'), [false, true])
  puts.length = 0
  await nameAndSave('solo')
  assert.deepEqual([puts, has('channel-name')], [['one "solo"'], false])
})

test('a pick made after the question stays when the page hears the role in doubt', async () => {
  await askedOverEveryone()
  await press('channel-role-blue')
  await elsewhere({ roles: ['red'], hidden: false })
  assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), [false, false, true])
  await submit('channel-name')
  assert.deepEqual([puts, parts.at(-1)], [['one/roles ["blue"]'], { add: ['blue'], remove: ['red'] }])
})

test('a role ticked on and off after her everyone was heard leaves everyone lit, and nothing is asked', async () => {
  byOther({ hidden: true })
  await openOne()
  await press('channel-seers-everyone')
  await saveLost('roles', NO_ANSWER[0]![1])
  await elsewhere({ roles: [], hidden: false })
  await press('channel-role-red')
  await press('channel-role-red')
  puts.length = 0
  assert.deepEqual(lit('seers-everyone', 'role-red'), [true, false])
  await submit('channel-name')
  assert.deepEqual([puts, has('channel-name'), inWindow()], [[], false, ''])
})

const WHILE_HIDDEN = 'while her form still showed it hidden'
const AFTER_OPEN = 'after her form showed it open'
const everyoneIn = async (order: string) => {
  byOther({ hidden: true })
  await openOne()
  if (order === AFTER_OPEN) await elsewhere({ roles: [], hidden: false })
  await press('channel-seers-everyone')
  await elsewhere({ roles: ['blue'], hidden: false })
}

for (const order of [WHILE_HIDDEN, AFTER_OPEN])
  test(`everyone pressed in a hidden channel ${order} ${order === WHILE_HIDDEN ? 'is sent' : 'changes nothing and nothing is sent'} when another owner keeps it to a role before the save`, async () => {
    await everyoneIn(order)
    const isPick = order === WHILE_HIDDEN
    assert.deepEqual(lit('seers-everyone', 'role-blue'), [isPick, !isPick])
    await submit('channel-name')
    assert.deepEqual([puts, has('channel-name')], [isPick ? ['one/roles []'] : [], false])
  })

const openedByOther = async () => {
  byOther({ hidden: true })
  await openOne()
  await elsewhere({ roles: [], hidden: false })
}
const nameKeyed = async (name: string) => {
  type('channel-name', name)
  await saveKey()
  await pass(1000)
}
const rolePuts = () => puts.filter((put) => put.includes('/roles'))

for (const order of [WHILE_HIDDEN, AFTER_OPEN])
  test(`everyone pressed in a hidden channel ${order} ${order === WHILE_HIDDEN ? 'and stored beside a refused name is not sent again' : 'is not sent beside a refused name'} over a role another owner picks after it`, async () => {
    await everyoneIn(order)
    lost = REFUSES_NAME
    await nameKeyed('news')
    lost = null
    await elsewhere({ roles: ['blue'] })
    await nameKeyed('second')
    assert.deepEqual(rolePuts(), order === WHILE_HIDDEN ? ['one/roles []'] : [])
  })

for (const name of ['stored', 'refused'])
  test(`everyone pressed in a channel that is everyone's already and saved at once is not sent later over a role another owner picks after it, the name beside it ${name}`, async () => {
    await openedByOther()
    slow = /^PUT /
    type('channel-name', 'news')
    await saveKey()
    await press('channel-seers-everyone')
    type('channel-name', 'third')
    await saveKey()
    lost = [/^PUT /, () => {
      lost = name === 'refused' ? REFUSES_NAME : null
      throw new TypeError('Failed to fetch')
    }]
    await answerAll()
    lost = null
    await elsewhere({ roles: ['blue'] })
    await nameKeyed('second')
    assert.deepEqual(rolePuts(), [])
  })

for (const order of [WHILE_HIDDEN, AFTER_OPEN])
  test(`everyone pressed in a hidden channel ${order} ${order === WHILE_HIDDEN ? 'and heard as stored before its request breaks is not sent again' : 'is never sent'} over a role another owner picks after it`, async () => {
    await everyoneIn(order)
    slow = /^PUT /
    await saveKey()
    assert.equal(waits.length, order === WHILE_HIDDEN ? 1 : 0)
    await elsewhere({ roles: [] })
    breaksOnce()
    await answerAll()
    lost = null
    await elsewhere({ roles: ['blue'] })
    assert.deepEqual([rolePuts().length > 0, lit('seers-everyone', 'role-blue')], [order === WHILE_HIDDEN, [false, true]])
    puts.length = 0
    await nameKeyed('second')
    assert.deepEqual(rolePuts(), [])
  })

for (const [what, blueHeard, ends] of [
  ['and the save gets no answer', 'before', NO_ANSWER[1]![1]],
  ['and its connection breaks', 'before', null],
  ['and both saves get no answer', 'after', noLink]
] as const)
  for (const order of [WHILE_HIDDEN, AFTER_OPEN])
    test(`everyone pressed in a hidden channel ${order} ${order === WHILE_HIDDEN ? 'and heard as stored while its save is out is not sent again' : 'is never sent, also'} beside a name that waits, when another owner picks a role after it ${what}`, async () => {
      await everyoneIn(order)
      slow = /^PUT /
      await saveKey()
      if (blueHeard === 'before') {
        await elsewhere({ roles: [] })
        await elsewhere({ roles: ['red'] })
      }
      type('channel-name', 'news')
      await saveKey()
      if (ends === null) breaksOnce()
      else {
        const first = waits.splice(0, 1)[0]!
        lost = [/^PUT /, ends]
        first.go()
        await pass(1000)
        if (blueHeard === 'before') lost = null
      }
      await answerAll()
      lost = null
      if (blueHeard === 'after') {
        await elsewhere({ roles: [] })
        await elsewhere({ roles: ['red'] })
        await saveKey()
        await pass(1000)
      }
      assert.deepEqual([rolePuts().length, puts.at(-1), lit('seers-everyone', 'role-red')], [order === AFTER_OPEN ? 0 : blueHeard === 'after' ? 2 : 1, 'one "news"', [false, true]])
    })

for (const reopens of [false, true])
  test(`everyone that was on the page at a save is not sent again over another owner's role when a role is picked${reopens ? ' in the form opened again' : ''} and the connection breaks`, async () => {
    room = { ...room, roles: [...room.roles, role('green')] }
    await openedByOther()
    await press('channel-seers-everyone')
    slow = /^PUT /
    await nameKeyed('news')
    assert.equal(waits.length, 1)
    await elsewhere({ roles: ['blue'] })
    if (reopens) {
      await press('channel-cancel')
      await press('channel-open-one')
    }
    await press('channel-role-green')
    await saveKey()
    breaksOnce()
    await answerAll()
    await pass(1000)
    assert.deepEqual([rolePuts().length, parts.at(-1)], [1, { add: ['green'], remove: [] }])
  })

test('everyone that was on the page at a save is neither sent nor told again when a cooldown is saved after it and the connection breaks', async () => {
  await openedByOther()
  await press('channel-seers-everyone')
  slow = /^PUT /
  await nameKeyed('news')
  await elsewhere({ roles: ['blue'] })
  await press('channel-cooldown-30')
  await saveKey()
  breaksOnce()
  await answerAll()
  assert.deepEqual([rolePuts(), inWindow()], [[], ''])
})

for (const order of [WHILE_HIDDEN, AFTER_OPEN])
  test(`everyone pressed in a hidden channel ${order} ${order === WHILE_HIDDEN ? 'and then stored and shown is not told as not allowed when a name is saved after the power is gone' : 'changes nothing, and a save sends nothing and closes the form'}`, async () => {
    await everyoneIn(order)
    if (order === AFTER_OPEN) {
      assert.deepEqual(lit('seers-everyone', 'role-blue'), [false, true])
      await submit('channel-name')
      await pass(500)
      assert.deepEqual([puts, has('channel-name'), inWindow()], [[], false, ''])
      return
    }
    await saveLost('roles', NO_ANSWER[1]![1])
    await elsewhere({ roles: [] })
    await mayOrder(false)
    await nameAndSave('news')
    await pass(1000)
    assert.deepEqual([stage.shown, inWindow(), has('channel-name')], [[], '', false])
  })

const BEFORE_EVERYONE: [string, () => Promise<void>, boolean?][] = [
  ['a role saved without an answer', async () => {
    byOther({ hidden: true })
    await openOne()
    await press('channel-role-red')
    await saveLost('roles', NO_ANSWER[0]![1])
  }, true],
  ['a cooldown saved in the same form', async () => {
    byOther({ hidden: true })
    await openOne()
    await press('channel-cooldown-30')
    await saveKey()
    await pass(600)
  }],
  ['the channel hidden only while the form was open', async () => {
    await openOne()
    await elsewhere({ roles: [], hidden: true })
  }]
]
for (const [before, goes, isPick = false] of BEFORE_EVERYONE)
  test(`everyone pressed in a channel after her form heard another owner open it ${isPick ? 'is sent' : 'changes nothing and nothing is sent'} when that owner keeps it to a role before the save, after ${before}`, async () => {
    await goes()
    await elsewhere({ roles: [], hidden: false })
    await press('channel-seers-everyone')
    await elsewhere({ roles: ['blue'] })
    assert.deepEqual(lit('seers-everyone', 'role-blue'), [isPick, !isPick])
    puts.length = 0
    await submit('channel-name')
    assert.deepEqual([puts, has('channel-name')], [isPick ? ['one/roles []'] : [], false])
  })

for (const order of [WHILE_HIDDEN, AFTER_OPEN])
  test(`everyone pressed in a hidden channel ${order} while a cooldown is out ${order === WHILE_HIDDEN ? 'and left for a newer pick of another owner is not sent or told again once the form followed that owner' : 'changes nothing, and the form follows another owner'}`, async () => {
    byOther({ hidden: true })
    await openOne()
    if (order === AFTER_OPEN) await elsewhere({ roles: [], hidden: false })
    slow = /^PUT /
    await press('channel-cooldown-15')
    await saveKey()
    await press('channel-seers-everyone')
    await elsewhere({ roles: ['blue'], hidden: false })
    await saveKey()
    if (order === AFTER_OPEN) {
      await answerAll()
      assert.deepEqual([puts, lit('seers-everyone', 'role-blue'), inWindow()], [['one/cooldown 15'], [false, true], ''])
      return
    }
    lost = [/roles$/, () => {
      byOther({ roles: ['red'] })
      return saveLeft()
    }]
    await answerAll()
    lost = null
    assert.deepEqual([rolePuts(), lit('seers-everyone', 'role-red'), inWindow()], [['one/roles []'], [false, true], 'channel visibility not saved: changed somewhere else'])
    await elsewhere({ roles: [] })
    slow = /^PUT /
    type('channel-name', 'news')
    await saveKey()
    await press('channel-cooldown-30')
    await saveKey()
    await elsewhere({ roles: ['blue'] })
    puts.length = 0
    const told = stage.shown.length
    breaksOnce()
    await answerAll()
    assert.deepEqual([rolePuts(), stage.shown.length], [[], told])
  })

test('who sees a channel is sent as what was added and taken away', async () => {
  byOther({ roles: ['red'] })
  await openOne()
  await elsewhere({ roles: ['red', 'blue'] })
  await press('channel-role-red')
  await submit('channel-name')
  await press('channel-open-one')
  assert.deepEqual(lit('role-red', 'role-blue'), [false, true])
  await press('channel-role-red')
  await press('channel-role-blue')
  await saveKey()
  await press('channel-seers-everyone')
  await submit('channel-name')
  assert.deepEqual([seers, parts], [[['blue'], ['red'], []], [{ add: [], remove: ['red'] }, { add: ['red'], remove: ['blue'] }, undefined]])
})

test('who sees a channel is sent against every save that was not answered', async () => {
  byOther({ roles: ['red'] })
  await openOne()
  await press('channel-seers-everyone')
  await saveLost('roles', NO_ANSWER[0]![1])
  await press('channel-role-red')
  await saveLost('roles', NO_ANSWER[0]![1])
  await press('channel-role-red')
  await press('channel-role-blue')
  lost = null
  await submit('channel-name')
  assert.deepEqual([seers, parts], [[['blue']], [{ add: ['blue'], remove: ['red'] }]])
})

for (const old of [false, true])
  for (const first of ['answer', 'news'])
    test(`a new channel opens its form${old ? ' with an older server' : ''}, the ${first} first`, async () => {
      older = old
      await inChannels()
      if (first === 'news') slow = /^POST /
      await press('manage-channel-add')
      heard({ what: 'channel', channel: toldChannel('new-channel') })
      await settle()
      if (first === 'news') await land()
      assert.equal(propsAt('channel-name').value, 'new-channel')
      await press('channel-role-red')
      await submit('channel-name')
      assert.deepEqual([seers, meantFor, has('channel-name')], [[['red']], uidOf('new-channel'), false])
    })

test('the form of a new channel closes when another one takes its name', async () => {
  older = true
  await inChannels()
  await press('manage-channel-add')
  heard({ what: 'channel', channel: toldChannel('new-channel') })
  await settle()
  assert.equal(has('channel-name'), true)
  heard({ what: 'unchannel', channel: 'new-channel', uid: uidOf('new-channel') })
  heard({ what: 'channel', channel: toldChannel('new-channel', { uid: 'other' }) })
  await settle()
  assert.equal(has('channel-name'), false)
})

test('a new channel that was changed elsewhere before its first save keeps that change', async () => {
  await inChannels()
  await press('manage-channel-add')
  heard({ what: 'channel', channel: toldChannel('new-channel') })
  await settle()
  room = { ...room, channels: [...room.channels, channelOf('new-channel', { uid: uidOf('new-channel'), cooldown: 60 })], roles: [{ ...role('red'), channels: ['new-channel'] as never }, role('blue')] }
  heard({ what: 'seers' })
  await pass(300)
  type('channel-name', 'solo')
  await submit('channel-name')
  assert.deepEqual(puts, ['new-channel "solo"'])
})

test('a choice in the channel form is sent once, also when a save fails or is slow', async () => {
  byOther({ hidden: true })
  await openOne()
  await press('channel-role-red')
  await press('channel-role-red')
  assert.deepEqual([lit('seers-everyone'), keys.save!.dirty], [[false], false])
  await press('channel-seers-everyone')
  assert.deepEqual([lit('seers-everyone'), keys.save!.dirty], [[true], true])
  refused = /\/roles$/
  await saveKey()
  assert.deepEqual([lit('seers-everyone'), keys.save!.dirty], [[true], true])
  refused = null
  await saveKey()
  await elsewhere({ hidden: true })
  assert.deepEqual([lit('seers-everyone'), keys.save!.dirty], [[false], false])
  await press('channel-cooldown-15')
  slow = /\/cooldown$/
  await saveKey()
  await press('channel-seers-everyone')
  await land()
  assert.deepEqual([lit('seers-everyone'), keys.save!.dirty], [[true], true])
  await submit('channel-name')
  assert.deepEqual(puts, ['one/roles []', 'one/roles []', 'one/cooldown 15', 'one/roles []'])
})

test('a channel form that is cancelled starts from the channel as it is now', async () => {
  await openOne()
  await press('channel-role-blue')
  await elsewhere({ roles: ['red'], cooldown: 60 })
  await press('channel-cancel')
  await press('channel-open-one')
  assert.deepEqual([lit('role-red', 'role-blue', 'cooldown-60'), keys.save!.dirty], [[true, false, true], false])
  await press('channel-seers-everyone')
  await submit('channel-name')
  assert.deepEqual(puts, ['one/roles []'])
})

test('a channel that is deleted and made again under its name closes the form of the old one', async () => {
  await openOne()
  await press('channel-role-red')
  room = { ...room, channels: [channelOf('general'), channelOf('two'), channelOf('one', { uid: 'three' })] }
  heard({ what: 'unchannel', channel: 'one', uid: 'one' })
  heard({ what: 'channel', channel: channelOf('one', { uid: 'three' }) })
  await pass(300)
  assert.equal(has('channel-name'), false)
  assert.deepEqual(puts, [])
})

test('a channel saved with the keys and not touched meanwhile is saved', async () => {
  await openOne()
  await press('channel-cooldown-15')
  type('channel-name', 'renamed')
  slow = /\/channels\/one$/
  await saveKey()
  assert.equal(keys.save!.dirty, true)
  await land()
  assert.deepEqual([propsAt('channel-name').value, propsAt('channel-cooldown-15')['aria-pressed'], keys.save!.dirty], ['renamed', true, false])
})

for (const [early, plain] of [[false, false], [true, false], [false, true]])
  test(`typing on while a channel is renamed keeps the words and the caret${early ? ', also when the rename is heard first' : plain ? ', also from an api without channel ids' : ''}`, async (t) => {
    if (plain) room = { ...room, channels: room.channels.map((one) => ({ ...one, uid: undefined as never })) }
    const was = { HTMLElement: globalThis.HTMLElement, HTMLInputElement: globalThis.HTMLInputElement, getElementById: document.getElementById, activeElement: document.activeElement }
    t.after(() => {
      Object.assign(globalThis, { HTMLElement: was.HTMLElement, HTMLInputElement: was.HTMLInputElement })
      Object.assign(document, { getElementById: was.getElementById, activeElement: was.activeElement })
    })
    class AnyNode {
      static [Symbol.hasInstance](node: Node) {
        return !!node?.nodeName
      }
    }
    Object.assign(globalThis, { HTMLElement: AnyNode, HTMLInputElement: AnyNode })
    const placed: unknown[] = []
    Object.assign(document, { getElementById: (id: string) => find(id) && Object.assign(find(id)!, { focus: () => undefined, setSelectionRange: (...range: number[]) => placed.push([id, ...range]) }) })
    const caret = (n: number) => Object.assign(document, { activeElement: Object.assign(find('channel-name')!, { id: 'channel-name', selectionStart: n, selectionEnd: n }) })

    await openOne()
    caret(7)
    type('channel-name', 'renamed')
    slow = /\/channels\/one$/
    await saveKey()
    caret(3)
    type('channel-name', 'renxamed')
    if (early) {
      heard({ what: 'channel_renamed', channel: 'one', name: 'renamed', uid: 'one' })
      await settle()
      assert.equal(propsAt('channel-name').value, 'renxamed')
    }
    placed.length = 0
    await land()
    assert.deepEqual([propsAt('channel-name').value, keys.save!.dirty, placed], ['renxamed', true, plain ? [['channel-name', 3, 3]] : []])
  })

const become = async (who: string | null) => {
  flushSync(() => store.set(auth.meAtom, who))
  await pass(500)
}
const joinLate = async () => {
  await arrive('/groups')
  slow = /^POST /
  await press('featured-join')
}
const joinHere = async () => {
  room = { ...room, mine: false, owner: false }
  await arrive('/groups/slop')
  slow = /^POST /
  await press('group-join')
}
const joinByCode = async () => {
  await arrive('/join/code')
  slow = /^POST /
  await press('join-go')
}
const leaveLate = async () => {
  await askToLeave(3)
  say('room-leave-confirm')
  await settle()
}
const LATE: [string, () => Promise<void>][] = [
  ['groups-join-error: not joined: broke', joinLate],
  ['group-action-error: not joined: broke', joinHere],
  ['join-error-dialog: broke', joinByCode],
  ['groups-join-error: not made: broke', async () => (await makeLate(), await shutOne(SHUT.make))],
  ['group-action-error: not added: broke', async () => (await addLate(), await shutOne(SHUT.channel))],
  ['group-action-error: not saved: broke', async () => (await editLate(), await shutOne(SHUT.edit))],
  ...WORKS.map(([words, ask, work]): [string, () => Promise<void>] => [`group-action-error: ${words}`, async () => ((slow = ask), await work(), await shut())])
]

for (const [i, [words, start]] of LATE.entries())
  test(`late ${i}, "${words}" is for the account that pressed`, async () => {
    for (const [who, before, after] of [
      ['ann', [words], [words]],
      ['bob', [], []],
      [null, [], []]
    ] as const) {
      await start()
      await become(who)
      await fails()
      assert.deepEqual(stage.shown, before)
      await pass(1000)
      assert.deepEqual(stage.shown, after)
      if (who === 'ann') {
        await become('bob')
        assert.deepEqual(stage.shown, [], 'what one account was told is not left for the next')
      }
      leave()
      store.set(auth.meAtom, 'ann')
    }
  })

for (const [i, [start, group]] of [
  [joinLate, 'open'],
  [joinHere, 'slop'],
  [joinByCode, 'club']
].entries() as Iterable<[number, [() => Promise<void>, string]]>)
  test(`join ${i}, a network that is banned is told to the account that pressed`, async () => {
    refusal = { error: 'banned', code: 'ip_banned' }
    for (const who of ['ann', 'bob', null]) {
      await start()
      await become(who)
      await fails()
      assert.deepEqual([store.get(ipBannedAtom), stage.shown], [who === 'ann' ? group : null, []])
      await become('cat')
      assert.equal(store.get(ipBannedAtom), null)
      leave()
      store.set(auth.meAtom, 'ann')
    }
  })

test('a leave that is refused late says nothing to the next account', async () => {
  for (const who of ['bob', null]) {
    await leaveLate()
    await become(who)
    await fails()
    assert.deepEqual(stage.shown, [])
    leave()
    store.set(auth.meAtom, 'ann')
  }
})

const cancelHere = async () => {
  room = { ...room, mine: false, owner: false, join: { pending: true } } as never
  await arrive('/groups/slop')
  slow = /^DELETE /
  await press('group-join-cancel')
}
const askHere = async () => {
  room = { ...room, mine: false, owner: false, join: { pending: false } } as never
  await arrive('/groups/slop')
  slow = /^POST /
  await press('group-join')
}
const MEMBERSHIP = [
  ['join', joinHere, () => press('group-join'), /^POST .*\/slop\/join$/, 'join group', 'join', { mine: true }],
  ['ask to join', askHere, () => press('group-join'), /^POST .*\/slop\/join$/, 'ask to join', 'ask to join', { join: { pending: true } }],
  ['cancel an ask', cancelHere, () => press('group-join-cancel'), /^DELETE .*\/join-requests\/mine$/, 'cancel ask', 'cancel ask', { join: { pending: false } }],
  ['leave', leaveLate, async () => {
    await press('room-leave')
    say('room-leave-confirm')
    await settle()
  }, /^POST .*\/slop\/leave$/, 'leave group', 'leave', { mine: false }]
] as const
const inQuestion = (what: string) => (what === 'leave' ? 'room-leave-confirm' : 'group-action-error')

for (const [what, start, again, ask, words, away, after] of MEMBERSHIP) {
  const told = (id = inQuestion(what)) => [`${id}: ${words}: no answer`]

  test(`${what}: given up after 20 seconds and told`, async () => {
    await start()
    await pass(19_000)
    assert.deepEqual([waits.length, stage.shown], [1, []])
    await pass(2_000)
    assert.deepEqual([sentTo(ask), stage.shown], [1, told()])
  })

  test(`${what}: no answer but done is shown and says nothing`, async () => {
    await start()
    room = { ...room, ...after } as never
    await givesUp(ask)
    assert.deepEqual([sentTo(ask), stage.shown], [1, []])
    assert.deepEqual([has('room-leave'), has('group-join'), has('group-join-pending')], [what === 'join', what === 'cancel an ask' || what === 'leave', what === 'ask to join'])
  })

  test(`${what}: pressed again after the page was left and opened is sent once and told once`, async () => {
    await start()
    await move('/home')
    await move('/groups/slop')
    await again()
    assert.equal(sentTo(ask), 1)
    await givesUp(ask)
    assert.deepEqual(stage.shown, told())
  })

  test(`${what}: no answer after the page was left is told by name, and never to the next account`, async () => {
    for (const next of ['ann', 'eve']) {
      store.set(auth.meAtom, 'ann')
      await start()
      await move('/home')
      store.set(auth.meAtom, next)
      await givesUp(ask)
      assert.deepEqual(stage.shown, next === 'ann' ? told('group-action-error') : [])
      if (next === 'ann') assert.deepEqual([notice.group, notice.lead], ['slop', away])
      leave()
      room = roomOf('slop')
    }
  })
}

for (const [how, end, read, words] of [
  ['no answer and the group cannot be read', null, false, 'leave group: no answer'],
  ['a broken server and the group cannot be read', () => says(500, { error: 'broke' }), false, 'leave group: broke'],
  ['a broken server and not done', () => says(500, { error: 'broke' }), true, 'broke'],
  ['a refusal', () => says(403, { error: 'broke' }), true, 'broke']
] as const)
  test(`leave, its question still open, ${how}: told over the question`, async () => {
    await askToLeave(3)
    slow = null
    lost = [/\/leave$/, end ?? (() => { throw new DOMException('The operation timed out.', 'TimeoutError') })]
    const { answer } = stage
    if (!read) stage.answer = (path) => (path === '/api/groups/slop' ? says(500, { error: 'broke' }) : answer(path))
    try {
      say('room-leave-confirm')
      await pass(500)
      assert.deepEqual(stage.shown, [`room-leave-confirm: ${words}`])
    } finally {
      stage.answer = answer
    }
  })

const JOIN_OPEN = /^POST .*\/open\/join$/
for (const [what, inside, after, words] of [
  ['done', { mine: true }, '/groups/open', []],
  ['not done', { mine: false }, '/groups', ['open']]
] as const)
  test(`the featured group: no answer and ${what}: sent once, given up after 20 seconds`, async () => {
    room = { ...room, ...inside }
    await joinLate()
    await pass(19_000)
    assert.deepEqual([waits.length, store.get(waitingAtom), at], [1, [], '/groups'])
    await pass(2_000)
    assert.deepEqual([sentTo(JOIN_OPEN), store.get(waitingAtom).map((one) => one.group), stage.shown, at], [1, words, [], after])
    if (after === '/groups') assert.equal(propsAt('featured-join').disabled, false)
  })

test('the featured group: no answer after the page was left is told by name, and never to the next account', async () => {
  room = { ...room, mine: false }
  for (const next of ['ann', 'eve']) {
    store.set(auth.meAtom, 'ann')
    await joinLate()
    await move('/home')
    store.set(auth.meAtom, next)
    await givesUp(JOIN_OPEN)
    assert.deepEqual(stage.shown, next === 'ann' ? ['group-action-error: join group: no answer'] : [])
    if (next === 'ann') assert.deepEqual([notice.group, notice.lead], ['open', 'join'])
    leave()
  }
})

for (const [what, start, ask, after, group] of [
  ['the featured group', joinLate, JOIN_OPEN, 'join', 'open'],
  ['the page of the group', joinHere, /^POST .*\/slop\/join$/, 'join', 'slop'],
  ['an invite link', joinByCode, /^POST .*\/join\/code$/, 'ask to join', 'club']
] as const)
  test(`${what}: no answer and the group cannot be read is told without a verdict`, async () => {
    await start()
    const { answer } = stage
    stage.answer = (path) => (path === `/api/groups/${group}` ? says(500, { error: 'broke' }) : answer(path))
    try {
      await givesUp(ask)
      assert.deepEqual(store.get(waitingAtom).map((one) => 'unsaved' in one && [one.group, refusalWords(one.unsaved, true).lead, one.unsaved.whys]), [[group, after, ['no answer']]])
    } finally {
      stage.answer = answer
    }
  })

const JOIN_CODE = /^POST .*\/join\/code$/
const INVITED = { mine: false, shield: null, public: false }
for (const [what, inside, end] of [
  ['in the group', { mine: true }, [[], [], '/groups/club', false]],
  ['with the ask in', { ...INVITED, join: { pending: true } }, [[], [], '/join/code', true]],
  ['not in', { ...INVITED, join: { pending: false } }, [['club'], [], '/join/code', false]],
  ['and the group cannot be read', null, [['club'], [], '/join/code', false]]
] as const)
  test(`an invite link: no answer, ${what}: sent once, given up after 20 seconds`, async () => {
    room = { ...room, ...inside } as never
    await joinByCode()
    if (!inside) lost = [/^GET .*\/club$/, () => says(500, { error: 'broke' })]
    await pass(19_000)
    assert.deepEqual([waits.length, store.get(waitingAtom), stage.shown, at], [1, [], [], '/join/code'])
    await pass(2_000)
    assert.deepEqual([store.get(waitingAtom).map((one) => one.group), stage.shown, at, has('join-sent')], end)
    if (!end[3] && at === '/join/code') assert.equal(propsAt('join-go').disabled, false)
    assert.equal(sentTo(JOIN_CODE), 1)
  })

test('an invite link: no answer after the page was left is told by name, and never to the next account', async () => {
  room = { ...room, ...INVITED, join: { pending: false } } as never
  for (const next of ['ann', 'eve']) {
    store.set(auth.meAtom, 'ann')
    await joinByCode()
    await move('/home')
    store.set(auth.meAtom, next)
    await givesUp(JOIN_CODE)
    assert.deepEqual(stage.shown, next === 'ann' ? ['group-action-error: ask to join: no answer'] : [])
    if (next === 'ann') assert.deepEqual([notice.group, notice.lead], ['club', 'ask to join'])
    leave()
  }
})

test('an invite link: the button is free for the next account while the press of the last one is out', async () => {
  await joinByCode()
  await become('eve')
  assert.equal(propsAt('join-go').disabled, false)
})

const LEAVE_SLOP = /^POST .*\/slop\/leave$/
for (const [how, answer, inside, status, told] of [
  ['refused', () => says(403, { error: 'broke' }), true, 'not left: broke', 0],
  ['broken and not done', () => says(500, { error: 'broke' }), true, 'not left: broke', 0],
  ['without an answer and not done', () => { throw new DOMException('The operation timed out.', 'TimeoutError') }, true, '', 1],
  ['without an answer and done', () => { throw new DOMException('The operation timed out.', 'TimeoutError') }, false, '', 0]
] as const)
  test(`a leave in the groups tab, ${how}: told in one place at most`, async () => {
    room = { ...room, mine: inside }
    lost = [LEAVE_SLOP, answer]
    const left = servers.leaveGroup('slop')
    await pass(500)
    assert.deepEqual([await left, store.get(servers.groupsStatusAtom).replace(/^not loaded.*/, ''), store.get(waitingAtom).length, store.get(servers.groupsBusyAtom)], [!inside, status, told, false])
  })

test('a leave in the groups tab, broken and the group cannot be read: told once, without a verdict', async () => {
  const { answer } = stage
  stage.answer = () => says(500, { error: 'broke' })
  try {
    const left = servers.leaveGroup('slop')
    await pass(500)
    assert.deepEqual([await left, store.get(servers.groupsStatusAtom)], [false, ''])
    assert.deepEqual(store.get(waitingAtom).map((one) => 'unsaved' in one && refusalWords(one.unsaved, true)), [{ text: 'leave group: broke', lead: 'leave' }])
  } finally {
    stage.answer = answer
  }
})

test('the last member who leaves without an answer goes to the groups once the group is gone', async () => {
  await lastLeaves()
  lost = [/\/leave$/, () => { throw new DOMException('The operation timed out.', 'TimeoutError') }]
  const { answer } = stage
  stage.answer = (path) => (path === '/api/groups/slop' ? says(404, { error: 'no such group' }) : answer(path))
  try {
    await land()
    assert.deepEqual([at, stage.shown], ['/groups', []])
  } finally {
    stage.answer = answer
  }
})

test('a new group made after the account left opens nothing', async () => {
  await arrive('/groups')
  await press('groups-empty-create')
  picks['groups-make-icon-pick']!(new File(['x'], 'a.png', { type: 'image/png' }))
  await fillGroup()
  await become('bob')
  await land()
  assert.deepEqual([uploads.length, stage.shown, at], [0, [], '/groups'])
})

for (const who of ['bob', null])
  test(`a picture of the group page that fails late says nothing to ${who ?? 'nobody'}`, async () => {
    await arrive('/groups/slop')
    picks['group-icon-pick']!(new File(['x'], 'a.png', { type: 'image/png' }))
    await settle()
    assert.equal(uploads.length, 1)
    await become(who)
    Object.assign(uploads[0]!, { status: 400, responseText: '{"error":"broke"}' }).onload!()
    await pass(500)
    assert.deepEqual(stage.shown, [])
  })

type Drawn = { child: Drawn | null; sibling: Drawn | null; memoizedProps: unknown }
const wordsOf = (channel: string) => {
  let top = own(find('group-manage')!, '__reactFiber$') as Fiber
  while (top.return) top = top.return
  const words: string[] = []
  const walk = (one: Drawn | null, inside: boolean) => {
    for (; one; one = one.sibling) {
      const props = one.memoizedProps as Props | string | null
      const here = inside || (typeof props === 'object' && props?.['data-channel' as never] === channel)
      const text = typeof props === 'string' ? props : props?.children
      if (here && typeof text === 'string') words.push(text)
      walk(one.child, here)
    }
  }
  walk((top.stateNode as unknown as { current: Drawn }).current, false)
  return words
}
const seenAs = (channel: string) => wordsOf(channel).find((word) => ['everyone', 'hidden', '1 role', '2 roles'].includes(word))
const pressed = (id: string) => propsAt(id)['aria-pressed' as never] as unknown as boolean

test('manage says hidden for a channel whose last role was deleted, and everyone only when it is picked', async () => {
  room = { ...room, roles: [{ ...role('red'), channels: ['one', 'two'] as never }, { ...role('blue'), channels: ['two'] as never }] }
  await manage('/groups/slop', 'channels')
  assert.deepEqual(['general', 'one', 'two'].map(seenAs), ['everyone', '1 role', '2 roles'])

  room = { ...room, channels: room.channels.map((one) => (one.name === 'one' ? { ...one, hidden: true } : one)), roles: [{ ...role('blue'), channels: ['two'] as never }] }
  heard({ what: 'unrole', id: 'red', channels_changed: true })
  assert.deepEqual(['general', 'one', 'two'].map(seenAs), ['everyone', 'hidden', '1 role'])
  await pass(500)
  assert.deepEqual(['general', 'one', 'two'].map(seenAs), ['everyone', 'hidden', '1 role'])

  await press('channel-open-one')
  assert.deepEqual([seenAs('one'), pressed('channel-seers-everyone'), pressed('channel-role-blue')], ['hidden', false, false])
  await press('channel-role-blue')
  assert.deepEqual([seenAs('one'), pressed('channel-seers-everyone'), pressed('channel-role-blue')], ['1 role', false, true])
  await press('channel-role-blue')
  assert.deepEqual([seenAs('one'), pressed('channel-seers-everyone')], ['hidden', false])
  await submit('channel-name')
  assert.deepEqual(seers, [])

  await press('channel-open-one')
  await press('channel-seers-everyone')
  assert.deepEqual([seenAs('one'), pressed('channel-seers-everyone')], ['everyone', true])
  await submit('channel-name')
  assert.deepEqual([seers, seenAs('one')], [[[]], 'everyone'])
})

test('a hidden channel given a role in manage is that role\'s', async () => {
  room = { ...room, channels: room.channels.map((one) => (one.name === 'one' ? { ...one, hidden: true } : one)) }
  await manage('/groups/slop', 'channels')
  assert.deepEqual(seenAs('one'), 'hidden')
  await press('channel-open-one')
  await press('channel-role-blue')
  await submit('channel-name')
  assert.deepEqual([seers, seenAs('one')], [[['blue']], '1 role'])
})

const deleteChannel = async () => {
  await manage('/groups/slop/one', 'channels')
  await press('channel-open-one')
  await press('channel-delete')
  slow = /^DELETE /
  say('manage-channel-delete-one')
  await settle()
}
const deleteGroup = async () => {
  await manage('/groups/slop', 'channels')
  await press('room-delete-ask')
  slow = /^DELETE /
  say('room-delete')
  await settle()
}
for (const [what, start, from, to] of [
  ['joining the featured group', joinLate, '/groups', '/groups/open'],
  ['joining by address', joinByCode, '/join/code', '/groups/club'],
  ['leaving as the last one', lastLeaves, '/groups/slop', '/groups'],
  ['deleting the group', deleteGroup, '/groups/slop', '/groups'],
  ['deleting the open channel', deleteChannel, '/groups/slop/one', '/groups/slop']
] as const)
  test(`${what} moves the page only for the account that pressed`, async () => {
    for (const who of ['ann', 'anna', 'bob', null]) {
      room = roomOf('slop')
      await start()
      myName = who === 'anna' ? 'anna' : 'ann'
      if (who === 'anna') flushSync(() => void auth.nameChanged('anna'))
      else await become(who)
      await pass(500)
      const held = waits
      waits = []
      slow = null
      for (const one of held) one.go()
      await pass(500)
      assert.equal(at, who?.startsWith('ann') ? to : from, `for ${who}`)
      leave()
      myName = 'ann'
      store.set(auth.meAtom, 'ann')
    }
  })

test('a channel save of several parts sends nothing more once the account has changed', async () => {
  for (const [who, renames] of [['ann', true], ['bob', false]] as const) {
    await inChannels()
    await press('channel-open-one')
    type('channel-name', 'uno')
    await press('channel-cooldown-15')
    slow = /\/cooldown$/
    await submit('channel-name')
    await become(who)
    said.length = 0
    await land()
    assert.equal(said.some((one) => /^P\w+ .*\/channels\/one$/.test(one)), renames)
    leave()
    store.set(auth.meAtom, 'ann')
  }
})

type RoleBy = { name?: string; color?: string; cooldown?: number; perms?: Partial<typeof PERMS> }
const roleBy = async ({ perms, ...part }: RoleBy) => {
  room = { ...room, roles: room.roles.map((one) => (one.id === 'red' ? { ...one, ...part, perms: { ...one.perms, ...perms } } : one)) }
  heard({ what: 'role', role: room.roles.find((one) => one.id === 'red'), channels_changed: false })
  await settle()
}
const openRole = async () => {
  await inRoles()
  await press('role-row-red')
}
const litRole = (...ids: string[]) => ids.map((id) => propsAt(`role-${id}`)['aria-pressed'] as unknown as boolean)
const ROLE_MINE: [string, () => unknown, object][] = [
  ['name', () => type('role-name', ' crew '), { name: 'crew' }],
  ['color', () => type('role-color', '#123456'), { color: '#123456' }],
  ['cooldown', () => press('role-cooldown-15'), { cooldown: 15 }],
  ['power', () => press('role-perm-ban'), { perms: { ban: false } }]
]
const ROLE_THEIRS: RoleBy = { name: 'theirs', color: '#abcdef', cooldown: 60, perms: { kick: false } }
const without = (field: string): RoleBy => Object.fromEntries(Object.entries(ROLE_THEIRS).filter(([key]) => key !== field))

for (const [field, change, sent] of ROLE_MINE)
  for (const first of [true, false])
    test(`saving a role sends only the ${field} you changed, ${first ? 'before' : 'after'} a change elsewhere`, async () => {
      await openRole()
      if (first) await change()
      await roleBy(without(field))
      if (!first) await change()
      assert.equal(keys.save!.dirty, true)
      await submit('role-name')
      await pass(300)
      assert.deepEqual([roleSaves, has('role-name')], [[['PATCH', sent]], false])
    })

test('an open role shows what was changed elsewhere, and has nothing to save', async () => {
  await openRole()
  await roleBy(ROLE_THEIRS)
  assert.deepEqual([propsAt('role-name').value, propsAt('role-color').value, litRole('perm-kick', 'perm-ban', 'cooldown-60')], ['theirs', '#abcdef', [false, true, true]])
  assert.equal(keys.save!.dirty, false)
  await submit('role-name')
  await pass(300)
  assert.deepEqual([roleSaves, has('role-name')], [[], false])
})

test('a role choice taken back is not a change', async () => {
  await openRole()
  await press('role-perm-kick')
  await press('role-perm-kick')
  await press('role-cooldown-15')
  await press('role-cooldown-0')
  type('role-name', 'redd')
  type('role-name', 'red')
  await roleBy(ROLE_THEIRS)
  assert.deepEqual([keys.save!.dirty, litRole('perm-kick', 'cooldown-60')], [false, [false, true]])
  await submit('role-name')
  assert.deepEqual(roleSaves, [])
})

test('a power pressed after it was changed elsewhere is sent', async () => {
  await openRole()
  await roleBy({ perms: { kick: false } })
  await press('role-perm-kick')
  await submit('role-name')
  assert.deepEqual(roleSaves, [['PATCH', { perms: { kick: true } }]])
})

test('an older server gets the whole role as it is now', async () => {
  older = true
  room = { ...room, roles: [{ ...role('red'), channels: ['one'] as never }, role('blue')] }
  await openRole()
  await roleBy({ cooldown: 60, perms: { kick: false } })
  type('role-name', 'crew')
  await submit('role-name')
  await pass(300)
  assert.deepEqual([roleSaves, has('role-name')], [[['PUT', { name: 'crew', color: '#5865f2', perms: { ...PERMS, kick: false }, channels: ['one'], cooldown: 60 }]], false])
})

test('every save of a role that stays open sends only what changed since the one before', async () => {
  await openRole()
  type('role-name', 'crew ')
  await press('role-perm-kick')
  slow = /\/roles\/red$/
  await saveKey()
  await press('role-perm-kick')
  await press('role-cooldown-15')
  await saveKey()
  await land()
  assert.deepEqual([propsAt('role-name').value, litRole('perm-kick', 'cooldown-15'), keys.save!.dirty], ['crew ', [true, true], false])
  await roleBy({ name: 'crew', cooldown: 60 })
  await submit('role-name')
  assert.deepEqual(roleSaves, [
    ['PATCH', { name: 'crew', perms: { kick: false } }],
    ['PATCH', { perms: { kick: true }, cooldown: 15 }]
  ])
})

const ROLE_BACK: [string, () => unknown, object, () => unknown, object, RoleBy][] = [
  ['name', () => type('role-name', 'crew'), { name: 'crew' }, () => type('role-name', 'red'), { name: 'red' }, { name: 'theirs' }],
  ['cooldown', () => press('role-cooldown-15'), { cooldown: 15 }, () => press('role-cooldown-0'), { cooldown: 0 }, { cooldown: 60 }],
  ['power', () => press('role-perm-kick'), { perms: { kick: false } }, () => press('role-perm-kick'), { perms: { kick: true } }, {}]
]

for (const [field, change, arrived, back, again, theirs] of ROLE_BACK) {
  for (const [how, answer] of NO_ANSWER)
    for (const heardAt of ['before', 'after', 'never'])
      test(`role ${field}: taken back after ${how} is sent, the change is heard ${heardAt}`, async () => {
        await openRole()
        await change()
        lost = [/\/roles\/red$/, answer]
        await submit('role-name')
        lost = null
        assert.equal(has('role-name'), true)
        if (heardAt === 'before') await roleBy(arrived)
        await back()
        if (heardAt === 'after') await roleBy(arrived)
        assert.equal(keys.save!.dirty, true)
        await submit('role-name')
        await pass(300)
        assert.deepEqual([roleSaves, has('role-name')], [[['PATCH', again]], false])
      })

  test(`role ${field}: taken back after a clear refusal is not sent`, async () => {
    await openRole()
    await change()
    refused = /\/roles\/red$/
    await submit('role-name')
    refused = null
    assert.equal(keys.save!.dirty, true)
    await back()
    assert.equal(keys.save!.dirty, false)
    await submit('role-name')
    assert.deepEqual(roleSaves, [])
  })

  if (Object.keys(theirs).length > 0)
    test(`role ${field}: taken back after a save that did not arrive leaves what another owner changed`, async () => {
      await openRole()
      await change()
      lost = [/\/roles\/red$/, NO_ANSWER[0]![1]]
      await submit('role-name')
      lost = null
      await back()
      await roleBy(theirs)
      assert.equal(keys.save!.dirty, false)
      await submit('role-name')
      assert.deepEqual(roleSaves, [])
    })
}

const focus = (id: string) => flushSync(() => propsAt(id).onFocus?.(EVENT))
const blur = (id: string) => flushSync(() => propsAt(id).onBlur?.(EVENT))
const shows = (id: string) => String(propsAt(id).value)
const inAbout = () => manage('/groups/slop', 'about')
const FREE: [string, string, RegExp, string, string, (words: string) => void][] = [
  ['about', 'group-about', /\/slop\/about$/, 'about', '', (about) => heard({ what: 'about', about })],
  ['tab title', 'group-tab-title', /\/tab-title$/, 'tab-title', '', (tab_title) => heard({ what: 'tab_title', tab_title })],
  ['owner role', 'owner-role-name', /\/owner-role$/, 'owner-role', 'owner', (name) => heard({ what: 'owner_role', name })]
]
const openField = async (id: string) => {
  if (id === 'owner-role-name') {
    await inRoles()
    await press('role-row-owner')
  } else await inAbout()
  focus(id)
}

for (const [what, id, path, sent, , news] of FREE) {
  for (const early of [false, true])
    test(`${what}: what is typed while it is saved stays and is saved by the next save${early ? ', the news before the answer' : ''}`, async () => {
      await openField(id)
      type(id, 'two')
      slow = path
      await submit(id)
      type(id, 'two m')
      if (early) news('two')
      assert.equal(shows(id), 'two m')
      type(id, 'two more ')
      await land()
      if (!early) news('two')
      assert.deepEqual([shows(id), fieldSaves], ['two more ', [`${sent}: two`]])
      await submit(id)
      await pass(100)
      assert.deepEqual(fieldSaves, [`${sent}: two`, `${sent}: two more`])
    })

  test(`${what}: a save asked for while one is out waits, and the last words win`, async () => {
    await openField(id)
    type(id, 'two')
    slow = path
    await submit(id)
    type(id, 'three')
    await submit(id)
    type(id, 'four')
    await submit(id)
    assert.deepEqual([waits.length, fieldSaves], [1, []])
    await land()
    assert.deepEqual(fieldSaves, [`${sent}: two`, `${sent}: four`])
  })

  test(`${what}: a second save of the same words is not sent`, async () => {
    await openField(id)
    type(id, 'two')
    slow = path
    await submit(id)
    await submit(id)
    await land()
    assert.deepEqual(fieldSaves, [`${sent}: two`])
  })

  test(`${what}: a refused save is told and what is typed since stays`, async () => {
    await openField(id)
    type(id, 'two')
    refused = path
    slow = path
    await submit(id)
    type(id, 'two more')
    await land()
    assert.deepEqual([shows(id), inManage()], ['two more', 'broke'])
    refused = null
    await submit(id)
    await pass(100)
    assert.deepEqual([fieldSaves, inManage()], [[`${sent}: two more`], ''])
  })

  test(`${what}: a refused save with a newer one waiting sends the newer one and tells nothing`, async () => {
    await openField(id)
    type(id, 'two')
    lost = [path, () => says(400, { error: 'broke' })]
    slow = path
    await submit(id)
    type(id, 'three')
    await submit(id)
    const answers = lost
    lost = [path, () => ((lost = null), answers[1]())]
    await land()
    assert.deepEqual([fieldSaves, inManage()], [[`${sent}: three`], ''])
  })
}

for (const [what, id, path, sent, before, news] of FREE.slice(0, 2)) {
  test(`${what}: somebody else's change leaves what is typed, and shows once the field is left unchanged`, async () => {
    await openField(id)
    type(id, 'mine')
    news('theirs')
    assert.equal(shows(id), 'mine')
    type(id, before)
    assert.equal(shows(id), before)
    blur(id)
    assert.equal(shows(id), 'theirs')
    focus(id)
    type(id, 'theirs and mine')
    await submit(id)
    await pass(100)
    assert.deepEqual(fieldSaves, [`${sent}: theirs and mine`])
  })

  test(`${what}: an answer after somebody else's newer change does not bring the older words back`, async () => {
    await openField(id)
    type(id, 'mine')
    slow = path
    await submit(id)
    news('mine')
    news('theirs')
    blur(id)
    await land()
    assert.equal(shows(id), 'theirs')
  })

  test(`${what}: the old words are sent again after a save without an answer`, async () => {
    await openField(id)
    type(id, 'two')
    lost = [path, () => says(503, { error: 'down' })]
    await submit(id)
    lost = null
    assert.equal(shows(id), 'two')
    type(id, before)
    await submit(id)
    await pass(100)
    assert.deepEqual(fieldSaves, [`${sent}: ${before}`])
  })

  test(`${what}: a waiting save is sent after settings is closed`, async () => {
    await openField(id)
    type(id, 'two')
    slow = path
    await submit(id)
    type(id, 'three')
    await submit(id)
    await shut()
    await land()
    assert.deepEqual(fieldSaves, [`${sent}: two`, `${sent}: three`])
  })

  test(`${what}: a save from settings opened again waits for the one before`, async () => {
    await openField(id)
    type(id, 'two')
    slow = path
    await submit(id)
    await shut()
    await press('group-manage-open')
    await pass(300)
    await press('manage-tab-about')
    type(id, 'three')
    await submit(id)
    assert.equal(waits.length, 1)
    await land()
    assert.deepEqual([fieldSaves, shows(id)], [[`${sent}: two`, `${sent}: three`], 'three'])
  })
}

for (const [what, id, path, sent, typed, more] of [
  ['name', 'group-name', /\/slop\/name$/, 'name', 'slopper', 'sloppers'],
  ['badge', 'group-badge', /\/badge$/, 'badge', 'ABC', 'ABCD']
] as const) {
  test(`${what}: a refused save keeps what is typed since`, async () => {
    await inAbout()
    focus(id)
    type(id, typed)
    refused = path
    slow = path
    await submit(id)
    type(id, more)
    await land()
    assert.deepEqual([shows(id), propsAt(id).disabled, inManage()], [more, false, 'broke'])
  })

  test(`${what}: a stored save locks the field on the stored word`, async () => {
    await inAbout()
    focus(id)
    type(id, typed)
    slow = path
    await submit(id)
    type(id, more)
    await land()
    assert.deepEqual([shows(id), propsAt(id).disabled, fieldSaves], [typed, true, [`${sent}: ${typed}`]])
  })
}

test('about and color: the old one put back while a save is out is saved', async () => {
  await inAbout()
  await submit('group-about')
  fieldSaves.length = 0
  focus('group-about')
  type('group-about', 'two')
  slow = /\/slop\/about$/
  await submit('group-about')
  type('group-about', '')
  blur('group-about')
  await submit('group-about')
  await land()
  assert.deepEqual([shows('group-about'), fieldSaves], ['', ['about: two', 'about: ']])
  fieldSaves.length = 0
  type('group-color', '#aa0000')
  slow = /\/color$/
  await submit('group-color')
  type('group-color', '#112233')
  await submit('group-color')
  await land()
  assert.deepEqual([shows('group-color'), fieldSaves], ['#112233', ['color: #aa0000', 'color: #112233']])
})

test('channel: a form opened again while its save is out is not written into, and a waiting save keeps its words', async () => {
  await openOne()
  await press('channel-cooldown-30')
  slow = /\/cooldown$/
  await submit('channel-name')
  await press('channel-cooldown-60')
  await submit('channel-name')
  await press('channel-cancel')
  await press('channel-open-one')
  type('channel-name', 'news')
  await land()
  assert.deepEqual(puts, ['one/cooldown 30', 'one/cooldown 60'])
  assert.equal(propsAt('channel-name').value, 'news')
})

test('channel: a waiting save back to the old choice is sent after the form is left, under the name the channel has then', async () => {
  await openOne()
  await press('channel-cooldown-30')
  slow = /\/cooldown$/
  await submit('channel-name')
  await press('channel-cooldown-0')
  await submit('channel-name')
  await press('channel-cancel')
  heard({ what: 'channel_renamed', channel: 'one', name: 'other', uid: 'one' })
  await land()
  assert.deepEqual(puts, ['one/cooldown 30', 'other/cooldown 0'])
})

test('role: a form opened again while its save is out stays, and a waiting save is sent', async () => {
  await openRole()
  type('role-name', 'x')
  slow = /\/roles\/red$/
  await submit('role-name')
  type('role-name', 'xy')
  await submit('role-name')
  await press('role-back')
  await press('role-row-red')
  await land()
  assert.deepEqual([has('role-name'), roleSaves.map(([, part]) => part)], [true, [{ name: 'x' }, { name: 'xy' }]])
})

test('filter word: the search for what was typed since is asked again after an add', async () => {
  await manage('/groups/slop', 'automod')
  type('automod-word', 'first')
  slow = /\/words$/
  await submit('automod-word')
  slow = null
  type('automod-word', 'second')
  await pass(500)
  said.length = 0
  await land()
  assert.equal(said.filter((one) => one === 'GET /api/groups/slop/automod/words').length, 1)
})

test('color: a color picked while the one before is saved stays picked', async () => {
  await inAbout()
  type('group-color', '#aa0000')
  slow = /\/color$/
  await submit('group-color')
  type('group-color', '#00aa00')
  await land()
  assert.deepEqual([shows('group-color'), propsAt('group-color-save').disabled], ['#00aa00', false])
  await submit('group-color')
  await pass(100)
  assert.deepEqual([fieldSaves, propsAt('group-color-save').disabled], [['color: #aa0000', 'color: #00aa00'], true])
})

for (const [what, tab, id, path, sent] of [
  ['filter word', 'automod', 'automod-word', /\/words$/, 'words'],
  ['ban', 'bans', 'ban-name', /\/ban$/, 'ban']
] as const) {
  test(`${what}: the answer empties the field only when nothing was typed since`, async () => {
    await manage('/groups/slop', tab)
    type(id, 'first')
    slow = path
    await submit(id)
    type(id, 'second')
    await land()
    assert.deepEqual([shows(id), fieldSaves], ['second', [`${sent}: first`]])
    await submit(id)
    await pass(100)
    assert.deepEqual([shows(id), fieldSaves], ['', [`${sent}: first`, `${sent}: second`]])
  })

  test(`${what}: another one asked for while one is out is sent as it was asked for`, async () => {
    await manage('/groups/slop', tab)
    type(id, 'first')
    slow = path
    await submit(id)
    await submit(id)
    type(id, 'second')
    await submit(id)
    type(id, 'second and more')
    await land()
    assert.deepEqual([shows(id), fieldSaves], ['second and more', [`${sent}: first`, `${sent}: second`]])
  })
}

for (const [what, open, id, path] of [
  ['channel', openOne, 'channel-name', /\/channels\/one$/],
  ['role', openRole, 'role-name', /\/roles\/red$/]
] as const) {
  const names = () => (what === 'channel' ? puts.map((one) => one.split(' ')[1]) : roleSaves.map(([, part]) => JSON.stringify((part as { name: string }).name)))
  test(`${what}: save closes the form only when nothing was typed since`, async () => {
    await open()
    type(id, 'first')
    slow = path
    await submit(id)
    type(id, 'first-more')
    await land()
    assert.deepEqual([shows(id), keys.save!.dirty, names()], ['first-more', true, ['"first"']])
    await submit(id)
    await pass(100)
    assert.deepEqual([has(id), names()], [false, ['"first"', '"first-more"']])
  })

  test(`${what}: a save asked for while one is out waits, then sends the newest and closes`, async () => {
    await open()
    type(id, 'first')
    slow = path
    await submit(id)
    type(id, 'second')
    await submit(id)
    type(id, 'third')
    await submit(id)
    assert.equal(waits.length, 1)
    await land()
    assert.deepEqual([has(id), names()], [false, ['"first"', '"third"']])
  })

  test(`${what}: a waiting save is sent after the form is left`, async () => {
    await open()
    type(id, 'first')
    slow = path
    await submit(id)
    type(id, 'second')
    await submit(id)
    await press(`${what}-cancel`)
    await land()
    assert.deepEqual([has(id), names()], [false, ['"first"', '"second"']])
  })
}

const PRESSED: [string, () => Promise<unknown>, string, RegExp, () => string[], [string, string, string]][] = [
  ['about', () => openField('group-about'), 'group-about', /\/slop\/about$/, () => fieldSaves, ['about: one', 'about: two', 'about: three']],
  ['tab title', () => openField('group-tab-title'), 'group-tab-title', /\/tab-title$/, () => fieldSaves, ['tab-title: one', 'tab-title: two', 'tab-title: three']],
  ['color', inAbout, 'group-color', /\/color$/, () => fieldSaves, ['color: one', 'color: two', 'color: three']],
  ['owner role', () => openField('owner-role-name'), 'owner-role-name', /\/owner-role$/, () => fieldSaves, ['owner-role: one', 'owner-role: two', 'owner-role: three']],
  ['channel', () => openTwo(), 'channel-name', /\/channels\/\w+$/, () => puts.map((one) => one.split(' ')[1]!), ['"one1"', '"two2"', '"three3"']],
  ['role', openRole, 'role-name', /\/roles\/red$/, () => roleSaves.map(([, part]) => JSON.stringify(part)), ['{"name":"one"}', '{"name":"two"}', '{"name":"three"}']]
]
const openTwo = async () => {
  await manage('/groups/slop', 'channels')
  await press('channel-open-two')
}

for (const [what, open, id, path, stored, [one, two, three]] of PRESSED) {
  const [first, second, third] = what === 'channel' ? ['one1', 'two2', 'three3'] : ['one', 'two', 'three']
  for (const closes of [false, true]) {
    test(`${what}: a save that waited sends what was there at the press, not what was typed after it${closes ? ', settings closed' : ''}`, async () => {
      await open()
      type(id, first)
      slow = path
      await submit(id)
      type(id, second)
      await submit(id)
      type(id, third)
      if (closes) await shut()
      await land()
      assert.deepEqual(stored(), [one, two])
      if (closes) return
      assert.equal(shows(id), third)
      await submit(id)
      await pass(100)
      assert.deepEqual(stored(), [one, two, three])
    })

    test(`${what}: what is typed after the only press is not sent${closes ? ', settings closed' : ''}`, async () => {
      await open()
      type(id, first)
      slow = path
      await submit(id)
      type(id, third)
      if (closes) await shut()
      await land()
      assert.deepEqual(stored(), [one])
      if (!closes) assert.equal(shows(id), third)
    })
  }
}

const AGAIN: Record<string, [() => Promise<unknown>, string, string, RegExp, () => unknown[], Record<string, [() => unknown, unknown]>]> = {
  role: [openRole, 'role-name', 'role-row-red', /\/roles\/red$/, () => roleSaves.map(([, part]) => part), {
    name: [() => type('role-name', 'crew'), { name: 'crew' }],
    color: [() => type('role-color', '#123456'), { color: '#123456' }],
    power: [() => press('role-perm-kick'), { perms: { kick: false } }],
    cooldown: [() => press('role-cooldown-15'), { cooldown: 15 }]
  }],
  channel: [openOne, 'channel-name', 'channel-open-one', /\/channels\/one(\/\w+)?$/, () => puts.map((one) => one.replace(/^\w+/, '')), {
    name: [() => type('channel-name', 'news'), ' "news"'],
    seers: [() => press('channel-role-red'), '/roles ["red"]'],
    cooldown: [() => press('channel-cooldown-15'), '/cooldown 15']
  }]
}
for (const [what, [open, id, row, path, stored, fields]] of Object.entries(AGAIN))
  for (const [waiting, [change, wants]] of Object.entries(fields))
    for (const [then, [changeAgain, wantsAgain]] of Object.entries(fields)) {
      const first = Object.keys(fields).find((field) => field !== waiting && field !== then)!
      if (waiting !== then)
        test(`${what}: a waiting save of the ${waiting} is kept when the form is opened again and the ${then} is saved`, async () => {
          await open()
          await fields[first]![0]()
          slow = path
          await submit(id)
          await change()
          await submit(id)
          await press(`${what}-cancel`)
          await press(row)
          await changeAgain()
          await submit(id)
          assert.equal(waits.length, 1)
          await land()
          assert.deepEqual(stored(), [fields[first]![1], wants, wantsAgain])
          assert.equal(inWindow(), '')
        })
    }
for (const [what, [open, id, row, path, stored, { name, cooldown }]] of Object.entries(AGAIN))
  for (const closes of [false, true])
    test(`${what}: a waiting save that is refused is told once, by name, when the form was opened again${closes ? ', settings closed' : ''}`, async () => {
      await open()
      await name![0]()
      slow = path
      await submit(id)
      await cooldown![0]()
      await submit(id)
      await press(`${what}-cancel`)
      await press(row)
      type(id, 'last')
      await submit(id)
      if (closes) await shut()
      whats.length = 0
      let saves = 0
      lost = [{ test: (ask: string) => /^(PUT|PATCH) .*\/(channels|roles)\//.test(ask) && (saves += 1) === 2 } as RegExp, () => says(403, { error: 'not allowed' })]
      await land()
      assert.deepEqual([saves, stored().at(-1)], [3, what === 'role' ? { name: 'last' } : ' "last"'])
      if (closes) assert.deepEqual([stage.shown, [...new Set(whats)]], [['group-action-error: not saved: not allowed'], [`${what === 'channel' ? '#last' : what} cooldown`]])
      else assert.equal(inWindow(), `${what} cooldown not saved: not allowed`)
    })

const AWAY = async () => {
  await shut()
  await move('/elsewhere')
}
const oneNow = (more: object) => {
  room = { ...room, channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, ...more } : one)) }
}

for (const [what, open, id, path, stored, old, then] of [
  ['about', () => openField('group-about'), 'group-about', /\/slop\/about$/, () => fieldSaves, '', ['about: beats', 'about: ']],
  ['tab title', () => openField('group-tab-title'), 'group-tab-title', /\/tab-title$/, () => fieldSaves, '', ['tab-title: beats', 'tab-title: ']],
  ['color', inAbout, 'group-color', /\/color$/, () => fieldSaves, '#112233', ['color: beats', 'color: #112233']],
  ['owner role', () => openField('owner-role-name'), 'owner-role-name', /\/owner-role$/, () => fieldSaves, 'owner', ['owner-role: beats', 'owner-role: owner']],
  ['role', openRole, 'role-name', /\/roles\/red$/, () => roleSaves.map(([, part]) => JSON.stringify(part)), 'red', ['{"name":"beats"}', '{"name":"red"}']]
] as [string, () => Promise<unknown>, string, RegExp, () => string[], string, string[]][]) {
  for (const [words, second] of [['the old words', old], ['new words', 'songs']] as const)
    test(`${what}: ${words} saved while a save is out are sent after the group is left`, async () => {
      await open()
      type(id, 'beats')
      slow = path
      await submit(id)
      type(id, second)
      await submit(id)
      await AWAY()
      await land()
      assert.deepEqual(stored(), [then[0], words === 'new words' ? then[0]!.replace('beats', 'songs') : then[1]])
    })

  test(`${what}: the same words saved twice are sent once after the group is left`, async () => {
    await open()
    type(id, 'beats')
    slow = path
    await submit(id)
    await submit(id)
    await AWAY()
    await land()
    assert.deepEqual(stored(), [then[0]])
  })
}

for (const [what, change, second] of [
  ['the old name', () => type('channel-name', 'one'), 'beats "one"'],
  ['a new name', () => type('channel-name', 'songs'), 'beats "songs"'],
  ['a cooldown', () => press('channel-cooldown-30'), 'beats/cooldown 30']
] as [string, () => unknown, string][])
  for (const reads of [true, false])
    test(`channel: ${what} saved while a rename is out goes to the renamed channel after the group is left${reads ? '' : ', also when the group cannot be read'}`, async () => {
      await openOne()
      type('channel-name', 'beats')
      slow = /^PUT .*\/channels\/one$/
      await submit('channel-name')
      await change()
      await submit('channel-name')
      await AWAY()
      oneNow({ name: 'beats' })
      if (!reads) refused = /^GET .*\/slop$/
      await land()
      assert.deepEqual(puts, ['one "beats"', second])
    })

test('channel: a save that waits goes to the name somebody else gave the channel after the group was left', async () => {
  await openOne()
  await press('channel-cooldown-30')
  slow = /\/cooldown$/
  await submit('channel-name')
  await press('channel-cooldown-0')
  await submit('channel-name')
  await AWAY()
  oneNow({ name: 'other', cooldown: 30 })
  await land()
  assert.deepEqual(puts, ['one/cooldown 30', 'other/cooldown 0'])
})

test('channel: a save that waits is not sent to a new channel that took the name after the group was left', async () => {
  await openOne()
  await press('channel-cooldown-30')
  slow = /\/cooldown$/
  await submit('channel-name')
  await press('channel-cooldown-0')
  await submit('channel-name')
  await AWAY()
  oneNow({ uid: 'another' })
  await land()
  assert.deepEqual(puts, ['one/cooldown 30'])
})

test('channel: a save that waits is not sent for the next account while the left group is read', async () => {
  await openOne()
  await press('channel-cooldown-30')
  slow = /\/cooldown$/
  await submit('channel-name')
  await press('channel-cooldown-0')
  await submit('channel-name')
  await AWAY()
  const [first] = waits.splice(0)
  slow = /^GET .*\/slop$/
  first!.go()
  await pass(300)
  assert.equal(waits.length, 1)
  store.set(auth.meAtom, 'bob')
  await land()
  assert.deepEqual(puts, ['one/cooldown 30'])
})

test('channel: a save that waits is sent when the left group is not read within 20 seconds', async () => {
  await openOne()
  await press('channel-cooldown-30')
  slow = /\/cooldown$/
  await submit('channel-name')
  await press('channel-cooldown-0')
  await submit('channel-name')
  await AWAY()
  const [first] = waits.splice(0)
  slow = /^GET .*\/slop$/
  first!.go()
  await pass(300)
  slow = null
  await pass(21_000)
  assert.deepEqual(puts, ['one/cooldown 30', 'one/cooldown 0'])
})

test('about: the old words saved while a save is out are sent when the group was left and opened again meanwhile', async () => {
  await openField('group-about')
  type('group-about', 'beats')
  slow = /\/slop\/about$/
  await submit('group-about')
  type('group-about', '')
  await submit('group-about')
  await AWAY()
  await move('/groups/slop')
  await land()
  assert.deepEqual(fieldSaves, ['about: beats', 'about: '])
})

const pageEnds = async () => {
  slow = null
  puts.length = 0
  fieldSaves.length = 0
  roleSaves.length = 0
  parts.length = 0
  meantFor = undefined
  globalThis.dispatchEvent(new Event('pagehide'))
  await settle()
}
for (const [what, open, id, path, stored, [, two]] of PRESSED) {
  const [first, second] = what === 'channel' ? ['one1', 'two2'] : ['one', 'two']
  for (const [when, closes] of [['', false], [', settings closed', true]] as const)
    test(`${what}: the last press is sent when the page goes away while the one before is out${when}`, async () => {
      await open()
      type(id, first)
      slow = path
      await submit(id)
      type(id, second)
      await submit(id)
      type(id, 'later')
      if (closes) await shut()
      await pageEnds()
      assert.deepEqual(stored(), [two])
      assert.equal(stage.shown.join(), '')
      await pageEnds()
      assert.deepEqual(stored(), [])
    })

  test(`${what}: a value put back is sent when the page goes away while the one before is out`, async () => {
    await open()
    const was = shows(id)
    type(id, first)
    slow = path
    await submit(id)
    type(id, was)
    await submit(id)
    await pageEnds()
    assert.deepEqual(stored(), [two.replace(second, was)])
  })

  test(`${what}: the only press is sent once more when the page goes away before its answer`, async () => {
    await open()
    type(id, second)
    slow = path
    await submit(id)
    await pageEnds()
    assert.deepEqual(stored(), [two])
  })
}

const nameLate = async (name = 'news') => {
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-name', name)
  slow = /^PUT /
  await submit('channel-edit-name')
}
const windowSent = () => wholePuts.splice(0).map(({ body: { turn, ...body }, keepalive }) => ({ ...body, n: (turn as { n: number }).n, keepalive }))

for (const [what, late, edit] of [
  ['about', editLate, { about: 'words' }],
  ['name', nameLate, { name: 'news' }]
] as const) {
  for (const closes of [false, true])
    test(`channel window, ${what}: the only press is sent once more when the page goes away before its answer${closes ? ', the window closed' : ''}`, async () => {
      await late()
      const [first] = windowSent()
      type('channel-edit-about', 'later')
      if (closes) await shutOne(SHUT.edit)
      await pageEnds()
      assert.deepEqual(windowSent(), [{ ...edit, uid: 'one', n: first!.n, keepalive: true }])
      assert.deepEqual([broken.at(-1), stage.shown], ['PUT /api/groups/slop/channels/one', []])
      await pageEnds()
      assert.deepEqual([windowSent(), stage.shown], [[], []])
    })

  test(`channel window, ${what}: nothing is sent when the page goes away after the answer`, async () => {
    await late()
    await land()
    windowSent()
    await pageEnds()
    assert.deepEqual([windowSent(), has(SHUT.edit), stage.shown], [[], false, []])
  })

  test(`channel window, ${what}: broken off once it is sent once more at once, stored, and nothing is told`, async () => {
    await late()
    lost = [PUT_ONE, () => {
      lost = null
      throw new TypeError('Load failed')
    }]
    await land()
    assert.deepEqual([windowSent().map(({ n: _n, ...one }) => one), has(SHUT.edit), stage.shown], [[{ ...edit, uid: 'one', keepalive: undefined }, { ...edit, uid: 'one', keepalive: true }], false, []])
    await pageEnds()
    assert.deepEqual(windowSent(), [])
  })

  test(`channel window, ${what}: broken off twice it is told once, the letters stay, and it is not sent as the page goes`, async () => {
    await late()
    lost = [PUT_ONE, () => { throw new TypeError('Load failed') }]
    await land()
    lost = null
    assert.deepEqual([windowSent().length, has(SHUT.edit), stage.shown, propsAt(`channel-edit-${what}`).value], [2, true, ['channel-edit-status: could not reach the server'], Object.values(edit)[0]])
    await pageEnds()
    assert.deepEqual(windowSent(), [])
  })

  test(`channel window, ${what}: what one account pressed is not sent as the next one when the page goes away`, async () => {
    await late()
    windowSent()
    const stopped = broken.length
    store.set(auth.meAtom, 'eve')
    await pageEnds()
    assert.deepEqual([windowSent(), broken.length], [[], stopped])
    store.set(auth.meAtom, 'ann')
  })
}

test('channel window: opened twice, both presses are sent once more in their order when the page goes away', async () => {
  await editLate()
  await shutOne(SHUT.edit)
  await press('channel-edit-one')
  type('channel-edit-about', 'newer')
  await submit('channel-edit-about')
  windowSent()
  await pageEnds()
  const sent = windowSent()
  assert.deepEqual(sent.map(({ n: _n, ...one }) => one), ['words', 'newer'].map((about) => ({ about, uid: 'one', keepalive: true })))
  assert.equal(sent[0]!.n < sent[1]!.n, true)
})

const pressAgain = async (field: string, words: string) => {
  await shutOne(SHUT.edit)
  await press('channel-edit-one')
  type(`channel-edit-${field}`, words)
  await submit(`channel-edit-${field}`)
}
const breaksFirst = async (times: number) => {
  const [first, ...others] = waits.splice(0)
  slow = null
  waits = others
  lost = [PUT_ONE, () => {
    if ((times -= 1) <= 0) lost = null
    throw new TypeError('Load failed')
  }]
  first!.go()
  await pass(500)
}
const restLands = async () => {
  waits.splice(0).forEach((one) => one.go())
  await pass(500)
}

const counted = (more: object = {}) => ({ ...room, channels: room.channels.map((one) => ({ ...one, save_seq: 7, ...(one.name === 'one' && more) })) })

test('channel window: sent once more, each field says what the page had seen of it', async () => {
  room = counted()
  await arrive('/groups/slop')
  heard({ what: 'channel_about', channel: 'one', about: 'theirs', uid: 'one', seq: 9 })
  await settle()
  await press('channel-edit-one')
  type('channel-edit-name', 'news')
  type('channel-edit-about', 'words')
  slow = PUT_ONE
  await submit('channel-edit-about')
  wholePuts.length = 0
  await pageEnds()
  const [{ body: { turn, ...edit } }] = wholePuts as [{ body: { turn: { n: number; parts: object } } }]
  assert.deepEqual([edit, turn.parts], [{ name: 'news', about: 'words', uid: 'one' }, { about: { n: turn.n, seen: 9 }, name: { n: turn.n, seen: 7 } }])
})

const ofMaker = (name_seq?: number, more: object = {}) => ({ ...room, perms: {}, channels: room.channels.map((one) => ({ ...one, made_by: 'me', save_seq: undefined, ...(one.name === 'one' && { name_seq, ...more }) })) }) as typeof room
const saidOfName = (at = 0) => (wholePuts[at] as { body: { turn: { parts: Record<string, { seen?: number }> } } }).body.turn.parts

for (const [when, number, happens, seen] of [
  ['the group read', 3, async () => undefined, 3],
  ['the news of a rename', 3, async () => heard({ what: 'channel_renamed', channel: 'one', name: 'garden', uid: 'one', seq: 9 }), 9],
  ['a rename from before the read, heard late,', 9, async () => heard({ what: 'channel_renamed', channel: 'one', name: 'garden', uid: 'one', seq: 3 }), 9],
  ['another read', 3, async () => {
    room = ofMaker(11)
    void reloadRoom()
  }, 11],
  ['an older api, which gives none,', undefined, async () => heard({ what: 'channel_renamed', channel: 'one', name: 'garden', uid: 'one', seq: 9 }), undefined]
] as const)
  test(`channel window: who only made the channel sends the number of the name they know from ${when} with a rename, and none for the about`, async () => {
    room = ofMaker(number)
    await arrive('/groups/slop')
    await press('channel-edit-one')
    await happens()
    await pass(500)
    type('channel-edit-name', 'news')
    type('channel-edit-about', 'words')
    await submit('channel-edit-name')
    const { name, about } = saidOfName()
    assert.deepEqual([name!.seen, 'seen' in name!, 'seen' in about!], [seen, seen !== undefined, false])
  })

test('channel window: a rename of who only made the channel that was out before another one is sent again with its old number, left, and told', async () => {
  room = ofMaker(3)
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-name', 'news')
  slow = PUT_ONE
  await submit('channel-edit-name')
  heard({ what: 'channel_renamed', channel: 'one', name: 'garden', uid: 'one', seq: 9 })
  await settle()
  room = ofMaker(9, { name: 'garden' })
  lost = [PUT_ONE, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
  slow = null
  waits.splice(0).forEach((one) => one.go())
  await pass(500)
  assert.deepEqual([saidOfName(wholePuts.length - 1).name!.seen, propsAt('channel-edit-name').value, stage.shown], [3, 'garden', ['channel-edit-status: changed somewhere else']])
})

for (const [what, parts] of [['name', ['name']], ['about', ['about']], ['name and the about', ['name', 'about']]] as const)
  test(`channel window: the ${what} saved at once ${what === 'about' ? 'does not say' : 'says'} what the page had seen of the name`, async () => {
    room = counted()
    await arrive('/groups/slop')
    await press('channel-edit-one')
    for (const part of parts) type(`channel-edit-${part}`, 'news')
    await submit('channel-edit-name')
    const [{ body }] = wholePuts as [{ body: { turn: { n: number; seen?: number; parts: Record<string, { n: number; seen?: number; after?: unknown }> } } }]
    const { n, seen, parts: told } = body.turn
    assert.deepEqual([seen, Object.fromEntries(Object.entries(told).map(([part, { after: _after, ...one }]) => [part, one]))], [undefined, Object.fromEntries(parts.map((part) => [part, part === 'name' ? { n, seen: 7 } : { n }]))])
  })

test('settings: a rename sent at once says what the page had seen of the name, and a cooldown sent at once does not', async () => {
  room = counted()
  await openOne()
  type('channel-name', 'news')
  await submit('channel-name')
  const [{ body }] = wholePuts as [{ body: { turn: { seen?: number } } }]
  assert.equal(body.turn.seen, 7)
  await press('channel-open-news')
  turns.length = 0
  await pickAndSave('channel-cooldown-30')
  assert.deepEqual(turns.map((turn) => 'seen' in turn), [false])
})

test('channel window: an about and a name heard while it is open are said to be seen by what is typed over them', async () => {
  room = counted()
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-name', 'news')
  type('channel-edit-about', 'words')
  heard({ what: 'channel_about', channel: 'one', about: 'theirs', uid: 'one', seq: 9 })
  heard({ what: 'channel_renamed', channel: 'one', name: 'other', uid: 'one', seq: 10 })
  await settle()
  slow = /^PUT /
  await submit('channel-edit-about')
  wholePuts.length = 0
  await pageEnds()
  const [{ body: { turn } }] = wholePuts as [{ body: { turn: { n: number; parts: object } } }]
  assert.deepEqual(turn.parts, { about: { n: turn.n, seen: 9 }, name: { n: turn.n, seen: 10 } })
})

for (const [when, byKey] of [['before', false], ['before', true], ['after', false], ['after', true]] as const)
  test(`channel window: a name typed on purpose ${when} another owner's rename is heard is sent and stored under the new heading${byKey ? ', by key' : ''}`, async () => {
    room = counted()
    await arrive('/groups/slop')
    await press('channel-edit-one')
    if (when === 'before') type('channel-edit-name', 'second')
    heard({ what: 'channel_renamed', channel: 'one', name: 'garden', uid: 'one', seq: 12 })
    await settle()
    if (when === 'after') type('channel-edit-name', 'second')
    assert.deepEqual([propsAt('channel-edit-title').children, propsAt('channel-edit-name').value], ['edit #garden', 'second'])
    await (byKey ? saveKey() : submit('channel-edit-name'))
    await pass(500)
    const [{ body }] = wholePuts as [{ body: { name: string; turn: { parts: { name: { seen: number } } } } }]
    assert.deepEqual([body.name, body.turn.parts.name.seen, stage.shown, has(SHUT.edit)], ['second', 12, [], byKey])
    if (byKey) await shutOne(SHUT.edit)
  })

for (const [when, byKey] of [['before', false], ['before', true], ['after', false], ['after', true]] as const)
  test(`channel window: an about typed on purpose ${when} another owner's about is heard is sent over it also when the page is left, and theirs is not shown first${byKey ? ', by key' : ''}`, async () => {
    room = counted({ about: 'old' })
    await arrive('/groups/slop')
    await press('channel-edit-one')
    type('channel-edit-about', 'words')
    if (when === 'before') type('channel-edit-about', 'words more')
    heard({ what: 'channel_about', channel: 'one', about: 'theirs', uid: 'one', seq: 12 })
    await settle()
    assert.deepEqual([propsAt('channel-edit-about').value, stage.shown], [when === 'before' ? 'words more' : 'words', []])
    if (when === 'after') type('channel-edit-about', 'words more')
    slow = /^PUT /
    await (byKey ? saveKey() : submit('channel-edit-about'))
    wholePuts.length = 0
    await pageEnds()
    const [{ body: { about, turn } }] = wholePuts as [{ body: { about: string; turn: { n: number; parts: object } } }]
    assert.deepEqual([about, turn.parts], ['words more', { about: { n: turn.n, seen: 12 } }])
  })

test("channel window: an about already out before another owner's about is heard keeps its number when the page is left", async () => {
  room = counted({ about: 'old' })
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-about', 'words')
  slow = /^PUT /
  await submit('channel-edit-about')
  heard({ what: 'channel_about', channel: 'one', about: 'theirs', uid: 'one', seq: 12 })
  await settle()
  wholePuts.length = 0
  await pageEnds()
  const [{ body: { about, turn } }] = wholePuts as [{ body: { about: string; turn: { n: number; parts: object } } }]
  assert.deepEqual([about, turn.parts], ['words', { about: { n: turn.n, seen: 7 } }])
})

test("channel window: a name typed after the refused one, under another owner's name, is sent with the number of that name", async () => {
  room = counted()
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-name', 'second')
  slow = /^GET .*\/slop$/
  lost = leftBehind()
  await submit('channel-edit-name')
  await pass(500)
  lost = null
  type('channel-edit-name', 'pond')
  room = { ...room, channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, name: 'garden', save_seq: 12 } : one)) } as never
  slow = null
  waits.splice(0).forEach((one) => one.go())
  await pass(500)
  assert.deepEqual([propsAt('channel-edit-title').children, propsAt('channel-edit-name').value], ['edit #garden', 'pond'])
  wholePuts.length = 0
  await submit('channel-edit-name')
  await pass(500)
  const [{ body }] = wholePuts as [{ body: { name: string; turn: { parts: { name: { seen: number } } } } }]
  assert.deepEqual([body.name, body.turn.parts.name.seen, has(SHUT.edit)], ['pond', 12, false])
})

test("channel window: a rename already out before another owner's rename is heard keeps its number, is left unwritten and told", async () => {
  room = counted()
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-name', 'second')
  slow = PUT_ONE
  await submit('channel-edit-name')
  const [{ body }] = wholePuts as [{ body: { turn: { parts: { name: { seen: number } } } } }]
  heard({ what: 'channel_renamed', channel: 'one', name: 'garden', uid: 'one', seq: 12 })
  room = { ...room, channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, name: 'garden', save_seq: 12 } : one)) } as never
  await settle()
  lost = leftBehind()
  await land()
  await pass(500)
  lost = null
  assert.deepEqual([body.turn.parts.name.seen, stage.shown, propsAt('channel-edit-name').value], [7, ['channel-edit-status: changed somewhere else'], 'garden'])
  await shutOne(SHUT.edit)
})

const theirNews = async (about = 'theirs', seq = 9, name = 'other') => {
  heard({ what: 'channel_about', channel: 'one', about, uid: 'one', seq })
  heard({ what: 'channel_renamed', channel: 'one', name, uid: 'one', seq: seq + 1 })
  await settle()
}
const windowShows = () => [propsAt('channel-edit-name').value, propsAt('channel-edit-about').value, propsAt('channel-edit-submit').disabled]

test('channel window: a field nobody typed in follows what somebody else saves, and its number goes with it', async () => {
  room = counted()
  await arrive('/groups/slop')
  await press('channel-edit-one')
  await theirNews()
  assert.deepEqual(windowShows(), ['other', 'theirs', true])
  type('channel-edit-name', 'news')
  await theirNews('theirs again', 11, 'third')
  assert.deepEqual(windowShows(), ['news', 'theirs again', false])
  slow = /^PUT /
  await submit('channel-edit-name')
  wholePuts.length = 0
  await pageEnds()
  const [{ body: { turn, ...edit } }] = wholePuts as [{ body: { turn: { n: number; parts: object } } }]
  assert.deepEqual([edit, turn.parts], [{ name: 'news', uid: 'one' }, { name: { n: turn.n, seen: 10 } }])
})

for (const [when, more] of [['before it was typed in', false], ['after it was typed in', true]] as const)
  test(`channel window: a field nobody else changed takes the number of a group read that landed ${when}`, async () => {
    room = counted()
    await arrive('/groups/slop')
    await press('channel-edit-one')
    if (more) type('channel-edit-name', 'new')
    room = counted({ save_seq: 9 })
    void reloadRoom()
    await pass(500)
    type('channel-edit-name', 'news')
    slow = /^PUT /
    await submit('channel-edit-name')
    wholePuts.length = 0
    await pageEnds()
    const [{ body: { turn } }] = wholePuts as [{ body: { turn: { n: number; parts: object } } }]
    assert.deepEqual(turn.parts, { name: { n: turn.n, seen: 9 } })
  })

test('channel window: letters typed after a refused save carry the number of the latest read, also when the group is read once more', async () => {
  room = counted({ about: 'old' })
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-about', 'words')
  slow = /^GET .*\/slop$/
  lost = [PUT_ONE, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
  await submit('channel-edit-about')
  await pass(500)
  lost = null
  type('channel-edit-about', 'words more')
  slow = null
  for (const save_seq of [9, 11]) {
    room = counted({ about: 'theirs', save_seq })
    waits.splice(0).forEach((one) => one.go())
    await pass(500)
    void reloadRoom()
    await pass(500)
  }
  slow = /^PUT /
  await submit('channel-edit-about')
  wholePuts.length = 0
  await pageEnds()
  const [{ body: { about, turn } }] = wholePuts as [{ body: { about: string; turn: { n: number; parts: object } } }]
  assert.deepEqual([about, turn.parts], ['words more', { about: { n: turn.n, seen: 11 } }])
})

test('channel window: the old words typed back by hand stay when somebody else saves', async () => {
  room = counted({ about: 'old' })
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-about', 'words')
  type('channel-edit-about', 'old')
  await theirNews()
  assert.deepEqual(windowShows(), ['other', 'old', true])
  await shutOne(SHUT.edit)
})

test('channel window: letters typed while a save is out stay when somebody else saves', async () => {
  room = counted()
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-about', 'words')
  slow = /^PUT /
  await submit('channel-edit-about')
  type('channel-edit-about', 'later')
  await theirNews()
  assert.deepEqual(windowShows().slice(0, 2), ['other', 'later'])
})

test('channel window: the group read asked before a refusal does not fill it, the one asked after it does', async () => {
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-about', 'words')
  slow = /^GET .*\/slop$/
  void reloadRoom()
  await pass(100)
  lost = [PUT_ONE, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
  await submit('channel-edit-about')
  await pass(500)
  lost = null
  slow = null
  const [before, after] = waits.splice(0)
  room = ofOne({ about: 'old' })
  before!.go()
  await pass(300)
  assert.equal(propsAt('channel-edit-about').value, 'words')
  room = ofOne({ about: 'theirs' })
  after!.go()
  await pass(300)
  assert.equal(propsAt('channel-edit-about').value, 'theirs')
  await shutOne(SHUT.edit)
})

for (const later of ['words more', 'old'])
  test(`channel window: ${later === 'old' ? 'the old words typed back' : 'letters typed'} after a refused save can be saved, with the number of the words that were read`, async () => {
    room = counted({ about: 'old' })
    await arrive('/groups/slop')
    await press('channel-edit-one')
    type('channel-edit-about', 'words')
    slow = /^GET .*\/slop$/
    lost = [PUT_ONE, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
    await submit('channel-edit-about')
    await pass(500)
    lost = null
    type('channel-edit-about', later)
    room = counted({ about: 'theirs', save_seq: 9 })
    slow = /^PUT /
    waits.splice(0).forEach((one) => one.go())
    await pass(500)
    await submit('channel-edit-about')
    wholePuts.length = 0
    await pageEnds()
    const [{ body: { about, turn } }] = wholePuts as [{ body: { about: string; turn: { n: number; parts: object } } }]
    assert.deepEqual([about, turn.parts], [later, { about: { n: turn.n, seen: 9 } }])
  })

for (const [what, answer] of [
  ['the api wrote nothing', () => says(409, { error: 'changed somewhere else', code: 'save_left' })],
  ['the api wrote the name only', () => says(200, channelOf('news', { uid: 'one', about: 'theirs', save_seq: 9, left: ['about'] }))]
] as const)
  test(`channel window: changed by somebody else meanwhile, it stays open, says so and shows what is stored: ${what}`, async () => {
    await arrive('/groups/slop')
    await press('channel-edit-one')
    type('channel-edit-name', 'news')
    type('channel-edit-about', 'words')
    const name = what.endsWith('only') ? 'news' : 'other'
    lost = [/^PUT /, () => ((room = ofOne({ name, about: 'theirs' })), answer())]
    await submit('channel-edit-about')
    await pass(500)
    lost = null
    assert.deepEqual([has(SHUT.edit), stage.shown, propsAt('channel-edit-name').value, propsAt('channel-edit-about').value, propsAt('channel-edit-submit').disabled], [true, ['channel-edit-status: changed somewhere else'], name, 'theirs', true])
    await shutOne(SHUT.edit)
  })

test('channel window: the first request is stored and breaks off, somebody else renames: it says so and shows their name and my about', async () => {
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-name', 'news')
  type('channel-edit-about', 'words')
  let first = true
  lost = [PUT_ONE, () => {
    if (!first) return says(200, channelOf('other', { uid: 'one', about: 'words', save_seq: 9, left: ['name'] }))
    first = false
    room = ofOne({ name: 'other', about: 'words' })
    throw new TypeError('Load failed')
  }]
  await submit('channel-edit-about')
  await pass(500)
  lost = null
  assert.deepEqual([has(SHUT.edit), stage.shown, propsAt('channel-edit-name').value, propsAt('channel-edit-about').value], [true, ['channel-edit-status: changed somewhere else'], 'other', 'words'])
  await shutOne(SHUT.edit)
})

test('channel window: changed by somebody else and the group cannot be read: it says so, keeps the words, and shows what is stored once it is read', async () => {
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-name', 'news')
  type('channel-edit-about', 'words')
  const fields = () => [stage.shown.join(), propsAt('channel-edit-name').value, propsAt('channel-edit-about').value, propsAt('channel-edit-submit').disabled]
  let wrote = false
  lost = [/^(PUT .*|GET .*\/slop)$/, () => {
    if (wrote) return says(500, { error: 'broke' })
    wrote = true
    room = ofOne({ about: 'theirs' })
    return says(409, { error: 'changed somewhere else', code: 'save_left' })
  }]
  await submit('channel-edit-about')
  await pass(500)
  const line = 'channel-edit-status: changed somewhere else'
  assert.deepEqual(fields(), [line, 'news', 'words', false])
  type('channel-edit-name', 'later')
  lost = null
  await pass(60_000)
  assert.deepEqual(fields(), [line, 'later', 'theirs', false])
  await shutOne(SHUT.edit)
})

for (const [what, left, told] of [
  ['the about, which a newer press of the window changed', ['about'], []],
  ['the name, which somebody else changed', ['name'], ['group-action-error: not saved: changed somewhere else']]
] as const)
  test(`channel window: an older press of both is stored but for ${what}: told only when it was somebody else`, async () => {
    await arrive('/groups/slop')
    await press('channel-edit-one')
    type('channel-edit-name', 'news')
    type('channel-edit-about', 'words')
    slow = PUT_ONE
    await submit('channel-edit-about')
    await pressAgain('about', 'newer')
    const [older, newer] = waits.splice(0)
    slow = null
    newer!.go()
    await pass(500)
    lost = [PUT_ONE, () => says(200, channelOf('news', { uid: 'one', about: 'newer', save_seq: 9, left }))]
    older!.go()
    await pass(500)
    lost = null
    assert.deepEqual([has(SHUT.edit), stage.shown], [false, told])
  })

test('channel window: the same words saved again from a window opened again are told as stored when the first request broke off', async () => {
  await editLate()
  await pressAgain('about', 'words')
  await breaksFirst(1)
  await restLands()
  assert.deepEqual([windowSent().length, has(SHUT.edit), stage.shown], [3, false, []])
})

test('channel window: an older press that breaks off twice is not told while a newer one of the window is stored', async () => {
  await editLate()
  await pressAgain('about', 'newer')
  await breaksFirst(2)
  await restLands()
  assert.deepEqual([windowSent().length, has(SHUT.edit), stage.shown], [3, false, []])
})

for (const [what, late] of [['about', editLate], ['name', nameLate]] as const)
  test(`channel window, ${what}: it closes as soon as the second try is stored, while the group is still read for the first`, async () => {
    await late()
    const [first] = waits.splice(0)
    slow = /^GET .*\/slop$/
    lost = [PUT_ONE, () => {
      lost = null
      throw new TypeError('Load failed')
    }]
    first!.go()
    await pass(500)
    assert.deepEqual([waits.length > 0, windowSent().length, has(SHUT.edit), stage.shown], [true, 2, false, []])
    slow = null
    await restLands()
    assert.deepEqual([windowSent().length, stage.shown], [0, []])
  })

for (const settingsOpen of [true, false])
  test(`channel window: a rename left unwritten because of a newer one made in settings is not told${settingsOpen ? '' : ', settings closed'}`, async () => {
    await nameLate()
    await shutOne(SHUT.edit)
    const [first] = waits.splice(0)
    slow = null
    await press('group-manage-open')
    await pass(300)
    await press('manage-tab-channels')
    await press('channel-open-one')
    type('channel-name', 'newer')
    await submit('channel-name')
    await pass(500)
    if (!settingsOpen) await shut()
    let breaks = true
    lost = [PUT_ONE, () => {
      if (!breaks) return says(409, { error: 'changed somewhere else', code: 'save_left' })
      breaks = false
      throw new TypeError('Load failed')
    }]
    first!.go()
    await pass(12_000)
    lost = null
    assert.deepEqual([windowSent().map(({ name }) => name), stage.shown], [['news', 'newer', 'news'], []])
  })

const settingsRename = async (answer: () => Response, told?: RegExp) => {
  await nameLate()
  await shutOne(SHUT.edit)
  const [first] = waits.splice(0)
  slow = null
  await press('group-manage-open')
  await pass(300)
  await press('manage-tab-channels')
  await press('channel-open-one')
  type('channel-name', 'newer')
  lost = [PUT_ONE, answer]
  await submit('channel-name')
  await pass(500)
  if (told) assert.match(String([inManage()].flat().join('')), told)
  await shut()
  return first!
}

for (const [what, answer] of [
  ['the api refused', () => says(403, { error: 'not your channel' })],
  ['that somebody else had overtaken too', () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
] as const)
  test(`channel window: a rename left unwritten is told when the newer one in settings is one ${what}`, async () => {
    const first = await settingsRename(answer)
    const before = stage.shown.length
    lost = [PUT_ONE, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
    first.go()
    await pass(500)
    lost = null
    assert.deepEqual(stage.shown.slice(before), ['group-action-error: not saved: changed somewhere else'])
  })

test('channel window: a rename that is not saved waits for a newer one that is still out, and is told when that one fails', async () => {
  await nameLate()
  await pressAgain('name', 'newer')
  await shutOne(SHUT.edit)
  const [older, newer] = waits.splice(0)
  slow = null
  lost = [PUT_ONE, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
  older!.go()
  await pass(500)
  assert.deepEqual(stage.shown, [])
  lost = [PUT_ONE, () => says(403, { error: 'not your channel' })]
  newer!.go()
  await pass(500)
  lost = null
  assert.match(stage.shown.join(), /changed somewhere else/)
  assert.match(stage.shown.join(), /not your channel/)
})

test('channel window: a rename left unwritten is not told when the newer one in settings breaks off and its second try is stored', async () => {
  await nameLate()
  await shutOne(SHUT.edit)
  const [first] = waits.splice(0)
  await press('group-manage-open')
  await pass(300)
  await press('manage-tab-channels')
  await press('channel-open-one')
  type('channel-name', 'newer')
  await submit('channel-name')
  const [newer] = waits.splice(0)
  await shut()
  lost = [PUT_ONE, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
  first!.go()
  await pass(500)
  assert.deepEqual(stage.shown, [])
  lost = [PUT_ONE, () => {
    lost = null
    throw new TypeError('Load failed')
  }]
  newer!.go()
  await pass(500)
  assert.equal(waits.length, 1)
  assert.deepEqual(stage.shown, [])
  slow = null
  await restLands()
  assert.deepEqual([windowSent().map(({ name }) => name), stage.shown], [['news', 'newer', 'newer'], []])
})

test('channel window: an older rename without an answer is told too when the newer one is refused', async () => {
  await nameLate()
  await pressAgain('name', 'newer')
  await shutOne(SHUT.edit)
  const [older, newer] = waits.splice(0)
  slow = null
  lost = [PUT_ONE, () => says(500, { error: 'server error' })]
  older!.go()
  await pass(12_000)
  assert.deepEqual(stage.shown, [])
  lost = [PUT_ONE, () => says(403, { error: 'not your channel' })]
  newer!.go()
  await pass(500)
  lost = null
  assert.match(stage.shown.join(), /server error/)
  assert.match(stage.shown.join(), /not your channel/)
})

test('channel window: a rename that gets no answer is told after a newer one was refused as taken', async () => {
  await nameLate()
  await pressAgain('name', 'newer')
  const [, newer] = waits.splice(0)
  lost = [PUT_ONE, () => says(409, { error: 'name taken' })]
  newer!.go()
  await pass(500)
  lost = null
  slow = null
  assert.deepEqual(stage.shown, ['channel-edit-status: name taken'])
  await shutOne(SHUT.edit)
  await pass(32_000)
  assert.match(stage.shown.join(), /^group-action-error: .*no answer$/)
})

const settingsThenWindow = async (settingsOpen: boolean) => {
  await arrive('/groups/slop')
  await press('group-manage-open')
  await pass(300)
  await press('manage-tab-channels')
  await press('channel-open-one')
  type('channel-name', 'news')
  slow = /^PUT /
  await submit('channel-name')
  if (!settingsOpen) await shut()
  const [older] = waits.splice(0)
  await press('channel-edit-one')
  type('channel-edit-name', 'newer')
  await submit('channel-edit-name')
  const [newer] = waits.splice(0)
  slow = null
  return { older: older!, newer: newer! }
}
const leftBehind = (): [RegExp, () => Response] => [PUT_ONE, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]

for (const settingsOpen of [true, false])
  test(`settings: a rename left unwritten because of a newer one made in the channel window is not told${settingsOpen ? '' : ', settings closed'}`, async () => {
    const { older, newer } = await settingsThenWindow(settingsOpen)
    newer.go()
    await pass(500)
    room = ofOne({ name: 'newer' })
    lost = leftBehind()
    older.go()
    await pass(500)
    lost = null
    assert.deepEqual([stage.shown, has('channel-name')], [[], false])
  })

test('settings: a rename that is left waits for the newer one of the channel window, and is told when that one is refused', async () => {
  const { older, newer } = await settingsThenWindow(false)
  lost = leftBehind()
  older.go()
  await pass(500)
  assert.deepEqual(stage.shown, [])
  lost = [PUT_ONE, () => says(403, { error: 'not your channel' })]
  newer.go()
  await pass(500)
  lost = null
  assert.match(stage.shown.join(), /changed somewhere else/)
  assert.match(stage.shown.join(), /not your channel/)
})

for (const ends of ['stored', 'refused'] as const)
  test(`channel window: a rename that fails waits for one of settings whose cooldown is saved first, and is ${ends === 'stored' ? 'not told when that one is stored' : 'told when the cooldown is refused'}`, async () => {
    await nameLate()
    await shutOne(SHUT.edit)
    const [first] = waits.splice(0)
    slow = null
    await press('group-manage-open')
    await pass(300)
    await press('manage-tab-channels')
    await press('channel-open-one')
    await press('channel-cooldown-30')
    type('channel-name', 'newer')
    slow = /\/cooldown$/
    await submit('channel-name')
    await shut()
    const [cooldown] = waits.splice(0)
    slow = null
    lost = [PUT_ONE, () => says(500, { error: 'broke' })]
    first!.go()
    await pass(12_000)
    assert.deepEqual([stage.shown, windowSent().length], [[], 1])
    lost = ends === 'refused' ? [/^PUT .*\/cooldown$/, () => says(403, { error: 'not your channel' })] : null
    cooldown!.go()
    await pass(1000)
    lost = null
    const told = JSON.stringify(store.get(waitingAtom))
    assert.deepEqual([windowSent().map(({ name }) => name), /broke/.test(told), /not your channel/.test(told)], ends === 'stored' ? [['newer'], false, false] : [['newer'], false, true])
  })

test('settings: the same rename pressed again after a newer one of the channel window is told when it is left for somebody else', async () => {
  const { older, newer } = await settingsThenWindow(false)
  newer.go()
  await pass(500)
  await press('group-manage-open')
  await pass(300)
  await press('manage-tab-channels')
  await press('channel-open-newer')
  type('channel-name', 'news')
  await submit('channel-name')
  await shut()
  lost = [/^PUT .*\/channels\/\w+$/, leftBehind()[1]]
  older.go()
  await pass(500)
  lost = null
  assert.deepEqual([windowSent().length, stage.shown], [3, ['group-action-error: not saved: changed somewhere else']])
})

const cutByTheEnd = async (waiting: boolean) => {
  await arrive('/groups/slop')
  await press('group-manage-open')
  await pass(300)
  await press('manage-tab-channels')
  await press('channel-open-one')
  type('channel-name', 'news')
  lost = [PUT_ONE, () => {
    lost = null
    slow = /^PUT /
    throw new TypeError('Failed to fetch')
  }]
  await submit('channel-name')
  await pass(500)
  const [again] = waits.splice(0)
  if (waiting) {
    await shut()
    await press('channel-edit-one')
    type('channel-edit-name', 'newer')
    await submit('channel-edit-name')
    await shutOne(SHUT.edit)
    lost = [PUT_ONE, () => says(500, { error: 'broke' })]
    again!.go()
    await pass(500)
    lost = null
    await press('group-manage-open')
    await pass(300)
    await press('manage-tab-channels')
    await press('channel-open-one')
  }
  type('channel-name', 'second')
  await submit('channel-name')
  globalThis.dispatchEvent(new Event('pagehide'))
  await settle()
  slow = null
  const out = waits.splice(0)
  return out[windowSent().slice(-out.length).findIndex(({ name }) => name === 'second')]!
}

for (const [when, waiting] of [['', false], [' and a newer one of the channel window holds the first', true]] as const) {
  test(`settings: a name saved again is sent when the page comes back while the save sent as it went away is still out${when}`, async () => {
    const second = await cutByTheEnd(waiting)
    type('channel-name', 'news')
    await submit('channel-name')
    second.go()
    await pass(1000)
    assert.deepEqual([windowSent().map(({ name }) => name), stage.shown, inWindow()], [['news'], [], ''])
  })

  test(`settings: when the save sent as the page went away is refused, its own reason is told${when}`, async () => {
    const second = await cutByTheEnd(waiting)
    lost = [PUT_ONE, () => says(409, { error: 'name taken' })]
    second.go()
    await pass(1000)
    lost = null
    assert.deepEqual([windowSent(), inWindow()], [[], 'channel name not saved: name taken'])
  })
}

for (const [when, leaves] of [['when a connection breaks', false], ['when the page leaves and comes back', true]] as const)
  test(`settings: a name saved again is sent although the one between, sent at once ${when}, is refused`, async () => {
    let second
    if (leaves) second = await cutByTheEnd(false)
    else {
      await openOne()
      slow = /^PUT /
      type('channel-name', 'news')
      await submit('channel-name')
      type('channel-name', 'second')
      await submit('channel-name')
      lost = [PUT_ONE, () => {
        throw new TypeError('Failed to fetch')
      }]
      waits.splice(0)[0]!.go()
      await pass(500)
      second = waits.splice(0)[0]!
      slow = null
    }
    windowSent()
    type('channel-name', 'news')
    await submit('channel-name')
    lost = [PUT_ONE, () => {
      lost = null
      return says(409, { error: 'name taken' })
    }]
    second.go()
    await pass(1000)
    assert.deepEqual([windowSent().map(({ name }) => name), stage.shown, inWindow()], [['news'], [], ''])
  })

for (const [what, path, first, back, other] of [
  ['cooldown', /^PUT .*\/cooldown$/, ['channel-cooldown-30'], ['channel-cooldown-0'], ['channel-cooldown-15']],
  ['who sees it', /^PUT .*\/roles$/, ['channel-role-red'], ['channel-role-red'], ['channel-role-blue']]
] as const)
  test(`settings: the old ${what} saved again is sent although the same one, sent at once when a connection breaks, gets no answer`, async () => {
    const saves = async (ids: readonly string[]) => {
      for (const id of ids) await press(id)
      await submit('channel-name')
    }
    await openOne()
    slow = /^PUT /
    await saves(first)
    await saves(back)
    lost = [path, () => {
      throw new TypeError('Failed to fetch')
    }]
    waits.splice(0)[0]!.go()
    await pass(500)
    const [second] = waits.splice(0)
    slow = null
    await saves(other)
    await saves(what === 'cooldown' ? back : other)
    lost = [path, () => {
      lost = null
      return says(502, { error: 'no answer here' })
    }]
    const before = said.length
    second!.go()
    await pass(12_000)
    assert.deepEqual([said.slice(before).filter((ask) => path.test(ask)).length, stage.shown, inWindow()], [1, [], ''])
  })

const breaksBetween = async (first: () => Promise<void>, between: () => Promise<void>, last: () => Promise<void>, answers: [RegExp, () => Response]) => {
  slow = /^PUT /
  await first()
  await submit('channel-name')
  await between()
  await submit('channel-name')
  lost = [/^PUT /, () => {
    throw new TypeError('Failed to fetch')
  }]
  waits.splice(0)[0]!.go()
  await pass(500)
  const atOnce = waits.splice(0)
  slow = null
  await last()
  await submit('channel-name')
  puts.length = 0
  lost = answers
  for (const { go } of atOnce) go()
  await pass(12_000)
  lost = null
  return atOnce.map(({ ask }) => ask.split('/slop/')[1]!)
}
const names = (name: string) => async () => type('channel-name', name)
const picksCooldown = (secs: number) => () => press(`channel-cooldown-${secs}`)

test('settings: a cooldown put back while the one sent at once is refused is not sent, and nothing is told', async () => {
  await openOne()
  const sent = await breaksBetween(names('news'), picksCooldown(30), picksCooldown(0), [/\/cooldown$/, () => says(403, { error: 'not allowed' })])
  assert.deepEqual([sent.sort(), puts.sort(), stage.shown, inWindow(), has('channel-name')], [['channels/one', 'channels/one/cooldown'], ['one "news"', 'one/cooldown 30'], [], '', false])
})

test('settings: a role taken back while the one sent at once is refused is not told, in a hidden channel', async () => {
  byOther({ hidden: true })
  await openOne()
  const picksRed = () => press('channel-role-red')
  const sent = await breaksBetween(names('news'), picksRed, picksRed, [/\/roles$/, () => says(404, { error: 'no such role' })])
  assert.deepEqual([sent.sort(), puts.sort(), stage.shown, inWindow(), has('channel-name')], [['channels/one', 'channels/one/roles'], ['one "news"', 'one/roles ["red"]'], [], '', false])
})

test('settings: a role taken back while the one sent at once is stored does not open a hidden channel to everyone when the name beside it is refused', async () => {
  byOther({ hidden: true })
  await openOne()
  const picksRed = () => press('channel-role-red')
  const nameAndRed = async () => {
    type('channel-name', 'second')
    await picksRed()
  }
  await breaksBetween(names('news'), nameAndRed, picksRed, [PUT_ONE, () => says(409, { error: 'name taken' })])
  assert.deepEqual([puts.sort(), inWindow()], [['one "second"', 'one "second"', 'one/roles ["red"]'], 'channel visibility and name not saved: pick everyone or a role, name taken'])
})

for (const [what, picks, put] of [
  ['cooldown', picksCooldown(30), 'one/cooldown 30'],
  ['role', () => press('channel-role-red'), 'one/roles ["red"]']
] as const)
  test(`settings: a ${what} stored by the save sent at once is not sent again when the name beside it is refused`, async () => {
    await openOne()
    await breaksBetween(async () => void (await picks()), names('second'), names('one'), [PUT_ONE, () => says(409, { error: 'name taken' })])
    assert.deepEqual([puts.sort(), stage.shown, inWindow(), has('channel-name')], [['one "second"', put], [], '', false])
  })

test('settings: a cooldown put back is sent when an older one broke off, though the one sent at once is refused', async () => {
  await openOne()
  await breaksBetween(picksCooldown(30), picksCooldown(15), picksCooldown(0), [/\/cooldown$/, () => {
    lost = null
    return says(403, { error: 'not allowed' })
  }])
  assert.deepEqual([puts, stage.shown, inWindow()], [['one/cooldown 15', 'one/cooldown 0'], [], ''])
})

test('settings: a cooldown put back is sent when the one sent at once got no answer', async () => {
  await openOne()
  await breaksBetween(names('news'), picksCooldown(30), picksCooldown(0), [/\/cooldown$/, () => {
    lost = null
    return says(502, { error: 'no answer here' })
  }])
  assert.deepEqual([puts.sort(), stage.shown, inWindow()], [['news/cooldown 0', 'one "news"', 'one/cooldown 30'], [], ''])
})

const mayOrder = async (channels: boolean, isMaker = true) => {
  room = { ...room, perms: { ...room.perms, channels }, ...(!isMaker && { channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, can_edit: false, can_delete: false } : one)) }) }
  heard({ what: 'seers' })
  await pass(300)
}
const picksRole = () => press('channel-role-red')
const REFUSES_NAME: [RegExp, () => Response] = [/^PUT .*\/channels\/one$/, () => says(409, { error: 'name taken' })]

test('settings: a cooldown that was not sent at once, because the power to set it was gone, is told and sent with the next save', async () => {
  await openOne()
  slow = /^PUT /
  await picksCooldown(30)()
  await submit('channel-name')
  await mayOrder(false)
  type('channel-name', 'news')
  await submit('channel-name')
  lost = [/^PUT /, () => {
    lost = REFUSES_NAME
    throw new TypeError('Failed to fetch')
  }]
  slow = null
  for (const { go } of waits.splice(0)) go()
  await pass(1000)
  lost = null
  assert.equal(inWindow(), 'channel cooldown and name not saved: not allowed, name taken')
  await mayOrder(true)
  puts.length = 0
  await nameAndSave('second')
  assert.deepEqual(puts.sort(), ['one "second"', 'one/cooldown 30'])
})

const WITHOUT_POWER = [
  ['a cooldown', 'channel cooldown', picksCooldown(30), 'one/cooldown 30'],
  ['a role', 'channel visibility', picksRole, 'one/roles ["red"]']
] as const

for (const [part, what, picks, put] of WITHOUT_POWER) {
  test(`settings: ${part} picked before the power to set it was gone is told when a name is saved, and nothing else is sent`, async () => {
    await openOne()
    await picks()
    await mayOrder(false)
    await nameAndSave('news')
    await pass(500)
    assert.deepEqual([puts, inWindow(), has('channel-name')], [['one "news"'], here(`${what} not saved: not allowed`), false])
  })

  test(`settings: ${part} picked before the power to set it was gone is told beside a refused name with a reason each, and sent once the power is back`, async () => {
    await openOne()
    await picks()
    await mayOrder(false)
    lost = REFUSES_NAME
    await nameAndSave('news')
    await pass(500)
    lost = null
    assert.equal(inWindow(), `${what} and name not saved: not allowed, name taken`)
    await mayOrder(true)
    puts.length = 0
    await nameAndSave('second')
    assert.deepEqual(puts.sort(), ['one "second"', put])
  })

  test(`settings: ${part} saved by the keys without the power to set it stays owed in the open form beside a stored name`, async () => {
    await openOne()
    await picks()
    await mayOrder(false)
    type('channel-name', 'news')
    await saveKey()
    await pass(500)
    assert.deepEqual([inWindow(), has('channel-name')], [`${what} not saved: not allowed`, true])
    await mayOrder(true)
    puts.length = 0
    type('channel-name', 'third')
    await saveKey()
    await pass(500)
    assert.deepEqual(puts.map((one) => one.replace(/^news/, 'one')).sort(), ['one "third"', put])
  })
}

for (const [part, picks, heardAs, later] of [
  ['a cooldown', picksCooldown(30), { cooldown: 30 }, { cooldown: 60 }],
  ['a role', picksRole, { roles: ['red'] }, { roles: ['blue'] }]
] as const) {
  test(`settings: ${part} saved without an answer and heard is not told by the next save beside a stored name`, async () => {
    await openOne()
    await picks()
    await saveLost(part === 'a role' ? 'roles' : 'cooldown', NO_ANSWER[0]![1])
    await elsewhere(heardAs as ByOther)
    await mayOrder(false)
    await nameAndSave('news')
    await pass(500)
    assert.deepEqual([puts.at(-1), inWindow(), stage.shown], ['one "news"', '', []])
  })

  test(`settings: ${part} saved without an answer and heard is not told as not allowed by the next save, and not sent over another owner's newer one`, async () => {
    await openOne()
    await picks()
    await saveLost(part === 'a role' ? 'roles' : 'cooldown', NO_ANSWER[0]![1])
    await elsewhere(heardAs as ByOther)
    await mayOrder(false)
    type('channel-name', 'news')
    lost = REFUSES_NAME
    await saveKey()
    await pass(500)
    lost = null
    assert.match(inWindow(), /^(channel name not saved: )?name taken$/)
    await mayOrder(true)
    await elsewhere(later as ByOther)
    puts.length = 0
    await nameAndSave('second')
    assert.deepEqual(puts, ['one "second"'])
  })
}

test('settings: a cooldown that was not sent at once without the power to set it is still told after one more save, and sent once the power is back', async () => {
  await openOne()
  slow = /^PUT /
  await picksCooldown(30)()
  await submit('channel-name')
  await mayOrder(false)
  await nameAndSave('news')
  lost = [/^PUT /, () => {
    lost = REFUSES_NAME
    throw new TypeError('Failed to fetch')
  }]
  await answerAll()
  await nameAndSave('third')
  await pass(500)
  lost = null
  assert.equal(inWindow(), 'channel cooldown and name not saved: not allowed, name taken')
  await mayOrder(true)
  puts.length = 0
  await nameAndSave('second')
  assert.deepEqual(puts.sort(), ['one "second"', 'one/cooldown 30'])
})

test('settings: a cooldown the server refused stays told when the next save was pressed without the power to set it', async () => {
  await openOne()
  slow = /^PUT /
  await picksCooldown(30)()
  await submit('channel-name')
  await mayOrder(false)
  await nameAndSave('news')
  lost = [/\/cooldown$/, () => says(403, { error: "you can't set a channel's cooldown" })]
  await answerAll()
  lost = null
  assert.equal(inWindow(), here("channel cooldown not saved: you can't set a channel's cooldown"))
})

const SEERS_NO = "you can't say who sees a channel"
for (const [what, answers, sent, words] of [
  ['who sees it is refused', [403], ['one/roles ["red"]', 'one/cooldown 30', 'one "news"'], `channel visibility not saved: ${SEERS_NO}`],
  ['the cooldown is refused', [200, 403], ['one/roles ["red"]', 'one/cooldown 30', 'one "news"'], `channel cooldown not saved: ${SEERS_NO}`],
  ['both are refused, each for its own reason', [403, 400], ['one/roles ["red"]', 'one/cooldown 30', 'one "news"'], `channel visibility and cooldown not saved: ${SEERS_NO}, reason 2`],
  ['who sees it is refused and the cooldown breaks', [403, 500], ['one/roles ["red"]', 'one/cooldown 30'], `channel visibility, cooldown and name not saved: ${SEERS_NO}, reason 2, reason 2`],
  ['who sees it is refused to a page that is logged out', [401], ['one/roles ["red"]', 'one/cooldown 30', 'one "news"'], `channel visibility not saved: ${SEERS_NO}`],
  ['who sees it is refused after too many tries', [429], ['one/roles ["red"]', 'one/cooldown 30', 'one "news"'], `channel visibility not saved: ${SEERS_NO}`],
  ['who sees it breaks', [500], ['one/roles ["red"]'], `channel changes not saved: ${SEERS_NO}`],
  ['the channel is gone', [404], ['one/roles ["red"]'], `channel changes not saved: ${SEERS_NO}`],
  ['the channel has changed', [409], ['one/roles ["red"]'], `channel changes not saved: ${SEERS_NO}`]
] as const)
  test(`settings: of who sees a channel, its cooldown and its name what can still be saved goes out: ${what}`, async () => {
    await openOne()
    await picksRole()
    await picksCooldown(30)()
    let n = 0
    lost = [/^PUT /, () => {
      const status = answers[n] ?? 200
      n += 1
      return status === 200 ? says(200, { channel: 'one', roles: ['red'], cooldown: 30 }) : says(status, { error: n === 1 || what === 'the cooldown is refused' ? SEERS_NO : `reason ${n}`, ...(status === 409 && { code: 'channel_changed' }) })
    }]
    await nameAndSave('news')
    await pass(1000)
    lost = null
    assert.deepEqual([[...new Set(puts)], has('channel-name'), inWindow()], [[...sent], true, words])
  })

for (const [part, pick, heardAs, later, put, after] of [
  ['cooldown', picksCooldown(30), { cooldown: 30 }, { cooldown: 60 }, 'one/cooldown 30', ['cooldown-60']],
  ['role', picksRole, { roles: ['red'] }, { roles: ['blue'] }, 'one/roles ["red"]', ['role-blue']]
] as [string, () => Promise<void>, ByOther, ByOther, string, string[]][])
  for (const [how, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
    test(`settings: a ${part} refused by the save sent at once although the page holds it counts as stored, saved with ${how}, and does not go over another owner's newer one`, async () => {
      await openOne()
      await pick()
      type('channel-name', 'news')
      slow = /^PUT /
      await save()
      await elsewhere(heardAs)
      lost = [/^PUT /, () => {
        lost = [/\/(roles|cooldown)$|\/one$/, () => says(said.at(-1)!.endsWith('/one') ? 409 : 403, { error: said.at(-1)!.endsWith('/one') ? 'name taken' : 'not allowed' })]
        throw new TypeError('Failed to fetch')
      }]
      await answerAll()
      lost = null
      assert.deepEqual(puts, [put, put, 'one "news"'])
      assert.match(inWindow(), /^(channel name not saved: )?name taken$/)
      await elsewhere(later)
      assert.deepEqual(lit(...after), [true])
      puts.length = 0
      await nameAndSave('second')
      assert.deepEqual([puts, has('channel-name'), inWindow()], [['one "second"'], false, ''])
    })

test('settings: a cooldown stored by the save sent at once follows another owner after who sees the channel was refused', async () => {
  await openOne()
  await picksRole()
  await picksCooldown(30)()
  lost = [/^PUT /, () => {
    lost = SEERS_REFUSED
    throw new TypeError('Failed to fetch')
  }]
  await saveKey()
  await pass(1000)
  lost = null
  await elsewhere({ cooldown: 60 })
  assert.deepEqual([lit('cooldown-30', 'cooldown-60', 'role-red'), keys.save!.dirty], [[false, true, true], true])
})

const ROLE_GONE: [RegExp, () => Response] = [/^PUT .*\/roles$/, () => says(404, { error: 'no such role', code: 'role_gone' })]
const deletes = (id: string) => (room = { ...room, roles: room.roles.filter((one) => one.id !== id) })
for (const how of ['in turn', 'at once'])
  for (const news of ['heard before the save', 'not heard'])
    for (const [where, starts, picks, litAfter, next] of [
      ["everyone's", {}, ['channel-role-red'], [true, false], []],
      ['hidden', { hidden: true }, ['channel-role-red'], [false, false], []],
      ['kept to blue and swapped', { roles: ['blue'] }, ['channel-role-blue', 'channel-role-red'], [false, true], []],
      ["everyone's, beside blue", {}, ['channel-role-red', 'channel-role-blue'], [false, true], ['roles ["blue"]']]
    ] as [string, ByOther, string[], boolean[], string[]][])
      test(`settings: a picked role that was deleted does not hold up the cooldown and the name, and is not sent again: a channel ${where}, ${how}, ${news}`, async () => {
        byOther(starts)
        await openOne()
        for (const pick of picks) await press(pick)
        await picksCooldown(30)()
        deletes('red')
        if (news === 'heard before the save') {
          heard({ what: 'unrole', id: 'red' })
          await pass(300)
        }
        lost = how === 'in turn' ? ROLE_GONE : [/^PUT /, () => {
          lost = ROLE_GONE
          throw new TypeError('Failed to fetch')
        }]
        await nameAndSave('news')
        await pass(1000)
        lost = null
        assert.deepEqual([puts.slice(-2).sort(), has('channel-name')], [['one "news"', 'one/cooldown 30'], true])
        assert.match(inWindow(), /^(channel visibility not saved: )?no such role$/)
        assert.deepEqual(lit('seers-everyone', 'role-blue'), litAfter)
        puts.length = 0
        await nameAndSave('second')
        await pass(500)
        const asks = where === 'hidden'
        assert.deepEqual([puts.map((put) => put.replace('news', 'one').replace('one/', '')), has('channel-name'), inWindow()], [[...next, 'one "second"'], asks, asks ? 'channel visibility not saved: pick everyone or a role' : ''])
      })

const ASKS_WHO = 'channel visibility not saved: pick everyone or a role'
for (const how of ['in turn', 'at once'])
  for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
    for (const [where, starts, gone] of [['hidden before', { hidden: true }, ['red']], ['hidden by the delete', { roles: ['blue'] }, ['red', 'blue']]] as [string, ByOther, string[]][])
      for (const [what, more, sent] of [
        ['nothing else', async () => undefined, []],
        ['another name', async () => type('channel-name', 'second'), ['one "second"']],
        ['another cooldown', () => press('channel-cooldown-60'), ['one/cooldown 60']]
      ] as [string, () => Promise<void>, string[]][])
        test(`settings: nothing is lit in a hidden channel once the picked role was deleted, and the next save asks who sees it: ${where}, ${how}, saved by ${by} with ${what}`, async () => {
          byOther(starts)
          await openOne()
          if (where === 'hidden by the delete') await press('channel-role-blue')
          await press('channel-role-red')
          await picksCooldown(30)()
          for (const id of gone) deletes(id)
          if (gone.includes('blue')) byOther({ hidden: true })
          lost = how === 'in turn' ? ROLE_GONE : [/^PUT /, () => {
            lost = ROLE_GONE
            throw new TypeError('Failed to fetch')
          }]
          await save()
          await pass(1000)
          lost = null
          assert.deepEqual([has('channel-name'), inWindow(), lit('seers-everyone')], [true, 'channel visibility not saved: no such role', [false]])
          puts.length = 0
          await more()
          await save()
          await pass(1000)
          assert.deepEqual([puts.splice(0), has('channel-name'), inWindow(), lit('seers-everyone')], [sent, true, ASKS_WHO, [false]])
          await press('channel-seers-everyone')
          await save()
          await pass(1000)
          assert.deepEqual([puts.map((put) => put.slice(put.indexOf('/'))), has('channel-name'), inWindow()], [['/roles []'], by === 'the keys', ''])
        })

const BREAKS: [RegExp, () => Response] = [/^PUT /, () => {
  lost = null
  throw new TypeError('Failed to fetch')
}]

for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
  for (const when of ['while that save is out', 'after it'])
    for (const [where, starts] of [["everyone's", {}], ['kept to blue', { roles: ['blue'] }]] as [string, ByOther][])
      test(`settings: a channel hidden ${when} asks who sees it at the next save when the picked role was deleted, and stores the name: ${where} before, saved by ${by}`, async () => {
        byOther(starts)
        await openOne()
        if (where !== "everyone's") await press('channel-role-blue')
        await picksRole()
        await picksCooldown(30)()
        deletes('red')
        slow = /^PUT /
        await save()
        await letsGo(ROLE_GONE)
        if (when === 'while that save is out') await elsewhere({ roles: [], hidden: true })
        await answerAll()
        if (when === 'after it') await elsewhere({ roles: [], hidden: true })
        assert.deepEqual([has('channel-name'), lit('seers-everyone', 'role-blue'), inWindow()], [true, [false, false], 'channel visibility not saved: no such role'])
        puts.length = 0
        type('channel-name', 'news')
        await save()
        await pass(1000)
        assert.deepEqual([puts, has('channel-name'), inWindow()], [['one "news"'], true, 'channel visibility not saved: pick everyone or a role'])
      })

for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
  for (const how of ['in turn', 'at once'])
    for (const [where, starts] of [["everyone's", {}], ['kept to blue', { roles: ['blue'] }]] as [string, ByOther][])
      test(`settings: a channel hidden after the form had followed another owner to a role asks nothing when the picked role was deleted before: ${where} at first, ${how}, saved by ${by}`, async () => {
        withGreenOne()
        byOther(starts)
        await openOne()
        if (where !== "everyone's") await press('channel-role-blue')
        await picksRole()
        await picksCooldown(30)()
        slow = /^PUT /
        await save()
        deletes('red')
        if (how === 'at once') await letsGo(BREAKS)
        await letsGo(ROLE_GONE)
        await answerAll()
        await elsewhere({ roles: ['green'], cooldown: 30 })
        assert.deepEqual(lit('seers-everyone', 'role-blue', 'role-green'), [false, false, true])
        await elsewhere({ roles: [], hidden: true })
        puts.length = 0
        type('channel-name', 'news')
        await save()
        await pass(1000)
        assert.deepEqual([puts, inWindow()], [['one "news"'], ''])
      })

test('settings: a channel hidden after a save that did not pick who sees it asks nothing at the next save', async () => {
  await openOne()
  await picksRole()
  deletes('red')
  lost = ROLE_GONE
  await saveKey()
  await pass(1000)
  lost = null
  await picksCooldown(30)()
  await saveKey()
  await pass(1000)
  await elsewhere({ roles: [], hidden: true })
  puts.length = 0
  await nameAndSave('news')
  await pass(1000)
  assert.deepEqual([puts, inWindow()], [['one "news"'], ''])
})

const WAITS = ['in turn', 'behind a save sent at once', 'sent at once itself'] as const
for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
  for (const second of WAITS)
    for (const [where, starts, picks, rest] of [
      ["everyone's, red alone", {}, ['red'], []],
      ["everyone's, red beside blue", {}, ['red', 'blue'], ['one/roles ["blue"]']],
      ['hidden, red alone', { hidden: true }, ['red'], []]
    ] as [string, ByOther, string[], string[]][])
      test(`settings: a second save pressed while the first is out does not take away that the picked role was deleted: a channel ${where}, the second ${second}, saved by ${by}`, async () => {
        byOther(starts)
        await openOne()
        for (const id of picks) await press(`channel-role-${id}`)
        slow = /^PUT /
        await save()
        deletes('red')
        type('channel-name', 'news')
        if (second === 'behind a save sent at once') await letsGo(BREAKS)
        await save()
        puts.length = 0
        await letsGo(ROLE_GONE)
        if (second === 'sent at once itself') await letsGo(BREAKS)
        await answerAll()
        assert.deepEqual([[...new Set(puts.slice(1))].sort(), has('channel-name'), propsAt('channel-name').value, inWindow()], [['one "news"', ...rest].sort(), true, 'news', 'channel visibility not saved: no such role'])
        assert.deepEqual(lit('seers-everyone', 'role-blue'), [where.startsWith('everyone') && picks.length === 1, picks.length === 2])
        puts.length = 0
        await picksCooldown(30)()
        await save()
        await pass(1000)
        const asks = where.startsWith('hidden')
        assert.deepEqual([puts, has('channel-name'), inWindow()], [['news/cooldown 30'], asks || by === 'the keys', asks ? 'channel visibility not saved: pick everyone or a role' : ''])
      })

const letOne = async (path: RegExp, answer: [RegExp, () => Response] | null) => {
  const held = waits.splice(0)
  lost = answer
  for (const one of held) if (path.test(one.ask)) one.go()
  await pass(500)
  lost = null
  waits.unshift(...held.filter((one) => !path.test(one.ask)))
}
const NO_SUCH_ROLE = 'channel visibility not saved: no such role'
for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const) {
  for (const how of ['in turn', 'at once'])
    for (const second of ['a name', 'nothing more', 'a name and then another name'])
      test(`settings: a picked role that was deleted is told when ${second} is saved after the role left the form, ${how}, saved by ${by}`, async () => {
        await openOne()
        await picksRole()
        await picksCooldown(30)()
        slow = /^PUT /
        await save()
        deletes('red')
        await elsewhere({})
        await letOne(/\/roles/, ROLE_GONE)
        assert.deepEqual([lit('seers-everyone', 'cooldown-30'), inWindow(), waits.length], [[true, true], '', 1])
        if (second !== 'nothing more') type('channel-name', 'news')
        await save()
        if (second === 'a name and then another name') {
          await letOne(/cooldown/, null)
          type('channel-name', 'third')
          await save()
        }
        if (how === 'at once') await letsGo(BREAKS)
        await answerAll()
        assert.deepEqual([has('channel-name'), lit('seers-everyone', 'cooldown-30'), inWindow(), puts.filter((put) => put.includes('/roles'))], [true, [true, true], NO_SUCH_ROLE, ['one/roles ["red"]']])
        await save()
        await pass(1000)
        assert.deepEqual([inWindow(), has('channel-name')], ['', by === 'the keys'])
      })

  for (const how of ['in turn', 'at once'])
    for (const [what, start, first, then, stored] of [
      ['taken off again', {}, ['role-red'], ['role-red'], []],
      ['changed for another role', {}, ['role-red'], ['role-red', 'role-blue'], ['one/roles ["blue"]']],
      ['changed for everyone', {}, ['role-red'], ['seers-everyone'], []],
      ['changed for everyone in a channel kept to a role', { roles: ['blue'] }, ['role-blue', 'role-red'], ['seers-everyone'], ['one/roles []']]
    ] as [string, ByOther, string[], string[], string[]][])
      test(`settings: a deleted role that was ${what} before the answer is not told once the newer pick is stored, ${how}, saved by ${by}`, async () => {
        byOther(start)
        await openOne()
        for (const id of first) await press(`channel-${id}`)
        slow = /^PUT /
        await save()
        for (const id of then) await press(`channel-${id}`)
        if (how === 'at once') await picksCooldown(30)()
        await save()
        deletes('red')
        await letsGo(ROLE_GONE)
        if (how === 'at once') await letsGo(BREAKS)
        await answerAll()
        assert.deepEqual([[...new Set(puts.slice(1).filter((put) => put.includes('/roles')))], inWindow(), stage.shown, has('channel-name')], [stored, '', [], by === 'the keys'])
      })

  test(`settings: a role stored in the place of a deleted one is not an unsaved pick of the form opened again, which closes or follows another owner, saved by ${by}`, async () => {
    withGreen()
    await openOne()
    await picksRole()
    slow = /^PUT /
    await save()
    await picksRole()
    await press('channel-role-green')
    await save()
    await press('channel-cancel')
    await press('channel-open-one')
    deletes('red')
    await letsGo(ROLE_GONE)
    await answerAll()
    assert.deepEqual([inWindow(), has('channel-name')], ['', by === 'the keys'])
    if (by === 'the button') return
    assert.deepEqual(lit('role-green'), [true])
    await elsewhere({ roles: ['blue'] })
    assert.deepEqual(lit('role-green', 'role-blue'), [false, true])
    puts.length = 0
    await nameAndSave('news')
    await pass(1000)
    assert.deepEqual(puts, ['one "news"'])
  })

  for (const [part, fill] of [
    ['cooldown', picksCooldown(30)],
    ['name', () => type('channel-name', 'news')]
  ] as const)
    test(`settings: a deleted role is told beside a ${part} whose second try is refused after the connection broke, saved by ${by}`, async () => {
      await openOne()
      await picksRole()
      await fill()
      slow = /^PUT /
      await save()
      deletes('red')
      await letOne(/\/roles/, ROLE_GONE)
      await letsGo(BREAKS)
      await letsGo(NOT_ALLOWED())
      await answerAll()
      assert.deepEqual([inWindow(), lit('seers-everyone')], [`channel visibility and ${part} not saved: no such role, not allowed`, [true]])
    })

  test(`settings: a deleted role that was told is not told again by a save pressed while the next one is out, saved by ${by}`, async () => {
    await openOne()
    await picksRole()
    deletes('red')
    lost = ROLE_GONE
    await save()
    await pass(1000)
    lost = null
    assert.equal(inWindow(), NO_SUCH_ROLE)
    slow = /^PUT /
    type('channel-name', 'news')
    await save()
    await picksCooldown(30)()
    await save()
    await answerAll()
    assert.deepEqual([puts.slice(1), inWindow(), has('channel-name')], [['one "news"', 'news/cooldown 30'], '', by === 'the keys'])
  })
}

for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
  for (const how of ['in turn', 'at once'])
    for (const [what, start, picks, more, litAfter, sent] of [
      ["in a channel that is everyone's", {}, ['red'], [], [true, false], []],
      ['in a channel kept to another role', { roles: ['blue'] }, ['red'], [], [false, true], []],
      ['beside another role', {}, ['red', 'blue'], [], [false, true], ['one/roles ["blue"]']],
      ['with another role pressed in the form opened again', {}, ['red'], ['blue'], [false, true], ['one/roles ["blue"]']]
    ] as [string, ByOther, string[], string[], boolean[], string[]][])
      test(`settings: a deleted role of the save before cancel leaves the form opened again, ${what}, and a name saved then does not send it, ${how}, saved by ${by}`, async () => {
        byOther(start)
        await openOne()
        for (const id of picks) await press(`channel-role-${id}`)
        slow = /^PUT /
        await save()
        await press('channel-cancel')
        await press('channel-open-one')
        for (const id of more) await press(`channel-role-${id}`)
        deletes('red')
        if (how === 'at once') await letsGo(BREAKS)
        await letsGo(ROLE_GONE)
        await answerAll()
        assert.deepEqual([lit('seers-everyone', 'role-blue'), inWindow()], [litAfter, NO_SUCH_ROLE])
        puts.length = 0
        type('channel-name', 'news')
        await save()
        await pass(1000)
        assert.deepEqual([[...new Set(puts)], inWindow(), has('channel-name')], [[...sent, 'one "news"'], '', by === 'the keys'])
      })

const SEERS_REFUSED: [RegExp, () => Response] = [/^PUT .*\/roles$/, () => says(403, { error: SEERS_NO })]
const withGreen = () => (room = { ...room, roles: [...room.roles, { ...room.roles[0]!, id: 'green', name: 'green', channels: [] as never }] })
for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const) {
  test(`settings: a role taken off after a save without an answer is still taken off when another one of that save was deleted, saved by ${by}`, async () => {
    withGreen()
    await openOne()
    for (const id of ['red', 'blue', 'green']) await press(`channel-role-${id}`)
    await saveLost('roles', NO_ANSWER[0]![1])
    await elsewhere({ roles: ['red', 'blue', 'green'] })
    await press('channel-role-blue')
    deletes('red')
    lost = ROLE_GONE
    await save()
    await pass(1000)
    lost = null
    assert.deepEqual([has('channel-name'), lit('role-blue', 'role-green'), inWindow()], [true, [false, true], 'channel visibility not saved: no such role'])
    parts.length = 0
    await save()
    await pass(1000)
    assert.deepEqual([parts, has('channel-name'), inWindow()], [[{ add: [], remove: ['blue'] }], by === 'the keys', ''])
  })

  test(`settings: a role heard as stored after a save without an answer, and then taken off by another owner, is not given back by the next save, saved by ${by}`, async () => {
    withGreen()
    await openOne()
    for (const id of ['red', 'blue', 'green']) await press(`channel-role-${id}`)
    await saveLost('roles', NO_ANSWER[0]![1])
    await elsewhere({ roles: ['red', 'blue', 'green'] })
    await press('channel-role-blue')
    await elsewhere({ roles: ['red', 'blue'] })
    parts.length = 0
    await save()
    await pass(1000)
    assert.deepEqual([parts, inWindow()], [[{ add: [], remove: ['blue'] }], ''])
  })

  test(`settings: everyone picked after a deleted role left the form is sent, when the save without an answer had stored the other role, saved by ${by}`, async () => {
    await openOne()
    await press('channel-role-red')
    await press('channel-role-blue')
    slow = /^PUT /
    await save()
    await letsGo(BREAKS)
    room = { ...room, roles: room.roles.map((one) => ({ ...one, channels: ['one'] })) as never }
    deletes('red')
    heard({ what: 'unrole', id: 'red' })
    await pass(300)
    await letsGo(ROLE_GONE)
    assert.deepEqual([has('channel-name'), lit('seers-everyone', 'role-blue'), inWindow()], [true, [false, true], 'channel visibility not saved: no such role'])
    slow = null
    puts.length = 0
    await press('channel-role-blue')
    await save()
    await pass(1000)
    assert.deepEqual([puts, has('channel-name'), inWindow()], [['one/roles []'], by === 'the keys', ''])
  })
}
const roleRefused = async (save: () => Promise<void>) => {
  await picksRole()
  await picksCooldown(30)()
  slow = /^PUT /
  lost = SEERS_REFUSED
  await save()
  waits.splice(0)[0]!.go()
  await pass(500)
  assert.deepEqual(waits.map(({ ask }) => ask.split('/slop/')[1]), ['channels/one/cooldown'])
}
const breaksNow = async () => {
  lost = BREAKS
  await answerAll()
  lost = null
}

for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
  for (const how of ['in turn', 'at once'])
    for (const [what, end, why] of [
      ['a broken database', () => says(503, { error: 'database error' }), 'database error'],
      ['no answer', () => { throw new DOMException('The operation timed out.', 'TimeoutError') }, 'no answer']
    ] as [string, () => Response, string][])
      test(`settings: the other roles of a pick with a deleted one are told with the reason of their own save, ${what}, ${how}, saved by ${by}`, async () => {
        await openOne()
        for (const id of ['role-red', 'role-blue', 'cooldown-30']) await press(`channel-${id}`)
        slow = /^PUT /
        await save()
        deletes('red')
        await elsewhere({})
        await letsGo(ROLE_GONE)
        type('channel-name', 'news')
        await save()
        await letsGo(how === 'at once' ? BREAKS : null)
        await letsGo([ROLES_PUT, end])
        await answerAll()
        assert.deepEqual([has('channel-name'), lit('role-blue'), inWindow()], [true, [true], `channel visibility ${how === 'in turn' ? 'and name ' : ''}not saved: ${why}`])
      })

test('settings: who sees a channel that was refused is not sent again when the connection breaks at the cooldown behind it, and the cooldown and the name are stored', async () => {
  await openOne()
  await roleRefused(() => nameAndSave('news'))
  await breaksNow()
  assert.deepEqual([puts.splice(0), has('channel-name'), propsAt('channel-name').value, lit('role-red', 'cooldown-30')], [['one/roles ["red"]', 'one/cooldown 30', 'one/cooldown 30', 'one "news"'], true, 'news', [true, true]])
  assert.equal(inWindow(), `channel visibility not saved: ${SEERS_NO}`)
  await submit('channel-name')
  await pass(500)
  assert.deepEqual([puts, has('channel-name'), inWindow()], [['news/roles ["red"]'], false, ''])
})

test('settings: a name that had not gone out behind a refused part still goes out when the page is left', async () => {
  await openOne()
  await roleRefused(() => nameAndSave('news'))
  globalThis.dispatchEvent(new Event('pagehide'))
  await answerAll()
  assert.deepEqual(puts, ['one/roles ["red"]', 'one/cooldown 30', 'one "news"'])
})

test('settings: who sees a channel that was refused counts as stored when another owner stores it before the connection breaks at the cooldown', async () => {
  await openOne()
  await roleRefused(() => submit('channel-name'))
  await elsewhere({ roles: ['red'] })
  await breaksNow()
  assert.deepEqual([puts, has('channel-name'), inWindow()], [['one/roles ["red"]', 'one/cooldown 30', 'one/cooldown 30'], false, ''])
})

test('settings: a role put back after a save without an answer and refused keeps its reason when the connection breaks at the cooldown', async () => {
  byOther({ roles: ['red'] })
  await openOne()
  await press('channel-seers-everyone')
  await saveLost('roles', NO_ANSWER[1]![1])
  puts.length = 0
  await roleRefused(() => submit('channel-name'))
  await breaksNow()
  assert.deepEqual([puts, has('channel-name')], [['one/roles ["red"]', 'one/cooldown 30', 'one/cooldown 30'], true])
  assert.equal(inWindow(), `channel visibility not saved: ${SEERS_NO}`)
})

test('settings: a cooldown that was refused is not sent again when the connection breaks at the name behind it', async () => {
  await openOne()
  await picksCooldown(30)()
  slow = /^PUT /
  lost = [/\/cooldown$/, () => says(403, { error: 'not allowed' })]
  await nameAndSave('news')
  waits.splice(0)[0]!.go()
  await pass(500)
  await breaksNow()
  assert.deepEqual([puts.splice(0), has('channel-name'), lit('cooldown-30')], [['one/cooldown 30', 'one "news"', 'one "news"'], true, [true]])
  assert.equal(inWindow(), 'channel cooldown not saved: not allowed')
})

for (const [what, first, pick, back, refusal, sent] of [
  ['cooldown', async () => type('channel-name', 'first'), picksCooldown(30), picksCooldown(0), [/\/cooldown$/, () => says(403, { error: 'not allowed' })], ['first/roles ["blue"]', 'first/roles ["blue"]']],
  ['name', picksCooldown(15), async () => type('channel-name', 'news'), async () => type('channel-name', 'one'), REFUSES_NAME, ['one/roles ["blue"]', 'one/roles ["blue"]']]
] as [string, () => Promise<void>, () => Promise<void>, () => Promise<void>, [RegExp, () => Response], string[]][])
  test(`settings: a ${what} refused at once and put back is not sent again when the next save breaks`, async () => {
    await openOne()
    slow = /^PUT /
    await first()
    await submit('channel-name')
    await pick()
    await picksRole()
    await submit('channel-name')
    lost = BREAKS
    waits.splice(0)[0]!.go()
    await pass(500)
    await back()
    await pickAndSave('channel-role-red', 'channel-role-blue')
    const atOnce = waits.splice(0)
    for (const [part, answer] of [[refusal[0], refusal], [/\/(one|cooldown)$/, null], [ROLES_PUT, BREAKS]] as const) {
      lost = answer && [...answer]
      for (const one of atOnce.filter(({ ask }) => part.test(ask))) {
        atOnce.splice(atOnce.indexOf(one), 1)
        one.go()
      }
      await pass(200)
    }
    assert.deepEqual(waits.map(({ ask }) => ask.split('/channels/')[1]), [sent[0]!.split(' ')[0]])
    puts.length = 0
    await breaksNow()
    assert.deepEqual([puts, inWindow(), stage.shown], [sent, '', []])
  })

for (const [how, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
  for (const [where, starts] of [['hidden', { hidden: true }], ['kept to a role', { roles: ['blue'] }]] as const)
    for (const first of ['in turn', 'at once'])
      test(`settings: a role refused ${first} in a channel ${where} and taken back before the connection breaks at the cooldown is not in doubt, saved with ${how}`, async () => {
        byOther(starts as unknown as ByOther)
        await openOne()
        if (first === 'in turn') await roleRefused(save)
        else {
          slow = /^PUT /
          await nameAndSave('first')
          await picksRole()
          await picksCooldown(30)()
          await save()
          lost = BREAKS
          waits.splice(0)[0]!.go()
          await pass(500)
          assert.equal(waits.length, 3)
        }
        await picksRole()
        type('channel-name', 'news')
        await save()
        if (first === 'at once') {
          const atOnce = waits.splice(0)
          const answers = (part: RegExp) => atOnce.find(({ ask }) => part.test(ask))!.go()
          lost = SEERS_REFUSED
          answers(ROLES_PUT)
          await pass(100)
          lost = null
          answers(PUT_ONE)
          await pass(100)
          lost = BREAKS
          answers(/\/cooldown$/)
          await pass(500)
          assert.deepEqual(waits.map(({ ask }) => ask.split('/slop/')[1]), ['channels/first/cooldown'])
        }
        puts.length = 0
        await breaksNow()
        assert.deepEqual([rolePuts(), puts.at(-1), inWindow(), stage.shown], [[], `${first === 'in turn' ? 'one' : 'first'} "news"`, '', []])
        if (!has('channel-name')) return
        puts.length = 0
        await nameKeyed('second')
        assert.deepEqual([puts.map((put) => put.replace('news', 'one')), inWindow()], [['one "second"'], ''])
      })

test('settings: a role whose first save got no answer stays in doubt when the same role is refused after it', async () => {
  byOther({ hidden: true })
  await openOne()
  await picksRole()
  lost = [ROLES_PUT, () => {
    lost = SEERS_REFUSED
    throw new TypeError('Failed to fetch')
  }]
  await saveKey()
  await pass(500)
  lost = null
  await picksRole()
  puts.length = 0
  parts.length = 0
  await nameKeyed('news')
  assert.deepEqual([puts, inWindow(), lit('seers-everyone', 'role-red')], [['one "news"'], 'channel visibility not saved: pick everyone or a role', [false, false]])
  await pass(600)
  await elsewhere({ roles: ['red', 'blue'], hidden: false })
  puts.length = 0
  await saveKey()
  await pass(500)
  assert.deepEqual([puts.length, parts], [1, [{ add: [], remove: ['red'] }]])
})

for (const [what, answers, words] of [
  ['the rest is stored', null, `channel visibility not saved: ${SEERS_NO}`],
  ['the name is refused', REFUSES_NAME, `channel visibility and name not saved: ${SEERS_NO}, name taken`]
] as const)
  test(`settings: a refused part keeps its own reason when the same save is pressed again while the rest is out, and ${what}`, async () => {
    await openOne()
    await roleRefused(() => nameAndSave('news'))
    await nameAndSave('second')
    await nameAndSave('news')
    lost = answers && [...answers]
    await answerAll()
    lost = null
    assert.deepEqual([puts, has('channel-name'), inWindow()], [['one/roles ["red"]', 'one/cooldown 30', 'one "news"'], true, words])
  })

test('settings: a refused part of a cancelled form keeps its reason when the form opened again saves a name and the connection breaks', async () => {
  await openOne()
  await roleRefused(() => submit('channel-name'))
  await press('channel-cancel')
  await press('channel-open-one')
  await nameAndSave('news')
  await breaksNow()
  assert.deepEqual([puts, inWindow(), has('channel-name')], [['one/roles ["red"]', 'one/cooldown 30', 'one/cooldown 30', 'one "news"'], `#news visibility not saved: ${SEERS_NO}`, false])
})

for (const [what, answer, words] of [
  ['refused', REFUSES_NAME, 'channel visibility and name not saved: changed somewhere else, name taken'],
  ['stored', null, 'channel visibility not saved: changed somewhere else']
] as const)
  test(`settings: who sees a channel that was changed somewhere else keeps that reason beside a name that is ${what}`, async () => {
    await openOne()
    slow = /^PUT /
    await picksCooldown(30)()
    await saveKey()
    await picksRole()
    await nameKeyed('news')
    lost = [ROLES_PUT, saveLeft]
    waits.splice(0, 1)[0]!.go()
    await pass(500)
    waits.splice(0, 1)[0]!.go()
    await pass(500)
    lost = answer && [...answer]
    await answerAll()
    lost = null
    assert.deepEqual([puts, has('channel-name'), inWindow()], [['one/cooldown 30', 'one/roles ["red"]', 'one "news"'], true, here(words, 'one')])
  })

test('settings: who sees a channel that was changed somewhere else beside a refused name is told as not allowed when it is held back later in the same line', async () => {
  await openOne()
  slow = /^PUT /
  await picksCooldown(30)()
  await saveKey()
  await picksRole()
  await nameKeyed('news')
  lost = [ROLES_PUT, saveLeft]
  waits.splice(0, 1)[0]!.go()
  await pass(500)
  waits.splice(0, 1)[0]!.go()
  await pass(500)
  lost = null
  await mayOrder(false)
  await nameKeyed('second')
  lost = [PUT_ONE, () => {
    lost = null
    return says(409, { error: 'name taken' })
  }]
  await answerAll()
  await pass(1000)
  assert.equal(inWindow(), 'channel visibility not saved: not allowed')
})

test('settings: a stored cooldown follows another owner after who sees the channel was refused', async () => {
  await openOne()
  await picksCooldown(30)()
  await saveKey()
  await elsewhere({ cooldown: 30 })
  await picksRole()
  lost = [ROLES_PUT, () => says(403, { error: SEERS_NO })]
  await saveKey()
  await pass(1000)
  lost = null
  await elsewhere({ cooldown: 60 })
  assert.deepEqual([lit('cooldown-30', 'cooldown-60', 'role-red'), keys.save!.dirty], [[false, true, true], true])
})

test('settings: a stored role follows another owner after the cooldown was refused', async () => {
  await openOne()
  await picksRole()
  await saveKey()
  await elsewhere({ roles: ['red'] })
  await picksCooldown(30)()
  lost = [/\/cooldown$/, () => says(403, { error: SEERS_NO })]
  await saveKey()
  await pass(1000)
  lost = null
  await elsewhere({ roles: ['blue'] })
  assert.deepEqual([lit('role-red', 'role-blue', 'cooldown-30'), keys.save!.dirty], [[false, true, true], true])
})

test('settings: who sees a channel that is refused although the page holds it stored already counts as stored', async () => {
  await openOne()
  await picksRole()
  slow = /^PUT /
  await nameAndSave('news')
  await elsewhere({ roles: ['red'] })
  lost = [ROLES_PUT, () => says(403, { error: SEERS_NO })]
  await answerAll()
  lost = null
  assert.deepEqual([puts, has('channel-name'), inWindow(), stage.shown], [['one/roles ["red"]', 'one "news"'], false, '', []])
})

test('settings: who sees a channel refused by the server keeps its reason when the next save was pressed without the power, and a cooldown that was never sent does not get it', async () => {
  await openOne()
  slow = /^PUT /
  await picksRole()
  await submit('channel-name')
  await picksCooldown(30)()
  await mayOrder(false)
  await nameAndSave('news')
  lost = [/\/roles$/, () => says(403, { error: "you can't say who sees a channel" })]
  await answerAll()
  lost = null
  assert.equal(inWindow(), here("channel visibility and cooldown not saved: you can't say who sees a channel, not allowed"))
})

test("settings: a role that was stored beside another owner's without an answer is not told as not allowed, and not given back once that owner took it away", async () => {
  await openOne()
  await picksRole()
  await saveLost('roles', NO_ANSWER[0]![1])
  await elsewhere({ roles: ['red', 'blue'] })
  await mayOrder(false)
  lost = REFUSES_NAME
  type('channel-name', 'news')
  await saveKey()
  await pass(500)
  lost = null
  assert.match(inWindow(), /^(channel name not saved: )?name taken$/)
  await mayOrder(true)
  await elsewhere({ roles: ['blue'] })
  puts.length = 0
  await nameAndSave('second')
  assert.deepEqual(puts, ['one "second"'])
})

for (const [part, picks] of [['cooldown', picksCooldown(30)], ['visibility', picksRole]] as const)
  for (const ends of ['stored', 'refused'])
    test(`settings: channel ${part} held back without the power to set it is not told when its channel is deleted while the last save is out, the name ${ends}`, async () => {
      await openOne()
      await picks()
      await mayOrder(false)
      slow = /^PUT /
      await nameAndSave('news')
      room = { ...room, channels: room.channels.filter((one) => one.name !== 'one') }
      heard({ what: 'unchannel', channel: 'one', uid: 'one' })
      if (ends === 'refused') lost = [/^PUT /, () => says(404, { error: 'no such channel' })]
      await answerAll()
      lost = null
      assert.doesNotMatch(inWindow(), /cooldown|visibility|allowed/)
    })

for (const [what, starts, picks, later] of [
  ['its last role taken off', { roles: ['red'] }, [picksRole], { roles: ['blue'] }],
  ['one role taken off for another', { roles: ['red', 'blue'] }, [picksRole, () => press('channel-role-green')], { roles: ['red', 'blue', 'green'] }]
] as const)
  test(`settings: a channel with ${what}, held back without the power, is told though another owner's change looks like a part of it`, async () => {
    room = { ...room, roles: [...room.roles, role('green')] }
    byOther(starts as unknown as ByOther)
    await openOne()
    for (const pick of picks) await pick()
    await elsewhere(later as unknown as ByOther)
    await mayOrder(false)
    await nameAndSave('news')
    await pass(500)
    assert.deepEqual([puts, inWindow()], [['one "news"'], here('channel visibility not saved: not allowed')])
  })

test('settings: a cooldown that was stored after a refusal and is held back later is not told with the reason of that refusal', async () => {
  await openOne()
  await picksCooldown(30)()
  lost = [/\/cooldown$/, () => {
    lost = null
    return says(429, { error: 'slow down' })
  }]
  slow = /^PUT /
  await submit('channel-name')
  await nameAndSave('news')
  await nameAndSave('second')
  waits.splice(0, 1)[0]!.go()
  await pass(500)
  waits.splice(0, 1)[0]!.go()
  await pass(500)
  await press('channel-cancel')
  await elsewhere({ cooldown: 0 })
  await press('channel-open-one')
  await picksCooldown(30)()
  await mayOrder(false)
  await submit('channel-name')
  await answerAll()
  assert.doesNotMatch(inWindow(), /slow down/)
})

test('settings: a cooldown picked again without the power to set it is told, though the same one was stored by the form before cancel', async () => {
  await openOne()
  slow = /^PUT .*\/channels\/one$/
  await picksCooldown(30)()
  await nameAndSave('news')
  await press('channel-cancel')
  await elsewhere({ cooldown: 0 })
  await press('channel-open-one')
  await picksCooldown(30)()
  await mayOrder(false)
  await submit('channel-name')
  await answerAll()
  assert.equal(inWindow(), here('channel cooldown not saved: not allowed'))
})

test('settings: a form without the power to answer does not stay open for a role from before cancel', async () => {
  byOther({ hidden: true })
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-role-red')
  await press('channel-cancel')
  await press('channel-open-one')
  await pickAndSave('channel-role-red')
  await elsewhere({ roles: ['red'], hidden: false })
  await mayOrder(false)
  await nameAndSave('second')
  breaksOnce()
  await answerAll()
  assert.deepEqual([inWindow(), has('channel-name')], [here('channel visibility not saved: not allowed'), false])
})

test('settings: a role that was not sent at once, because the power to set it was gone, is told and sent with the next save', async () => {
  await openOne()
  slow = /^PUT /
  await picksRole()
  await submit('channel-name')
  await mayOrder(false)
  type('channel-name', 'news')
  await submit('channel-name')
  lost = [/^PUT /, () => {
    lost = REFUSES_NAME
    throw new TypeError('Failed to fetch')
  }]
  slow = null
  for (const { go } of waits.splice(0)) go()
  await pass(1000)
  lost = null
  assert.equal(inWindow(), 'channel visibility and name not saved: not allowed, name taken')
  await mayOrder(true)
  puts.length = 0
  await nameAndSave('second')
  assert.deepEqual(puts.sort(), ['one "second"', 'one/roles ["red"]'])
})

const LANDED = [
  ['a cooldown', picksCooldown(30), { cooldown: 30 }, { cooldown: 60 }],
  ['a role', picksRole, { roles: ['red'] }, { roles: ['blue'] }]
] as const

for (const [part, picks, heardAs, later] of LANDED)
  for (const name of ['refused', 'stored'])
    test(`settings: ${part} that was stored and heard before the power to set it was gone is not sent over another owner's newer one, the name beside it ${name}`, async () => {
      await openOne()
      slow = /^PUT /
      await picks()
      await submit('channel-name')
      await elsewhere(heardAs as ByOther)
      await mayOrder(false)
      type('channel-name', 'news')
      await saveKey()
      lost = [/^PUT /, () => {
        lost = name === 'refused' ? REFUSES_NAME : null
        throw new TypeError('Failed to fetch')
      }]
      await answerAll()
      lost = null
      assert.equal(inWindow(), name === 'refused' ? 'channel name not saved: name taken' : '')
      await mayOrder(true)
      await elsewhere(later as ByOther)
      puts.length = 0
      await nameAndSave('second')
      assert.deepEqual(puts.map((put) => put.replace(/^news/, 'one')), ['one "second"'])
    })

test('settings: a role taken back while the power to set it was gone is asked about once it is back and the role is heard', async () => {
  byOther({ hidden: true })
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-role-red')
  await press('channel-cancel')
  await press('channel-open-one')
  await pickAndSave('channel-role-red')
  await mayOrder(false)
  type('channel-name', 'second')
  await saveKey()
  lost = [/^PUT /, () => {
    lost = null
    throw new TypeError('Failed to fetch')
  }]
  slow = null
  waits.splice(0)[0]!.go()
  await pass(1000)
  assert.equal(inWindow(), 'channel visibility not saved: not allowed')
  await mayOrder(true)
  await elsewhere({ roles: ['red'], hidden: false })
  await pass(600)
  puts.length = 0
  await submit('channel-name')
  assert.deepEqual([puts.filter((put) => put.includes('roles')), has('channel-name') && lit('role-red')], [[], [true]])
  assert.match(inWindow(), /pick everyone or a role$/)
})

test('settings: a role taken back without the power to set it is told as not allowed, and the form does not stay open for the question', async () => {
  byOther({ hidden: true })
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-role-red')
  await elsewhere({ roles: ['red'], hidden: false })
  await press('channel-role-red')
  await mayOrder(false)
  await nameAndSave('second')
  lost = [/^PUT /, () => {
    lost = null
    throw new TypeError('Failed to fetch')
  }]
  await answerAll()
  assert.deepEqual([inWindow(), has('channel-name')], [here('channel visibility not saved: not allowed'), false])
})

test('settings: a cooldown held back without the power to set it is not told once its channel is deleted', async () => {
  await openOne()
  await picksCooldown(30)()
  await mayOrder(false)
  slow = /^PUT /
  await nameAndSave('news')
  await nameAndSave('third')
  room = { ...room, channels: room.channels.filter((one) => one.name !== 'one') }
  heard({ what: 'unchannel', channel: 'one', uid: 'one' })
  await answerAll()
  assert.equal(inWindow(), '')
})

for (const ends of ['it is sent with the next save', 'it is told though the same is saved again meanwhile'])
  test(`settings: a cooldown put back or picked while the power to set it was gone, the name beside it stored: ${ends}`, async () => {
    const isBack = ends.startsWith('it is sent')
    await openOne()
    slow = /^PUT /
    await picksCooldown(30)()
    await saveKey()
    if (isBack) await picksCooldown(0)()
    await mayOrder(false)
    type('channel-name', 'news')
    await saveKey()
    lost = [/^PUT /, () => {
      throw new TypeError('Failed to fetch')
    }]
    waits.splice(0)[0]!.go()
    await pass(500)
    const held = waits.splice(0)
    slow = null
    lost = null
    if (!isBack) await saveKey()
    else byOther({ cooldown: 30 })
    await goAll(held)
    assert.equal(inWindow(), 'channel cooldown not saved: not allowed')
    if (!isBack) return
    await mayOrder(true)
    puts.length = 0
    type('channel-name', 'third')
    await saveKey()
    await pass(1000)
    assert.deepEqual(puts.filter((put) => put.includes('cooldown')).map((put) => put.split('/')[1]), ['cooldown 0'])
  })

test('settings: a cooldown and a name refused beside each other, both sent at once, are told with a reason each', async () => {
  await openOne()
  slow = /^PUT /
  await picksCooldown(30)()
  await submit('channel-name')
  type('channel-name', 'news')
  await submit('channel-name')
  lost = [/^PUT /, () => {
    throw new TypeError('Failed to fetch')
  }]
  waits.splice(0)[0]!.go()
  await pass(500)
  const held = waits.splice(0)
  slow = null
  for (const { ask, go } of held) {
    lost = ask.endsWith('/cooldown') ? [COOLDOWN_PUT, () => says(403, { error: 'not allowed' })] : REFUSES_NAME
    go()
    await pass(50)
  }
  await pass(1000)
  lost = null
  assert.equal(inWindow(), 'channel cooldown and name not saved: not allowed, name taken')
})

test('settings: the pick a role taken back asks for and a name refused beside it are told with a reason each', async () => {
  byOther({ hidden: true })
  await openOne()
  const offAndName = async () => {
    await picksRole()
    type('channel-name', 'second')
  }
  slow = /^PUT /
  await picksRole()
  await submit('channel-name')
  await offAndName()
  await submit('channel-name')
  lost = [/^PUT /, () => {
    throw new TypeError('Failed to fetch')
  }]
  waits.splice(0)[0]!.go()
  await pass(500)
  slow = null
  await elsewhere({ roles: ['red'], hidden: false })
  lost = REFUSES_NAME
  for (const { go } of waits.splice(0)) go()
  await pass(1000)
  lost = null
  assert.equal(inWindow(), 'channel visibility and name not saved: pick everyone or a role, name taken')
})

test('settings: a cooldown stored by the save sent at once beside a pick that is asked for is not sent again', async () => {
  byOther({ hidden: true })
  await openOne()
  slow = /^PUT /
  await picksRole()
  await picksCooldown(30)()
  await submit('channel-name')
  await picksRole()
  await submit('channel-name')
  lost = [/^PUT /, () => {
    lost = null
    throw new TypeError('Failed to fetch')
  }]
  slow = null
  puts.length = 0
  waits.splice(0)[0]!.go()
  await pass(1000)
  assert.match(inWindow(), /pick everyone or a role$/)
  await press('channel-seers-everyone')
  await submit('channel-name')
  assert.deepEqual([puts.filter((one) => one.startsWith('one/cooldown')), puts.at(-1), has('channel-name')], [['one/cooldown 30'], 'one/roles []', false])
})

test('settings: a cooldown stored by the save sent at once stays in the open form before its news comes', async () => {
  await openOne()
  slow = /^PUT /
  await picksCooldown(30)()
  await saveKey()
  lost = [/^PUT /, () => {
    lost = null
    throw new TypeError('Failed to fetch')
  }]
  slow = null
  waits.splice(0)[0]!.go()
  await pass(1000)
  assert.deepEqual([propsAt('channel-cooldown-30')['aria-pressed'], store.get(roomAtom)?.channels?.find(({ name }) => name === 'one')?.cooldown], [true, 30])
})

test('settings: a cooldown stored by the save sent at once and heard is not sent again with the next name', async () => {
  await openOne()
  slow = /^PUT /
  await picksCooldown(30)()
  await submit('channel-name')
  type('channel-name', 'news')
  await submit('channel-name')
  lost = [/^PUT /, () => {
    lost = REFUSES_NAME
    throw new TypeError('Failed to fetch')
  }]
  slow = null
  waits.splice(0)[0]!.go()
  await pass(1000)
  lost = null
  await elsewhere({ cooldown: 30 })
  puts.length = 0
  await nameAndSave('second')
  assert.deepEqual([puts, inWindow()], [['one "second"'], ''])
})

const savedThenHidden = async (atOnce: boolean, first: string, heardFirst: boolean) => {
  byOther({ roles: ['red'] })
  await openOne()
  slow = /^PUT /
  if (atOnce) {
    await pickAndSave('channel-cooldown-15')
    await press('channel-cancel')
    await press('channel-open-one')
  }
  await press(first)
  await submit('channel-name')
  if (heardFirst) await elsewhere({ roles: [], hidden: true })
  if (atOnce) {
    breaksOnce()
    waits.splice(0)[0]!.go()
    await pass(500)
  }
  byOther({ roles: [], hidden: true })
  lost = [/\/roles$/, () => says(200, { channel: 'one', roles: [], hidden: true })]
  await answeredInOrder()
  await pass(500)
  lost = null
}

for (const [what, first] of [['the last role taken off', 'channel-role-red'], ['everyone', 'channel-seers-everyone']] as const)
  for (const atOnce of [false, true])
    for (const heardFirst of [false, true]) {
      if (atOnce && heardFirst && first === 'channel-role-red') continue
      test(`settings: ${what} stored${atOnce ? ' at once' : ''} in a channel another owner hid${heardFirst ? ' before the answer' : ''} leaves a form that shows the role they keep it to next, and a role picked then is added to it`, async () => {
        room = { ...room, roles: [...room.roles, role('green')] }
        await savedThenHidden(atOnce, first, heardFirst)
        assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), [false, false, false])
        await elsewhere({ roles: ['blue'], hidden: false })
        assert.deepEqual([lit('seers-everyone', 'role-red', 'role-blue'), keys.save!.dirty], [[false, false, true], false])
        await press('channel-role-green')
        await submit('channel-name')
        await pass(500)
        assert.deepEqual([rolePuts().at(-1), parts.at(-1), has('channel-name'), inWindow()], ['one/roles ["blue","green"]', { add: ['green'], remove: [] }, false, ''])
      })
    }

test('settings: a role sent at once without an answer is asked about when it was taken back', async () => {
  byOther({ hidden: true })
  await openOne()
  await breaksBetween(names('news'), picksRole, picksRole, [ROLES_PUT, () => says(502, { error: 'no answer here' })])
  assert.deepEqual([puts.filter((one) => one.includes('/roles')), has('channel-name')], [['one/roles ["red"]'], true])
  assert.match(inWindow(), /pick everyone or a role$/)
})

test('settings: everyone stored by the save sent at once is not sent again when the name beside it is refused', async () => {
  byOther({ hidden: true })
  await openOne()
  await breaksBetween(() => press('channel-seers-everyone'), names('second'), names('one'), REFUSES_NAME)
  assert.deepEqual([puts.sort(), stage.shown, inWindow(), has('channel-name')], [['one "second"', 'one/roles []'], [], '', false])
})

test("settings: another owner's newer cooldown stays after yours was stored by the save sent at once beside a refused name", async () => {
  await openOne()
  slow = /^PUT /
  await picksCooldown(30)()
  await submit('channel-name')
  type('channel-name', 'news')
  await submit('channel-name')
  lost = [/^PUT /, () => {
    lost = REFUSES_NAME
    throw new TypeError('Failed to fetch')
  }]
  slow = null
  waits.splice(0)[0]!.go()
  await pass(1000)
  lost = null
  assert.match(inWindow(), /name taken$/)
  await elsewhere({ cooldown: 60 })
  puts.length = 0
  await nameAndSave('second')
  assert.deepEqual(puts, ['one "second"'])
})

test('settings: a press like the one sent at once is not sent again once that one is stored', async () => {
  await openOne()
  await breaksBetween(picksCooldown(30), picksCooldown(15), async () => undefined, [/^GET nothing$/, () => says(500, {})])
  assert.deepEqual([puts, stage.shown, inWindow(), has('channel-name')], [['one/cooldown 15'], [], '', false])
})

test('settings: a name saved again behind another one is sent once when it was refused before', async () => {
  await openOne()
  slow = /^PUT /
  for (const name of ['news', 'second', 'news']) {
    type('channel-name', name)
    await submit('channel-name')
  }
  slow = null
  lost = [PUT_ONE, () => says(409, { error: 'name taken' })]
  waits.splice(0)[0]!.go()
  await pass(1000)
  lost = null
  assert.deepEqual([windowSent().map(({ name }) => name), inWindow()], [['news'], 'channel name not saved: name taken'])
})

const refusesOnce = (status: number): [RegExp, () => Response] => [/^PUT .*\/channels\/\w+$/, () => {
  lost = null
  return says(status, { error: status === 502 ? 'no answer here' : 'name taken' })
}]
const numberedName = (name: string, save_seq: number) => ({ ...room, channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, name, save_seq } : one)) }) as never
const heardRenamed = async (from: string, name: string) => {
  room = ofOne({ name, uid: 'one' })
  heard({ what: 'channel_renamed', channel: from, name, uid: 'one' })
  await pass(300)
}

for (const ends of ['is answered', 'is left for another page'] as const)
  test(`settings: the first name saved again is sent though the page shows it, while a newer one of the channel window is still out, and ${ends}`, async () => {
    const { older, newer } = await settingsThenWindow(false)
    await shutOne(SHUT.edit)
    await press('group-manage-open')
    await pass(300)
    await press('manage-tab-channels')
    await press('channel-open-one')
    slow = /^PUT /
    await nameAndSave('news')
    windowSent()
    await heardRenamed('one', 'news')
    if (ends === 'is answered') older.go()
    else globalThis.dispatchEvent(new Event('pagehide'))
    await pass(500)
    slow = null
    const sent = windowSent().sort((a, b) => b.n - a.n)
    assert.deepEqual(sent.map(({ name }) => name), ends === 'is answered' ? ['news'] : ['news', 'newer'])
    for (const { go } of waits.splice(0, 1)) go()
    await pass(500)
    lost = leftBehind()
    newer.go()
    await pass(1000)
    assert.deepEqual([stage.shown, inWindow(), has('channel-name')], [[], '', false])
  })

const secondAtOnce = async () => {
  await openOne()
  slow = /^PUT /
  await nameAndSave('news')
  await nameAndSave('second')
  lost = [PUT_ONE, noLink]
  waits.splice(0)[0]!.go()
  await pass(500)
  lost = null
  slow = null
  await heardRenamed('one', 'news')
  windowSent()
  return waits.splice(0)[0]!
}

for (const [what, pick] of [['cooldown', 'channel-cooldown-30'], ['role', 'channel-role-red']] as const)
  for (const byKey of [false, true])
    test(`settings: the old name typed back in the form opened again is stored over a rename that waited behind the ${what} of its own save${byKey ? ', by key' : ''}`, async () => {
      await openOne()
      slow = /^PUT .*\/(cooldown|roles)$/
      type('channel-name', 'news')
      await press(pick)
      await submit('channel-name')
      const [part] = waits.splice(0)
      await press('channel-cancel')
      await press('channel-open-one')
      type('channel-name', 'on')
      type('channel-name', 'one')
      assert.equal(keys.save!.dirty, true)
      await (byKey ? saveKey() : submit('channel-name'))
      assert.deepEqual(windowSent(), [])
      slow = null
      part!.go()
      await pass(1000)
      assert.deepEqual([windowSent().map(({ name }) => name), stage.shown, inWindow(), has('channel-name')], [['news', 'one'], [], '', byKey])
    })

test('settings: a name only touched is not sent when the rename that waited behind a cooldown was refused', async () => {
  await openOne()
  slow = /^PUT .*\/cooldown$/
  type('channel-name', 'news')
  await press('channel-cooldown-30')
  await submit('channel-name')
  const [part] = waits.splice(0)
  await press('channel-cancel')
  await press('channel-open-one')
  type('channel-name', 'on')
  type('channel-name', 'one')
  await submit('channel-name')
  slow = null
  lost = refusesOnce(409)
  part!.go()
  await pass(1000)
  assert.deepEqual(windowSent().map(({ name }) => name), ['news'])
})

for (const when of ['while that one is out', 'after that one got no answer'] as const)
  test(`settings: the first name saved again ${when} is sent though the page shows it, when the second was sent at once`, async () => {
    const second = await secondAtOnce()
    const fails = async () => {
      lost = refusesOnce(502)
      second.go()
      await pass(12_000)
    }
    if (when !== 'while that one is out') await fails()
    await nameAndSave('news')
    if (when === 'while that one is out') await fails()
    await pass(1000)
    assert.deepEqual([windowSent().map(({ name }) => name), stage.shown, inWindow(), has('channel-name')], [['news'], [], '', false])
  })

const lostThenCooldownOut = async () => {
  await openOne()
  type('channel-name', 'news')
  await saveLost('one', () => says(503, { error: 'database error' }))
  await pass(12_000)
  await press('channel-cancel')
  await press('channel-open-one')
  slow = /^PUT /
  await press('channel-cooldown-30')
  await saveKey()
  windowSent()
  type('channel-name', 'on')
  type('channel-name', 'one')
}

for (const byKey of [false, true])
  test(`settings: the old name typed back while a cooldown is out is sent in turn after a rename without an answer${byKey ? ', by key' : ''}`, async () => {
    await lostThenCooldownOut()
    await (byKey ? saveKey() : submit('channel-name'))
    slow = null
    waits.splice(0)[0]!.go()
    await pass(1000)
    assert.deepEqual([windowSent().map(({ name }) => name), stage.shown, inWindow(), has('channel-name')], [['one'], [], '', byKey])
  })

for (const byKey of [false, true])
  for (const lostBefore of [true, false])
    test(`settings: another name saved and then the old one, both behind a cooldown, ${lostBefore ? 'send the old one once after a rename without an answer' : 'send no name when nothing else is on its way'}${byKey ? ', by key' : ''}`, async () => {
      await openOne()
      if (lostBefore) {
        type('channel-name', 'news')
        await saveLost('one', () => says(503, { error: 'database error' }))
        await pass(12_000)
        await press('channel-cancel')
        await press('channel-open-one')
      }
      slow = /^PUT .*\/cooldown$/
      await press('channel-cooldown-30')
      await saveKey()
      const [part] = waits.splice(0)
      type('channel-name', 'solo')
      await saveKey()
      type('channel-name', 'one')
      assert.deepEqual([keys.save!.dirty, propsAt('channel-save').disabled], [true, false])
      await (byKey ? saveKey() : submit('channel-name'))
      windowSent()
      slow = null
      part!.go()
      await pass(1000)
      assert.deepEqual([windowSent().map(({ name }) => name), inWindow(), has('channel-name')], [lostBefore ? ['one'] : [], '', byKey])
    })

test('settings: the old name typed back while a cooldown is out can be saved after it', async () => {
  await lostThenCooldownOut()
  slow = null
  waits.splice(0)[0]!.go()
  await pass(1000)
  assert.equal(keys.save!.dirty, true)
  await submit('channel-name')
  await pass(1000)
  assert.deepEqual([windowSent().map(({ name }) => name), inWindow(), has('channel-name')], [['one'], '', false])
})

test('settings: the first name saved again is not sent when the second, sent at once, is refused', async () => {
  const second = await secondAtOnce()
  await nameAndSave('news')
  lost = refusesOnce(409)
  second.go()
  await pass(1000)
  assert.deepEqual([windowSent(), stage.shown, inWindow()], [[], [], ''])
})

for (const [how, answer] of NO_ANSWER)
  for (const byKey of [false, true])
    test(`settings: the old name put back after ${how} is sent${byKey ? ' by key' : ''}`, async () => {
      await openOne()
      type('channel-name', 'news')
      await saveLost('one', answer)
      await pass(12_000)
      windowSent()
      type('channel-name', 'one')
      assert.equal(keys.save!.dirty, true)
      await (byKey ? saveKey() : submit('channel-name'))
      await pass(1000)
      assert.deepEqual([windowSent().map(({ name }) => name), stage.shown, inWindow(), has('channel-name')], [['one'], [], '', byKey])
      if (!byKey) return
      type('channel-name', 'other')
      type('channel-name', 'one')
      assert.equal(keys.save!.dirty, false)
    })

const shownAgainLost = async () => {
  const second = await secondAtOnce()
  lost = [/^PUT .*\/channels\/\w+$/, () => says(502, { error: 'no answer here' })]
  second.go()
  await pass(12_000)
  await nameAndSave('news')
  await pass(12_000)
  lost = null
  assert.deepEqual([...new Set(windowSent().map(({ name }) => name))], ['news'])
  if (has('channel-name')) await press('channel-cancel')
  puts.length = 0
}

test('settings: a name saved again without an answer while the page shows it stays a reason to send the name somebody else gave, typed back', async () => {
  await shownAgainLost()
  await heardRenamed('news', 'second')
  await heardRenamed('second', 'garden')
  await press('channel-open-garden')
  type('channel-name', 'other')
  type('channel-name', 'garden')
  assert.equal(keys.save!.dirty, true)
  await pickAndSave('channel-cooldown-30')
  await pass(1000)
  assert.deepEqual([puts, has('channel-name')], [['garden/cooldown 30', 'garden "garden"'], false])
})

test('settings: an older rename that may still land is found after the group got a new name', async () => {
  await openOne()
  type('channel-name', 'second')
  await saveLost('one', noLink)
  await pass(12_000)
  await press('channel-cancel')
  room = { ...room, title: 'pond', slug: 'pond-1' } as never
  heard({ what: 'title', title: 'pond', renamed_at: 1, slug: 'pond-1' })
  await pass(300)
  await press('channel-open-one')
  windowSent()
  await nameAndSave('one')
  await pass(1000)
  assert.deepEqual([windowSent().map(({ name }) => name), has('channel-name')], [['one'], false])
})

for (const atOnce of [false, true])
  for (const [what, starts, changes, picks] of [
    ['everyone pressed after another owner hid the channel', {}, [{ roles: [], hidden: true }], ['channel-seers-everyone']],
    ['a role and then everyone pressed after another owner kept a hidden channel to a role', { hidden: true }, [{ roles: [], hidden: false }, { roles: ['blue'] }], ['channel-role-red', 'channel-seers-everyone']]
  ] as [string, ByOther, ByOther[], string[]][])
    test(`settings: ${what} while a name is saved${atOnce ? ' at once' : ''} stays in the open form, and the next save sends it and closes the form`, async () => {
      byOther(starts)
      await openOne()
      slow = /^PUT /
      if (atOnce) {
        await pickAndSave('channel-cooldown-15')
        await press('channel-cancel')
        await press('channel-open-one')
      }
      await nameAndSave('news')
      for (const change of changes) await elsewhere(change)
      for (const id of picks) await press(id)
      if (atOnce) {
        breaksOnce()
        byOther({ cooldown: 15 })
      }
      await answeredInOrder()
      await pass(1000)
      assert.deepEqual([rolePuts(), has('channel-name'), has('channel-name') && lit('seers-everyone', 'role-red', 'role-blue'), keys.save?.dirty], [[], true, [true, false, false], true])
      await submit('channel-name')
      await pass(500)
      assert.deepEqual([rolePuts().map((put) => put.split(' ')[1]), has('channel-name'), inWindow()], [['[]'], false, ''])
    })

test('settings: an older rename without an answer leaves with a newer one the page shows, and a cooldown goes out alone', async () => {
  await openOne()
  type('channel-name', 'news')
  await saveLost('one', () => says(503, { error: 'database error' }))
  await pass(12_000)
  type('channel-name', 'second')
  await saveLost('one', () => says(502, { error: 'no answer here' }))
  await pass(12_000)
  await heardRenamed('one', 'second')
  if (!has('channel-name')) await press('channel-open-second')
  assert.equal(propsAt('channel-name').value, 'second')
  type('channel-name', 'secon')
  type('channel-name', 'second')
  assert.equal(keys.save!.dirty, false)
  puts.length = 0
  await pickAndSave('channel-cooldown-30')
  await pass(1000)
  assert.deepEqual([puts, inWindow(), has('channel-name')], [['second/cooldown 30'], '', false])
})

test('settings: a rename that is out stays a reason when the name the page shows was sent before it and after it', async () => {
  await nameLate()
  await pressAgain('name', 'second')
  await pressAgain('name', 'news')
  await shutOne(SHUT.edit)
  const [first, second, third] = waits.splice(0)
  slow = null
  lost = [/^(PUT .*\/channels\/one|GET .*\/groups\/slop)$/, () => says(502, { error: 'no answer here' })]
  third!.go()
  await pass(12_000)
  lost = null
  first!.go()
  await pass(500)
  await heardRenamed('one', 'news')
  await press('group-manage-open')
  await pass(300)
  await press('manage-tab-channels')
  await press('channel-open-news')
  type('channel-name', 'news')
  assert.equal(keys.save!.dirty, true)
  second!.go()
  await pass(1000)
  await shut()
})

test('settings: a rename without an answer that the page showed since is no reason to send the next name somebody else gave', async () => {
  await openOne()
  type('channel-name', 'news')
  await saveLost('one', noLink)
  await pass(12_000)
  await press('channel-cancel')
  await heardRenamed('one', 'news')
  await heardRenamed('news', 'garden')
  await press('channel-open-garden')
  type('channel-name', 'other')
  type('channel-name', 'garden')
  assert.equal(keys.save!.dirty, false)
})

for (const [what, pick] of [['cooldown', 'channel-cooldown-30'], ['role', 'channel-role-red']] as const)
  test(`settings: the first name saved again beside a ${what} is sent when the older rename is heard while the ${what} is out`, async () => {
    const second = await secondAtOnce()
    lost = refusesOnce(502)
    second.go()
    await pass(12_000)
    type('channel-name', 'news')
    await press(pick)
    slow = /^PUT .*\/(cooldown|roles)$/
    await submit('channel-name')
    await pass(300)
    const [part] = waits.splice(0)
    await heardRenamed('news', 'second')
    slow = null
    windowSent()
    part!.go()
    await pass(1000)
    assert.deepEqual([windowSent().map(({ name }) => name).filter(Boolean), stage.shown, inWindow(), has('channel-name')], [['news'], [], '', false])
  })

test('settings: a cooldown saved alone does not rename a channel another owner renames while it is out', async () => {
  await openOne()
  slow = /^PUT .*\/cooldown$/
  await pickAndSave('channel-cooldown-30')
  const [part] = waits.splice(0)
  await heardRenamed('one', 'garden')
  slow = null
  windowSent()
  part!.go()
  await pass(1000)
  assert.deepEqual([windowSent().filter(({ name }) => name), stage.shown, inWindow(), has('channel-name')], [[], [], '', false])
})

test('settings: a name nobody touched is not sent with a cooldown after a rename without an answer', async () => {
  await openOne()
  type('channel-name', 'news')
  await saveLost('one', noLink)
  await pass(12_000)
  await press('channel-cancel')
  await press('channel-open-one')
  puts.length = 0
  await pickAndSave('channel-cooldown-30')
  assert.deepEqual(puts, ['one/cooldown 30'])
})

const touchedAfterLost = async () => {
  await openOne()
  type('channel-name', 'news')
  await saveLost('one', () => says(503, { error: 'database error' }))
  await pass(12_000)
  await press('channel-cancel')
  await press('channel-open-one')
  type('channel-name', 'onee')
  type('channel-name', 'one')
  await press('channel-cooldown-30')
}

for (const [whose, heardName] of [["another owner's", 'garden'], ['her own lost', 'news']] as const)
  for (const byKey of [false, true])
    test(`settings: a name touched and put back after a rename without an answer follows ${whose} rename, and only the cooldown is sent${byKey ? ', by key' : ''}`, async () => {
      await touchedAfterLost()
      await heardRenamed('one', heardName)
      assert.equal(propsAt('channel-name').value, heardName)
      puts.length = 0
      await (byKey ? saveKey() : submit('channel-name'))
      await pass(1000)
      assert.deepEqual([puts, inWindow(), has('channel-name')], [[`${heardName}/cooldown 30`], '', byKey])
    })

for (const byKey of [false, true])
  test(`settings: a name touched and put back follows another owner's rename heard while a cooldown save is out that ends with a 503, and the next save does not send it${byKey ? ', by key' : ''}`, async () => {
    await touchedAfterLost()
    slow = /\/cooldown$/
    await (byKey ? saveKey() : submit('channel-name'))
    await heardRenamed('one', 'garden')
    const heardName = propsAt('channel-name').value
    lost = [/\/cooldown$/, () => says(503, { error: 'database error' })]
    slow = null
    waits.splice(0).forEach((one) => one.go())
    await pass(12_000)
    lost = null
    assert.deepEqual([heardName, propsAt('channel-name').value], ['garden', 'garden'])
    puts.length = 0
    windowSent()
    await (byKey ? saveKey() : submit('channel-name'))
    await pass(1000)
    assert.deepEqual([puts, windowSent()], [['garden/cooldown 30'], []])
  })

const savesOldNameBehindNews = async () => {
  await openOne()
  slow = /^PUT /
  type('channel-name', 'news')
  await press('channel-cooldown-30')
  await saveKey()
  await press('channel-cancel')
  await press('channel-open-one')
  type('channel-name', 'on')
  type('channel-name', 'one')
  await saveKey()
  windowSent()
  waits.splice(0)[0]!.go()
  await pass(500)
}
for (const [when, told] of [['before its answer', ['news']], ['and then the old one, both before their answers', ['news', 'one']], ['never', []]] as const)
  test(`settings: the old name saved over her own waiting rename stays in the box, that rename is heard ${when}`, async () => {
    await savesOldNameBehindNews()
    for (const [i, from] of ['one', 'news'].entries()) {
      if (told[i]) await heardRenamed(from, told[i])
      assert.equal(propsAt('channel-name').value, 'one')
      waits.splice(0).forEach((one) => one.go())
      await pass(500)
    }
    slow = null
    assert.deepEqual([windowSent().map(({ name }) => name), propsAt('channel-name').value, keys.save!.dirty, inWindow()], [['news', 'one'], 'one', false, ''])
    await submit('channel-name')
    await pass(500)
    assert.deepEqual([windowSent(), has('channel-name')], [[], false])
  })

test('settings: the old name saved behind a cooldown is sent with the next save although her own lost rename is heard meanwhile', async () => {
  await openOne()
  type('channel-name', 'news')
  await saveLost('one', () => says(503, { error: 'database error' }))
  await pass(12_000)
  await press('channel-cancel')
  await press('channel-open-one')
  slow = /\/cooldown$/
  await press('channel-cooldown-30')
  await saveKey()
  await press('channel-cancel')
  await press('channel-open-one')
  type('channel-name', 'on')
  type('channel-name', 'one')
  await saveKey()
  windowSent()
  await heardRenamed('one', 'news')
  assert.equal(propsAt('channel-name').value, 'one')
  await press('channel-cooldown-15')
  await submit('channel-name')
  slow = null
  waits.splice(0).forEach((one) => one.go())
  await pass(1000)
  assert.deepEqual([windowSent().map(({ name }) => name), has('channel-name'), inWindow()], [['one'], false, ''])
})

test('settings: a name touched while a cooldown save is out follows another owner who gives the channel the name she once saved', async () => {
  await openOne()
  await nameAndSave('news')
  await pass(1000)
  await heardRenamed('one', 'news')
  await heardRenamed('news', 'garden')
  await press('channel-open-garden')
  slow = /\/cooldown$/
  await press('channel-cooldown-30')
  await saveKey()
  type('channel-name', 'gardens')
  type('channel-name', 'garden')
  await heardRenamed('garden', 'news')
  assert.equal(propsAt('channel-name').value, 'news')
  slow = null
  puts.length = 0
  windowSent()
  waits.splice(0).forEach((one) => one.go())
  await pass(500)
  assert.deepEqual([puts, windowSent(), inWindow()], [['garden/cooldown 30'], [], ''])
})

for (const [then, shows] of [['brings her own rename', 'news'], ['brings another name, and then hers is given by another owner', 'pond'], ['fails, and a later one brings her own rename', 'news'], ['fails, and her own rename is heard', 'news']] as const)
  test(`settings: a name touched over a save while the read that follows her stored rename is out, and the read ${then}`, async () => {
    const renamed = (name: string, save_seq: number) => {
      room = { ...room, channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, name, save_seq } : one)) } as never
    }
    const hears = async (from: string, name: string, seq: number) => {
      renamed(name, seq)
      heard({ what: 'channel_renamed', channel: from, name, uid: 'one', seq })
      await pass(300)
    }
    room = counted()
    await nameLate('garden')
    await shutOne(SHUT.edit)
    await settingsRenames('news')
    const [hers, later] = waits.splice(0)
    lost = [PUT_ONE, () => says(200, channelOf('garden', { uid: 'one', save_seq: 8 }))]
    hers!.go()
    await hears('one', 'garden', 8)
    slow = /^GET .*\/slop$/
    lost = [PUT_ONE, () => says(200, channelOf('news', { uid: 'one', save_seq: 9 }))]
    later!.go()
    await pass(1000)
    lost = null
    const reads = waits.splice(0)
    assert.equal(reads.length, 1)
    if (!has('channel-name')) await press('channel-open-garden')
    assert.equal(propsAt('channel-name').value, 'garden')
    puts.length = 0
    slow = /\/cooldown$/
    await press('channel-cooldown-30')
    await saveKey()
    type('channel-name', 'gardens')
    type('channel-name', 'garden')
    if (then.startsWith('fails')) {
      lost = [/^GET .*\/slop$/, () => says(500, { error: 'not now' })]
      reads[0]!.go()
      await pass(300)
      lost = null
      assert.equal(propsAt('channel-name').value, 'garden')
      if (then.endsWith('heard')) await hears('garden', 'news', 9)
      else {
        renamed('news', 9)
        heard({ what: 'role_order' } as never)
        await pass(300)
      }
    } else {
      renamed(shows, shows === 'news' ? 9 : 10)
      reads[0]!.go()
      await pass(300)
    }
    assert.equal(propsAt('channel-name').value, shows)
    if (shows === 'pond') {
      type('channel-name', 'ponds')
      type('channel-name', 'pond')
      await hears('pond', 'news', 11)
      assert.equal(propsAt('channel-name').value, 'news')
    }
    if (shows === 'news') {
      await press('channel-cooldown-60')
      windowSent()
      await saveKey()
    }
    slow = null
    waits.splice(0).forEach((one) => one.go())
    await pass(1000)
    if (shows === 'news') assert.deepEqual([puts, windowSent(), inWindow()], [['garden/cooldown 30', 'news/cooldown 60'], [], ''])
  })

for (const byKey of [false, true])
  test(`settings: a name touched while a cooldown save is out follows another owner who gives the channel a name she stored and the page never showed${byKey ? ', by key' : ''}`, async () => {
    room = counted()
    await openOne()
    slow = PUT_ONE
    type('channel-name', 'news')
    await saveKey()
    room = { ...room, channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, name: 'garden', save_seq: 14 } : one)) } as never
    heard({ what: 'channel_renamed', channel: 'one', name: 'garden', uid: 'one', seq: 14 })
    await pass(300)
    slow = null
    lost = [PUT_ONE, () => says(200, channelOf('news', { uid: 'one', save_seq: 9 }))]
    waits.splice(0).forEach((one) => one.go())
    await pass(1000)
    lost = null
    if (!has('channel-name')) await press('channel-open-garden')
    assert.equal(propsAt('channel-name').value, 'garden')
    slow = /\/cooldown$/
    await press('channel-cooldown-30')
    await saveKey()
    type('channel-name', 'gardens')
    type('channel-name', 'garden')
    room = { ...room, channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, name: 'news', save_seq: 15 } : one)) } as never
    heard({ what: 'channel_renamed', channel: 'garden', name: 'news', uid: 'one', seq: 15 })
    await pass(300)
    assert.equal(propsAt('channel-name').value, 'news')
    slow = null
    waits.splice(0).forEach((one) => one.go())
    await pass(500)
    windowSent()
    puts.length = 0
    if (!has('channel-name')) await press('channel-open-news')
    await press('channel-cooldown-15')
    await (byKey ? saveKey() : submit('channel-name'))
    await pass(1000)
    assert.deepEqual([puts, windowSent(), inWindow()], [['news/cooldown 15'], [], ''])
  })

for (const when of ['before', 'after'] as const)
  test(`settings: another owner's rename heard ${when} her own older one went out leaves the old name she saved in the box until that save is refused, she is told, and a name typed then is sent over it`, async () => {
    room = counted()
    await openOne()
    slow = /^PUT /
    type('channel-name', 'news')
    await press('channel-cooldown-30')
    await saveKey()
    await press('channel-cancel')
    await press('channel-open-one')
    type('channel-name', 'on')
    type('channel-name', 'one')
    await saveKey()
    windowSent()
    const cooldownStored = async () => {
      waits.splice(0)[0]!.go()
      await pass(500)
    }
    if (when === 'after') await cooldownStored()
    room = { ...room, channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, name: 'garden', save_seq: 9 } : one)) } as typeof room
    heard({ what: 'channel_renamed', channel: 'one', name: 'garden', uid: 'one', seq: 9 })
    await settle()
    assert.equal(propsAt('channel-name').value, 'one')
    if (when === 'before') await cooldownStored()
    assert.equal(propsAt('channel-name').value, 'one')
    lost = [/^PUT .*\/channels\/\w+$/, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
    const seen = wholePuts.splice(0).map(({ body }) => [body.name, (body as { turn: { seen: number } }).turn.seen])
    await answeredInOrder()
    seen.push(...wholePuts.splice(0).map(({ body }) => [body.name, (body as { turn: { seen: number } }).turn.seen]))
    lost = null
    assert.deepEqual([seen, propsAt('channel-name').value, keys.save!.dirty, inWindow()], [[['news', 7], ['one', 7]], 'garden', false, 'channel name not saved: changed somewhere else'])
    await nameAndSave('second')
    await pass(500)
    assert.deepEqual([windowSent().map(({ name }) => name), has('channel-name')], [['second'], false])
  })

const keyedName = async (name: string, refused = false) => {
  await openOne()
  type('channel-name', name)
  if (refused) lost = refusesOnce(409)
  await saveKey()
  await pass(1000)
  lost = null
  if (!refused) await heardRenamed('one', name)
}
for (const byKey of [false, true])
  test(`settings: after a rename without an answer and a later one left unwritten the name, touched and put back, follows another owner's rename, and only the cooldown is sent${byKey ? ', by key' : ''}`, async () => {
    const hears = async (from: string, name: string, seq: number) => {
      room = { ...room, channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, name, save_seq: seq } : one)) } as never
      heard({ what: 'channel_renamed', channel: from, name, uid: 'one', seq })
      await pass(300)
    }
    room = counted()
    await openOne()
    type('channel-name', 'news')
    lost = [PUT_ONE, () => says(502, { error: 'no answer here' })]
    await saveKey()
    await pass(12_000)
    type('channel-name', 'second')
    slow = PUT_ONE
    await saveKey()
    await hears('one', 'garden', 12)
    slow = null
    lost = leftBehind()
    waits.splice(0).forEach((one) => one.go())
    await pass(1000)
    lost = null
    if (!has('channel-name')) await press('channel-open-garden')
    assert.equal(propsAt('channel-name').value, 'garden')
    type('channel-name', 'gardens')
    type('channel-name', 'garden')
    await press('channel-cooldown-30')
    await hears('garden', 'pond', 14)
    assert.equal(propsAt('channel-name').value, 'pond')
    windowSent()
    puts.length = 0
    await (byKey ? saveKey() : submit('channel-name'))
    await pass(1000)
    assert.deepEqual([puts, windowSent(), inWindow()], [['pond/cooldown 30'], [], ''])
  })

for (const broke of [true, false])
  for (const saves of ['once the later one is heard', 'while the later one is out'] as const)
    for (const byKey of [false, true])
      test(`settings: a name typed again while her first save of it is out${broke ? ', sent at once,' : ''} stays hers over her own later rename and is sent when saved ${saves}${byKey ? ', by key' : ''}`, async () => {
        await openOne()
        slow = /^PUT /
        type('channel-name', 'news')
        await saveKey()
        if (broke) {
          lost = [/^PUT /, () => {
            lost = null
            throw new TypeError('Failed to fetch')
          }]
          waits.splice(0)[0]!.go()
          await pass(500)
        }
        type('channel-name', 'second')
        await saveKey()
        type('channel-name', 'news')
        await heardRenamed('one', 'news')
        waits.splice(0, 1)[0]!.go()
        await pass(1000)
        assert.deepEqual([windowSent().at(-1)!.name, propsAt('channel-name').value, keys.save!.dirty], ['second', 'news', true])
        const save = () => (byKey ? saveKey() : submit('channel-name'))
        const isEarly = saves === 'while the later one is out'
        if (isEarly) await save()
        await heardRenamed('news', 'second')
        slow = null
        waits.splice(0).forEach((one) => one.go())
        await pass(1000)
        if (!isEarly) {
          assert.deepEqual([propsAt('channel-name').value, keys.save!.dirty], ['news', true])
          await save()
          await pass(1000)
        }
        assert.deepEqual([windowSent().map(({ name }) => name), inWindow()], [['news'], ''])
      })

const AFTER_ITS_SAVE: [string, string, () => Promise<void>][] = [
  ['stored by the keys', 'news', () => keyedName('news')],
  ['refused', 'one', () => keyedName('news', true)],
  ['stored by a save sent at once', 'news', async () => {
    await openOne()
    slow = /^PUT /
    await press('channel-cooldown-15')
    await saveKey()
    type('channel-name', 'news')
    await saveKey()
    lost = [/^PUT /, () => {
      throw new TypeError('Failed to fetch')
    }]
    waits.splice(0)[0]!.go()
    await pass(500)
    lost = null
    slow = null
    waits.splice(0).forEach((one) => one.go())
    await pass(1000)
    await heardRenamed('one', 'news')
  }]
]
for (const [how, name, saves] of AFTER_ITS_SAVE)
  for (const touched of [false, true])
    for (const byKey of [false, true]) {
      if (how === 'refused' && !touched) continue
      test(`settings: after a rename was ${how} the name${touched ? ', touched and put back,' : ''} follows another owner's rename, and only the cooldown is sent${byKey ? ', by key' : ''}`, async () => {
        await saves()
        if (touched) {
          type('channel-name', `${name}s`)
          type('channel-name', name)
        }
        await press('channel-cooldown-30')
        await heardRenamed(name, 'garden')
        assert.equal(propsAt('channel-name').value, 'garden')
        puts.length = 0
        await (byKey ? saveKey() : submit('channel-name'))
        await pass(1000)
        assert.deepEqual([puts, inWindow(), has('channel-name')], [['garden/cooldown 30'], '', byKey])
      })
    }

for (const touched of ['before', 'while'] as const)
  for (const byKey of [false, true])
    test(`settings: a name touched and put back ${touched} a cooldown save is out follows another owner's rename, and the next save does not send it${byKey ? ', by key' : ''}`, async () => {
      const touch = () => {
        type('channel-name', 'onee')
        type('channel-name', 'one')
      }
      await openOne()
      if (touched === 'before') touch()
      slow = /^PUT .*\/cooldown$/
      await press('channel-cooldown-30')
      await saveKey()
      const [part] = waits.splice(0)
      if (touched === 'while') touch()
      await heardRenamed('one', 'garden')
      assert.equal(propsAt('channel-name').value, 'garden')
      slow = null
      part!.go()
      await pass(1000)
      puts.length = 0
      if (!has('channel-name')) await press('channel-open-garden')
      await press('channel-cooldown-60')
      await (byKey ? saveKey() : submit('channel-name'))
      await pass(1000)
      assert.deepEqual([puts, inWindow(), has('channel-name')], [['garden/cooldown 60'], '', byKey])
    })

for (const byKey of [false, true]) {
  const how = byKey ? ', by key' : ''

  test(`settings: a name touched while a cooldown save is out follows a rename heard after that save ended, and the next save does not send it${how}`, async () => {
    await openOne()
    slow = /^PUT .*\/cooldown$/
    await press('channel-cooldown-30')
    await saveKey()
    const [part] = waits.splice(0)
    type('channel-name', 'onee')
    type('channel-name', 'one')
    slow = null
    part!.go()
    await pass(1000)
    await heardRenamed('one', 'garden')
    if (!has('channel-name')) await press('channel-open-garden')
    assert.equal(propsAt('channel-name').value, 'garden')
    puts.length = 0
    await press('channel-cooldown-60')
    await (byKey ? saveKey() : submit('channel-name'))
    await pass(1000)
    assert.deepEqual([puts, inWindow(), has('channel-name')], [['garden/cooldown 60'], '', byKey])
  })

  test(`settings: the old name typed back and saved behind a waiting rename is sent when another owner's rename is heard meanwhile${how}`, async () => {
    await openOne()
    slow = /^PUT .*\/cooldown$/
    await press('channel-cooldown-30')
    await saveKey()
    const [part] = waits.splice(0)
    type('channel-name', 'solo')
    await saveKey()
    type('channel-name', 'one')
    assert.equal(keys.save!.dirty, true)
    await (byKey ? saveKey() : submit('channel-name'))
    await heardRenamed('one', 'garden')
    puts.length = 0
    slow = null
    part!.go()
    await pass(1000)
    assert.deepEqual([puts, inWindow(), has('channel-name')], [['one/cooldown 30', 'garden "one"'], '', byKey])
  })
}

test('settings: a name typed on purpose after a rename without an answer stays over another rename and is sent', async () => {
  await touchedAfterLost()
  type('channel-name', 'second')
  await heardRenamed('one', 'garden')
  assert.equal(propsAt('channel-name').value, 'second')
  puts.length = 0
  await submit('channel-name')
  await pass(1000)
  assert.deepEqual([puts, has('channel-name')], [['garden/cooldown 30', 'garden "second"'], false])
})

test('settings: the old name put back in the form whose rename got no answer stays when another rename is heard, and is sent', async () => {
  await openOne()
  type('channel-name', 'news')
  await saveLost('one', noLink)
  await pass(12_000)
  type('channel-name', 'one')
  await heardRenamed('one', 'garden')
  assert.equal(propsAt('channel-name').value, 'one')
  puts.length = 0
  await submit('channel-name')
  await pass(1000)
  assert.deepEqual([puts, has('channel-name')], [['garden "one"'], false])
})

for (const leaves of [false, true])
  for (const byKey of [false, true])
    test(`settings: the old name saved over her own waiting rename is the one sent at once when ${leaves ? 'the page is left' : 'the connection breaks'}${byKey ? ', by key' : ''}`, async () => {
      const first = async () => {
        type('channel-name', 'news')
        await pickAndSave('channel-cooldown-30')
      }
      const again = async () => {
        type('channel-name', 'on')
        type('channel-name', 'one')
        await (byKey ? saveKey() : submit('channel-name'))
      }
      if (leaves) {
        await openOne()
        slow = /^PUT /
        await first()
        await press('channel-cancel')
        await press('channel-open-one')
        await again()
        windowSent()
        await pageEnds()
      } else {
        const held = await carriedAtOnce(first, again)
        await goAll(held)
      }
      assert.deepEqual(windowSent().map(({ name }) => name), ['one'])
      assert.ok(puts.some((put) => put.endsWith('/cooldown 30')))
    })
test('settings: a rename that is out stays a reason when the older save of the shown name was found stored by a look at the group', async () => {
  await nameLate()
  await pressAgain('name', 'second')
  await shutOne(SHUT.edit)
  await press('group-manage-open')
  await pass(300)
  await press('manage-tab-channels')
  await press('channel-open-one')
  await nameAndSave('news')
  const [first, second, third] = waits.splice(0)
  slow = null
  lost = [PUT_ONE, () => says(502, { error: 'no answer here' })]
  third!.go()
  await pass(12_000)
  room = ofOne({ name: 'news', uid: 'one' })
  first!.go()
  await pass(12_000)
  lost = null
  assert.equal(propsAt('channel-name').value, 'news')
  assert.equal(keys.save!.dirty, true)
  windowSent()
  await nameAndSave('news')
  await pass(1000)
  assert.deepEqual(windowSent().map(({ name }) => name), ['news'])
  second!.go()
  await pass(1000)
})

for (const [lostBy, answer] of [['a 502', () => says(502, { error: 'no answer here' })], ['a 500', () => says(500, { error: 'broke' })], ['a lost link', noLink]] as const)
  test(`channel window: left open after two saves without an answer, the name of the first, shown meanwhile and saved again, does not count as saved after ${lostBy}`, async () => {
    await arrive('/groups/slop')
    await press('channel-edit-one')
    for (const name of ['news', 'second']) {
      type('channel-edit-name', name)
      lost = [PUT_ONE, () => says(502, { error: 'no answer here' })]
      await submit('channel-edit-name')
      await pass(12_000)
      lost = null
    }
    await heardRenamed('one', 'news')
    type('channel-edit-name', 'news')
    lost = [/^PUT /, answer]
    await submit('channel-edit-name')
    await pass(12_000)
    lost = null
    assert.deepEqual([has(SHUT.edit), stage.shown.length, propsAt('channel-edit-name').value, propsAt('channel-edit-submit').disabled], [true, 1, 'news', false])
    windowSent()
    await submit('channel-edit-name')
    await pass(1000)
    assert.deepEqual([windowSent().map(({ name }) => name), has(SHUT.edit)], [['news'], false])
  })

for (const [lostBy, answer] of [['a 502', () => says(502, { error: 'no answer here' })], ['a 500', () => says(500, { error: 'broke' })], ['a lost link', noLink]] as const)
  test(`channel window: another owner's name typed while her own rename is out that gets no answer, and saved then, does not count as saved after ${lostBy}`, async () => {
    await arrive('/groups/slop')
    await press('channel-edit-one')
    type('channel-edit-name', 'second')
    slow = PUT_ONE
    await submit('channel-edit-name')
    await heardRenamed('one', 'garden')
    type('channel-edit-name', 'garden')
    slow = null
    lost = [PUT_ONE, () => says(502, { error: 'no answer here' })]
    waits.splice(0).forEach((one) => one.go())
    await pass(12_000)
    assert.equal(has(SHUT.edit), true)
    lost = [/^PUT /, answer]
    await submit('channel-edit-name')
    await pass(12_000)
    lost = null
    assert.deepEqual([has(SHUT.edit), stage.shown.length, propsAt('channel-edit-name').value, propsAt('channel-edit-submit').disabled], [true, 1, 'garden', false])
    windowSent()
    await submit('channel-edit-name')
    await pass(1000)
    assert.deepEqual([windowSent().map(({ name }) => name), has(SHUT.edit)], [['garden'], false])
  })

const newsSecondNews = async (from: 'window' | 'settings') => {
  await nameLate()
  await pressAgain('name', 'second')
  if (from === 'window') await pressAgain('name', 'news')
  else {
    await shutOne(SHUT.edit)
    await press('group-manage-open')
    await pass(300)
    await press('manage-tab-channels')
    await press('channel-open-one')
    await nameAndSave('news')
  }
  const [first, second, third] = waits.splice(0)
  slow = null
  return { first: first!, second: second!, third: third! }
}
for (const [lostBy, answer] of [['a 502', () => says(502, { error: 'no answer here' })], ['a 500', () => says(500, { error: 'broke' })], ['a lost link', noLink]] as const)
  for (const from of ['window', 'settings'] as const)
    test(`${from === 'window' ? 'channel window' : 'settings'}: a name she stored before and saves again under another owner's does not count as saved after ${lostBy} while a rename between the two is out`, async () => {
      await arrive('/groups/slop')
      await press('channel-edit-one')
      type('channel-edit-name', 'news')
      await submit('channel-edit-name')
      await pass(500)
      await heardRenamed('one', 'news')
      await heardRenamed('news', 'garden')
      await press('channel-edit-garden')
      slow = /^PUT /
      type('channel-edit-name', 'second')
      await submit('channel-edit-name')
      await shutOne(SHUT.edit)
      if (from === 'window') {
        await press('channel-edit-garden')
        type('channel-edit-name', 'news')
        await submit('channel-edit-name')
      } else {
        await press('group-manage-open')
        await pass(300)
        await press('manage-tab-channels')
        await press('channel-open-garden')
        await nameAndSave('news')
      }
      const [second, third] = waits.splice(0)
      slow = null
      await heardRenamed('garden', 'news')
      lost = [/^PUT /, answer]
      third!.go()
      await pass(12_000)
      lost = null
      const box = from === 'window' ? 'channel-edit-name' : 'channel-name'
      assert.equal(propsAt(box).value, 'news')
      windowSent()
      await submit(box)
      await pass(1000)
      assert.deepEqual([windowSent().map(({ name }) => name), has(box)], [['news'], false])
      second!.go()
      await pass(1000)
    })
for (const [whose, lands] of [['her own older save of it', true], ['another owner', false]] as const)
  for (const [lostBy, answer] of [['a 502', () => says(502, { error: 'no answer here' })], ['a 500', () => says(500, { error: 'broke' })]] as const) {
    test(`channel window: a name shown because of ${whose} does not count as saved after ${lostBy} while a rename between the two is out`, async () => {
      const { first, second, third } = await newsSecondNews('window')
      if (lands) {
        first.go()
        await pass(500)
      }
      await heardRenamed('one', 'news')
      lost = [PUT_ONE, answer]
      third.go()
      await pass(12_000)
      lost = null
      assert.deepEqual([has(SHUT.edit), stage.shown.length, propsAt('channel-edit-name').value, propsAt('channel-edit-submit').disabled], [true, 1, 'news', false])
      windowSent()
      await submit('channel-edit-name')
      await pass(1000)
      assert.deepEqual([windowSent().map(({ name }) => name), has(SHUT.edit)], [['news'], false])
      second.go()
      await pass(1000)
    })
    test(`settings: a name shown because of ${whose} does not count as saved after ${lostBy} while a rename between the two is out`, async () => {
      const { first, second, third } = await newsSecondNews('settings')
      if (lands) {
        first.go()
        await pass(500)
      }
      await heardRenamed('one', 'news')
      lost = [PUT_ONE, answer]
      third.go()
      await pass(12_000)
      lost = null
      assert.match(inWindow(), /^channel name not saved: /)
      assert.deepEqual([propsAt('channel-name').value, keys.save!.dirty], ['news', true])
      windowSent()
      await submit('channel-name')
      await pass(1000)
      assert.deepEqual([windowSent().map(({ name }) => name), has('channel-name'), inWindow()], [['news'], false, ''])
      second.go()
      await pass(1000)
    })
  }

const ONE_UNREAD = /^(PUT .*\/channels\/one|GET .*\/groups\/slop)$/
const windowAgain = async (name: string, byKey: boolean) => {
  type('channel-edit-name', name)
  assert.equal(keys.save!.dirty, true)
  assert.equal(propsAt('channel-edit-submit').disabled, false)
  await (byKey ? saveKey() : submit('channel-edit-name'))
}

for (const byKey of [false, true]) {
  const how = byKey ? ', by key' : ''

  for (const older of ['of the window', 'of settings'] as const)
    test(`channel window: the first name saved again is sent once though the page shows it, while a newer rename ${older} is still out${how}`, async () => {
      await nameLate()
      await shutOne(SHUT.edit)
      if (older === 'of the window') {
        await press('channel-edit-one')
        type('channel-edit-name', 'second')
        await submit('channel-edit-name')
        await shutOne(SHUT.edit)
      } else {
        await press('group-manage-open')
        await pass(300)
        await press('manage-tab-channels')
        await press('channel-open-one')
        await nameAndSave('second')
        await shut()
      }
      const [first, second] = waits.splice(0)
      slow = null
      first!.go()
      await pass(500)
      await heardRenamed('one', 'news')
      windowSent()
      await press('channel-edit-news')
      await windowAgain('news', byKey)
      await pass(500)
      assert.deepEqual([windowSent().map(({ name }) => name), has(SHUT.edit)], [['news'], byKey])
      lost = leftBehind()
      second!.go()
      await pass(1000)
      lost = null
      assert.deepEqual([windowSent().length, stage.shown], [0, []])
      if (!byKey) return
      assert.equal(keys.save!.dirty, false)
      await shutOne(SHUT.edit)
    })

  for (const [lostBy, answer] of NO_ANSWER)
    test(`channel window: the old name put back after ${lostBy} is sent when the group cannot be read${how}`, async () => {
      await nameLate()
      slow = null
      lost = [ONE_UNREAD, answer]
      await land()
      await pass(12_000)
      lost = null
      windowSent()
      const before = stage.shown.length
      await windowAgain('one', byKey)
      await pass(1000)
      assert.deepEqual([windowSent().map(({ name }) => name), stage.shown.slice(before), has(SHUT.edit)], [['one'], [], byKey])
      if (!byKey) return
      type('channel-edit-name', 'other')
      type('channel-edit-name', 'one')
      assert.equal(keys.save!.dirty, false)
      await shutOne(SHUT.edit)
    })
}

const OWED_LOST: [string, () => Response][] = [
  ['a 500', () => says(500, { error: 'broke' })],
  ['a 502', () => says(502, { error: 'no answer here' })],
  ['a lost link', noLink],
  ['a 429', () => says(429, { error: 'slow down' })]
]
for (const [lostBy, answer] of OWED_LOST)
  for (const beside of [false, true])
    test(`channel window: a name sent only because an older rename may still land is not counted as stored after ${lostBy}${beside ? ', an about beside it' : ''}`, async () => {
      await nameLate()
      await pressAgain('name', 'second')
      await shutOne(SHUT.edit)
      const [first] = waits.splice(0)
      slow = null
      first!.go()
      await pass(500)
      await heardRenamed('one', 'news')
      await press('channel-edit-news')
      type('channel-edit-name', 'news')
      if (beside) type('channel-edit-about', 'words')
      lost = [/^PUT /, answer]
      await submit('channel-edit-name')
      await pass(12_000)
      lost = null
      assert.deepEqual([has(SHUT.edit), stage.shown.length, propsAt('channel-edit-name').value, propsAt('channel-edit-submit').disabled], [true, 1, 'news', false])
      windowSent()
      await submit('channel-edit-name')
      await pass(1000)
      assert.deepEqual([windowSent().map(({ name }) => name), has(SHUT.edit)], [['news'], false])
    })

test('channel window: the name the page shows is not sent once the older rename was refused', async () => {
  await nameLate()
  await pressAgain('name', 'second')
  await shutOne(SHUT.edit)
  const [first, second] = waits.splice(0)
  slow = null
  first!.go()
  await pass(500)
  await heardRenamed('one', 'news')
  windowSent()
  await press('channel-edit-news')
  type('channel-edit-name', 'news')
  lost = refusesOnce(409)
  second!.go()
  await pass(1000)
  await submit('channel-edit-name')
  await pass(500)
  assert.deepEqual([windowSent(), propsAt('channel-edit-submit').disabled, keys.save!.dirty], [[], true, false])
  await shutOne(SHUT.edit)
})

const newsOverNews = async (theirs: boolean) => {
  await nameLate()
  await pressAgain('name', 'second')
  await shutOne(SHUT.edit)
  const [first, second] = waits.splice(0)
  slow = null
  first!.go()
  await pass(500)
  room = ofOne({ name: 'news', uid: 'one', save_seq: 12 })
  heard({ what: 'channel_renamed', channel: 'one', name: 'news', uid: 'one', seq: 12 })
  await pass(300)
  await press('channel-edit-news')
  type('channel-edit-name', 'news')
  assert.equal(keys.save!.dirty, true)
  if (theirs) {
    room = numberedName('garden', 14)
    heard({ what: 'channel_renamed', channel: 'news', name: 'garden', uid: 'one', seq: 14 })
    await pass(300)
  }
  return async () => {
    lost = [/^PUT /, () => says(200, channelOf('second', { uid: 'one', save_seq: 11 }))]
    second!.go()
    await pass(500)
    lost = null
    windowSent()
  }
}

for (const [how, save] of [['the button', () => submit('channel-edit-name')], ['the keys', saveKey]] as const) {
  test(`channel window: the shown name typed over itself follows the name somebody else gave, and ${how} has nothing to send`, async () => {
    const secondEnds = await newsOverNews(true)
    const shows = () => [propsAt('channel-edit-title').children, propsAt('channel-edit-name').value, propsAt('channel-edit-submit').disabled, keys.save!.dirty, stage.shown]
    assert.deepEqual(shows(), ['edit #garden', 'garden', true, false, []])
    await secondEnds()
    await save()
    await pass(500)
    assert.deepEqual([windowSent(), has(SHUT.edit), ...shows()], [[], true, 'edit #garden', 'garden', true, false, []])
    await shutOne(SHUT.edit)
  })

  test(`channel window: a name typed again after the box took the name somebody else gave is sent by ${how}`, async () => {
    const secondEnds = await newsOverNews(true)
    await secondEnds()
    type('channel-edit-name', 'news')
    await save()
    await pass(500)
    assert.deepEqual([windowSent().map(({ name }) => name), stage.shown], [['news'], []])
    if (has(SHUT.edit)) await shutOne(SHUT.edit)
  })

  test(`channel window: a save by ${how} whose reason ended before the press sends nothing${how === 'the button' ? ' and closes' : ''}`, async () => {
    const secondEnds = await newsOverNews(false)
    await secondEnds()
    assert.equal(propsAt('channel-edit-submit').disabled, false)
    await save()
    await pass(500)
    assert.deepEqual([windowSent(), has(SHUT.edit), stage.shown], [[], how === 'the keys', []])
    if (how === 'the keys') await shutOne(SHUT.edit)
  })

  for (const doubt of [false, true])
    test(`channel window: a name only touched is not sent by ${how} beside an about once somebody else renamed the channel${doubt ? ', an older rename without an answer' : ''}`, async () => {
      if (doubt) {
        await nameLate()
        slow = null
        lost = [ONE_UNREAD, noLink]
        await land()
        await pass(12_000)
        lost = null
        await shutOne(SHUT.edit)
      } else await arrive('/groups/slop')
      const before = stage.shown.length
      await press('channel-edit-one')
      type('channel-edit-name', 'onee')
      type('channel-edit-name', 'one')
      await heardRenamed('one', 'garden')
      assert.deepEqual([propsAt('channel-edit-name').value, propsAt('channel-edit-submit').disabled], ['garden', true])
      type('channel-edit-about', 'words')
      windowSent()
      await save()
      await pass(500)
      assert.deepEqual([windowSent().map(({ name, about }) => [name, about]), stage.shown.slice(before), has(SHUT.edit)], [[[undefined, 'words']], [], how === 'the keys'])
      if (has(SHUT.edit)) await shutOne(SHUT.edit)
    })

  for (const typedAt of ['before', 'after'] as const)
    test(`channel window: the old name typed back ${typedAt} the page heard this window's own rename without an answer is sent by ${how}`, async () => {
      await nameLate()
      slow = null
      lost = [ONE_UNREAD, noLink]
      await land()
      await pass(12_000)
      lost = null
      windowSent()
      if (typedAt === 'before') type('channel-edit-name', 'one')
      await heardRenamed('one', 'news')
      if (typedAt === 'after') type('channel-edit-name', 'one')
      assert.deepEqual([propsAt('channel-edit-name').value, propsAt('channel-edit-submit').disabled], ['one', false])
      await save()
      await pass(500)
      assert.deepEqual([windowSent().map(({ name }) => name), has(SHUT.edit)], [['one'], how === 'the keys'])
      if (has(SHUT.edit)) await shutOne(SHUT.edit)
    })
}

const leftWhileRead = async () => {
  room = counted()
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-name', 'news')
  slow = /^GET .*\/slop$/
  lost = leftBehind()
  await submit('channel-edit-name')
  await pass(500)
  lost = null
  type('channel-edit-name', 'one')
  heard({ what: 'channel_renamed', channel: 'one', name: 'garden', uid: 'one', seq: 12 })
  await pass(300)
  assert.deepEqual([propsAt('channel-edit-name').value, propsAt('channel-edit-submit').disabled], ['garden', true])
  return async () => {
    room = numberedName('keepers', 14)
    slow = null
    waits.splice(0).forEach((one) => one.go())
    await pass(500)
    assert.equal(propsAt('channel-edit-title').children, 'edit #keepers')
  }
}

test('channel window: a box that took a name while the read after a refused save is out takes the name that read brings', async () => {
  const lands = await leftWhileRead()
  await lands()
  assert.deepEqual([propsAt('channel-edit-name').value, propsAt('channel-edit-submit').disabled], ['keepers', true])
  await shutOne(SHUT.edit)
})

test('channel window: a name typed while the read after a refused save is out stays when that read lands, and is sent', async () => {
  const lands = await leftWhileRead()
  type('channel-edit-name', 'pond')
  await lands()
  assert.deepEqual([propsAt('channel-edit-name').value, propsAt('channel-edit-submit').disabled], ['pond', false])
  wholePuts.length = 0
  await submit('channel-edit-name')
  await pass(500)
  const [{ body }] = wholePuts as [{ body: { name: string; turn: { parts: { name: { seen: number } } } } }]
  assert.deepEqual([body.name, body.turn.parts.name.seen, has(SHUT.edit)], ['pond', 14, false])
})

test('channel window: a rename without an answer that the page showed since is no reason to send the next name somebody else gave', async () => {
  await nameLate()
  slow = null
  lost = [ONE_UNREAD, noLink]
  await land()
  await pass(12_000)
  lost = null
  await shutOne(SHUT.edit)
  await heardRenamed('one', 'news')
  await heardRenamed('news', 'garden')
  await press('channel-edit-garden')
  type('channel-edit-name', 'other')
  type('channel-edit-name', 'garden')
  assert.deepEqual([keys.save!.dirty, propsAt('channel-edit-submit').disabled], [false, true])
  await shutOne(SHUT.edit)
})

test('channel window: a name nobody touched is not sent with an about after a rename without an answer', async () => {
  await nameLate()
  slow = null
  lost = [ONE_UNREAD, noLink]
  await land()
  await pass(12_000)
  lost = null
  await shutOne(SHUT.edit)
  windowSent()
  await press('channel-edit-one')
  assert.equal(propsAt('channel-edit-submit').disabled, true)
  type('channel-edit-about', 'words')
  await submit('channel-edit-about')
  await pass(500)
  assert.deepEqual([windowSent().map(({ name, about }) => [name, about]), has(SHUT.edit)], [[[undefined, 'words']], false])
})

const windowLost = async (answer: () => Response) => {
  await nameLate()
  slow = null
  lost = [PUT_ONE, answer]
  await land()
  await pass(12_000)
  lost = null
  windowSent()
}

for (const [how, answer] of NO_ANSWER)
  for (const byKey of [false, true])
    test(`channel window: the old name put back after ${how} is sent once although the group still shows it${byKey ? ', by key' : ''}`, async () => {
      await windowLost(answer)
      const before = stage.shown.length
      await windowAgain('one', byKey)
      await pass(1000)
      assert.deepEqual([windowSent().map(({ name }) => name), stage.shown.slice(before), has(SHUT.edit)], [['one'], [], byKey])
      if (!byKey) return
      type('channel-edit-name', 'other')
      type('channel-edit-name', 'one')
      assert.equal(keys.save!.dirty, false)
      await shutOne(SHUT.edit)
    })

test('settings: the shown name saved after a rename of the channel window got no answer is sent, although the group still shows it', async () => {
  await windowLost(() => says(503, { error: 'database error' }))
  await shutOne(SHUT.edit)
  await press('group-manage-open')
  await pass(300)
  await press('manage-tab-channels')
  await press('channel-open-one')
  await nameAndSave('one')
  await pass(1000)
  assert.deepEqual([windowSent().map(({ name }) => name), inWindow(), has('channel-name')], [['one'], '', false])
})

test('channel window: a press of both that is itself the last one stored tells its doubt when its second try gets no answer', async () => {
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-name', 'news')
  type('channel-edit-about', 'words')
  slow = /^PUT /
  await submit('channel-edit-about')
  const [first] = waits.splice(0)
  room = ofOne({ name: 'news', about: 'old' })
  lost = [PUT_ONE, () => {
    throw new TypeError('Load failed')
  }]
  first!.go()
  await pass(1000)
  const [second] = waits.splice(0)
  slow = null
  room = named('theirs', 'words')
  lost = [PUT_ONE, () => says(502, { error: 'no answer here' })]
  second!.go()
  await pass(12_000)
  lost = null
  assert.match(stage.shown.join(), /save #\w+: no answer here/)
  if (has(SHUT.edit)) await shutOne(SHUT.edit)
})

const GROUP_READ = /^GET \/api\/groups\/slop(\?|$)/
const PUT_ONE = /^PUT .*\/channels\/one$/
const COOLDOWN_PUT = /^PUT .*\/cooldown$/
const ROLES_PUT = /^PUT .*\/roles$/
const pickAndSave = async (...ids: string[]) => {
  for (const id of ids) await press(id)
  await submit('channel-name')
}
const nameAndSave = async (name: string) => {
  type('channel-name', name)
  await submit('channel-name')
}
const carriedAtOnce = async (first: () => Promise<void>, reopened: () => Promise<void>) => {
  await openOne()
  slow = /^PUT /
  await first()
  await press('channel-cancel')
  await press('channel-open-one')
  await reopened()
  lost = [/^PUT /, () => {
    throw new TypeError('Failed to fetch')
  }]
  waits.splice(0)[0]!.go()
  await pass(500)
  lost = null
  slow = null
  puts.length = 0
  return waits.splice(0)
}
const goAll = async (held: { go: () => void }[], ms = 1000) => {
  for (const { go } of held) go()
  await pass(ms)
}

for (const hidden of [false, true])
  for (const ends of ['is stored', 'gets no answer'] as const)
    test(`settings: a role${hidden ? ' of a hidden channel' : ''} saved before cancel, sent at once with the save of the form opened again, stays when that ${ends} and only the cooldown is saved next`, async () => {
      if (hidden) room = { ...room, channels: room.channels.map((one) => (one.name === 'one' ? channelOf('one', { hidden: true }) : one)) }
      const held = await carriedAtOnce(() => pickAndSave('channel-role-red'), () => pickAndSave('channel-cooldown-30'))
      assert.deepEqual(held.map(({ ask }) => ask.split('/').at(-1)), ['roles', 'cooldown'])
      await pickAndSave('channel-cooldown-60')
      if (ends !== 'is stored')
        lost = [ROLES_PUT, () => {
          lost = null
          return says(502, { error: 'no answer here' })
        }]
      await goAll(held, 12_000)
      assert.deepEqual(puts, ['one/roles ["red"]', 'one/cooldown 30', 'one/cooldown 60'])
      assert.deepEqual([stage.shown, inWindow()], [[], ends === 'is stored' ? '' : 'channel visibility not saved: no answer here'])
    })

for (const ends of ['is stored', 'gets no answer'] as const)
  test(`settings: a cooldown saved before cancel, sent at once with the save of the form opened again, stays when that ${ends} and only a role is saved next`, async () => {
    const held = await carriedAtOnce(() => pickAndSave('channel-cooldown-30'), () => pickAndSave('channel-role-red'))
    await pickAndSave('channel-role-blue')
    if (ends !== 'is stored')
      lost = [COOLDOWN_PUT, () => {
        lost = null
        return says(502, { error: 'no answer here' })
      }]
    await goAll(held, 12_000)
    assert.deepEqual([puts.filter((one) => one.startsWith('one/cooldown')), puts.at(-1)], [['one/cooldown 30'], 'one/roles ["red","blue"]'])
    assert.deepEqual([stage.shown, inWindow()], [[], ends === 'is stored' ? '' : 'channel cooldown not saved: no answer here'])
  })

test('settings: the old cooldown picked in the form opened again is sent although one saved before cancel was sent at once', async () => {
  const held = await carriedAtOnce(() => pickAndSave('channel-cooldown-30'), () => pickAndSave('channel-role-red'))
  await pickAndSave('channel-cooldown-15')
  await pickAndSave('channel-cooldown-0')
  await goAll(held)
  assert.deepEqual([puts.filter((one) => one.startsWith('one/cooldown')), stage.shown, inWindow()], [['one/cooldown 30', 'one/cooldown 0'], [], ''])
})

for (const atOnce of [false, true])
  for (const [what, first] of [['everyone', 'channel-seers-everyone'], ['the last role taken off', 'channel-role-red']] as const)
    for (const heardFirst of [false, true])
      test(`settings: ${what} saved before cancel asks nothing of a form opened again and only renamed when another owner hides the channel${heardFirst ? ' before the answer' : ''}${atOnce ? ', sent at once' : ''}`, async () => {
        const off = { roles: [], hidden: true }
        byOther({ roles: ['red'] })
        await openOne()
        slow = /^PUT /
        await pickAndSave(first)
        await press('channel-cancel')
        await press('channel-open-one')
        await nameAndSave('news')
        if (heardFirst) await elsewhere(off)
        if (atOnce) breaksOnce()
        waits.splice(0)[0]!.go()
        await pass(500)
        byOther(off)
        lost = [/\/roles$/, () => says(200, { channel: 'one', roles: [], hidden: true })]
        await answeredInOrder()
        await pass(500)
        lost = null
        await elsewhere(off)
        assert.deepEqual([puts.at(-1), has('channel-name'), stage.shown, inWindow()], ['one "news"', false, [], ''])
      })

test('settings: everyone picked in the form opened again is sent although a role saved before cancel was sent at once', async () => {
  const held = await carriedAtOnce(() => pickAndSave('channel-role-red'), () => pickAndSave('channel-cooldown-30'))
  await pickAndSave('channel-role-blue')
  await pickAndSave('channel-seers-everyone')
  await goAll(held)
  assert.deepEqual([seers, stage.shown, inWindow()], [[['red'], []], [], ''])
})

test('settings: the old name saved again in the form opened again is sent although a new one saved before cancel was sent at once', async () => {
  const held = await carriedAtOnce(() => nameAndSave('news'), () => pickAndSave('channel-cooldown-30'))
  await nameAndSave('second')
  await nameAndSave('one')
  windowSent()
  await goAll(held)
  assert.deepEqual([windowSent().map(({ name }) => name), stage.shown, inWindow()], [['one'], [], ''])
})

for (const pressed of [false, true])
  test(`settings: the form opened again stays open with the old name typed back${pressed ? ' and saved by key' : ''} although a new one saved before cancel was sent at once`, async () => {
    const held = await carriedAtOnce(() => nameAndSave('news'), () => pickAndSave('channel-cooldown-30'))
    type('channel-name', 'second')
    type('channel-name', 'one')
    if (pressed) await saveKey()
    windowSent()
    await goAll(held)
    assert.deepEqual([windowSent().map(({ name }) => name), has('channel-name') && propsAt('channel-name').value, stage.shown, inWindow()], [pressed ? ['one'] : [], 'one', [], ''])
  })

for (const closes of [false, true])
  test(`settings: a role of a hidden channel saved before cancel and stored with the save of the form opened again asks for no pick${closes ? ', settings closed' : ''}`, async () => {
    byOther({ hidden: true })
    const held = await carriedAtOnce(() => pickAndSave('channel-role-red'), () => pickAndSave('channel-cooldown-30'))
    if (closes) await shut()
    await goAll(held)
    assert.deepEqual([puts, has('channel-name'), stage.shown, closes ? '' : inWindow()], [['one/roles ["red"]', 'one/cooldown 30'], false, [], ''])
  })

for (const [what, first, reopened] of [
  ['name', () => nameAndSave('news'), () => pickAndSave('channel-cooldown-30')],
  ['cooldown', () => pickAndSave('channel-cooldown-30'), () => pickAndSave('channel-role-red')],
  ['role', () => pickAndSave('channel-role-red'), () => pickAndSave('channel-cooldown-30')]
] as const)
  test(`settings: the form opened again closes once its save is stored together with a ${what} saved before cancel`, async () => {
    await goAll(await carriedAtOnce(first, reopened))
    assert.deepEqual([has('channel-name'), stage.shown, inWindow()], [false, [], ''])
  })

for (const [how, answer, why] of [
  ['refused', () => says(409, { error: 'name taken' }), 'name taken'],
  ['left without an answer', () => says(502, { error: 'no answer here' }), 'no answer here']
] as const)
  for (const closes of [false, true])
    test(`settings: a name saved before cancel, sent at once with the save of the form opened again and ${how}, is told when that form saves its cooldown again${closes ? ', settings closed' : ''}`, async () => {
      const held = await carriedAtOnce(() => nameAndSave('news'), () => pickAndSave('channel-cooldown-30'))
      await pickAndSave('channel-cooldown-60')
      if (closes) await shut()
      lost = [PUT_ONE, answer]
      whats.length = 0
      await goAll(held, 12_000)
      lost = null
      assert.equal(puts.at(-1), 'one/cooldown 60')
      if (closes) assert.deepEqual([stage.shown, whats], [[`group-action-error: not saved: ${why}`], ['#one name']])
      else assert.equal(inWindow(), `channel name not saved: ${why}`)
    })

for (const [what, first, second, next, sent] of [
  ['role', 'channel-role-red', 'channel-cooldown-30', 'channel-cooldown-60', ['one/cooldown 60']],
  ['cooldown', 'channel-cooldown-30', 'channel-role-red', 'channel-role-blue', ['one/roles ["red","blue"]']]
] as const)
  test(`settings: a ${what} saved before cancel and stored by the save sent at once stays when the new name beside it is refused and something else is saved next`, async () => {
    const reopened = async () => {
      type('channel-name', 'second')
      await pickAndSave(second)
    }
    const held = await carriedAtOnce(() => pickAndSave(first), reopened)
    lost = [PUT_ONE, () => says(409, { error: 'name taken' })]
    await goAll(held)
    assert.match(inWindow(), /name taken$/)
    puts.length = 0
    type('channel-name', 'one')
    await pickAndSave(next)
    await pass(500)
    assert.deepEqual([puts, stage.shown, inWindow()], [sent, [], ''])
  })

test('settings: a role saved before cancel that got no answer stays lit in the form opened again, also once it is known to be stored', async () => {
  const held = await carriedAtOnce(() => pickAndSave('channel-role-red'), () => pickAndSave('channel-cooldown-30'))
  lost = [ROLES_PUT, () => {
    lost = null
    return says(502, { error: 'no answer here' })
  }]
  await goAll(held, 12_000)
  assert.deepEqual([lit('seers-everyone', 'role-red'), keys.save!.dirty], [[false, true], true])
  await elsewhere({ roles: ['red'] })
  assert.deepEqual(lit('seers-everyone', 'role-red'), [false, true])
})

for (const [what, first, second, path, start, then, look, shown] of [
  ['who sees it', 'channel-seers-everyone', 'channel-cooldown-30', ROLES_PUT, { roles: ['red'] }, { roles: [] }, () => lit('seers-everyone', 'role-red'), [true, false]],
  ['cooldown', 'channel-cooldown-30', 'channel-role-red', COOLDOWN_PUT, {}, { cooldown: 30 }, () => lit('cooldown-0', 'cooldown-30'), [false, true]]
] as [string, string, string, RegExp, ByOther, ByOther, () => unknown, unknown][])
  test(`settings: ${what} saved before cancel and stored without an answer is shown in the form opened again once it is known`, async () => {
    byOther(start)
    const held = await carriedAtOnce(() => pickAndSave(first), () => pickAndSave(second))
    lost = [path, () => {
      lost = null
      return says(502, { error: 'no answer here' })
    }]
    await goAll(held, 12_000)
    await elsewhere(then)
    assert.deepEqual(look(), shown)
    puts.length = 0
    if (keys.save!.dirty) await submit('channel-name')
    await pass(500)
    assert.deepEqual(puts, [])
  })

const overtakenBy = async (mine: string, theirs: ByOther, path: RegExp) => {
  await openOne()
  slow = /^PUT /
  await pickAndSave(mine)
  byOther(theirs)
  slow = GROUP_READ
  lost = [path, () => {
    lost = null
    return says(409, { error: 'changed somewhere else', code: 'save_left' })
  }]
  waits.splice(0)[0]!.go()
  await pass(500)
  puts.length = 0
  parts.length = 0
  return async () => {
    const held = waits.splice(0)
    assert.ok(held.length > 0, 'the group is read again')
    slow = null
    await goAll(held)
  }
}

for (const hidden of [false, true])
  test(`settings: a role another owner gave${hidden ? ' a hidden channel' : ''} is lit after changed somewhere else, and the next save leaves it`, async () => {
    if (hidden) byOther({ hidden: true })
    const read = await overtakenBy('channel-role-red', { roles: ['blue'], hidden: false }, ROLES_PUT)
    await read()
    assert.match(inWindow(), /changed somewhere else$/)
    assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), [false, false, true])
    await pickAndSave('channel-cooldown-30')
    await pass(500)
    assert.deepEqual([puts, seers], [['one/cooldown 30'], []])
  })

test('settings: a cooldown another owner gave is shown after changed somewhere else, and the next save leaves it', async () => {
  const read = await overtakenBy('channel-cooldown-30', { cooldown: 60 }, COOLDOWN_PUT)
  await read()
  assert.deepEqual(lit('cooldown-0', 'cooldown-30', 'cooldown-60'), [false, false, true])
  await pickAndSave('channel-role-red')
  await pass(500)
  assert.deepEqual(puts, ['one/roles ["red"]'])
})

for (const [what, id, sent, change, shown] of [
  ['the same role picked again', 'channel-role-red', ['red'], { add: ['red'], remove: [] }, [false, true, false]],
  ['everyone pressed', 'channel-seers-everyone', [], undefined, [true, false, false]]
] as const)
  test(`settings: ${what} after changed somewhere else, before the group is read, stays and is sent`, async () => {
    const read = await overtakenBy('channel-role-red', { roles: ['blue'] }, ROLES_PUT)
    await press(id)
    await read()
    assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), shown)
    await submit('channel-name')
    await pass(500)
    assert.deepEqual([seers.at(-1), parts], [sent, [change]])
  })

test('settings: a cooldown sent at once and left for the one another owner gave shows that one, and a later save of the name leaves it', async () => {
  await openOne()
  slow = /^PUT /
  await nameAndSave('news')
  await pickAndSave('channel-cooldown-30')
  lost = [/^PUT /, () => {
    throw new TypeError('Failed to fetch')
  }]
  waits.splice(0)[0]!.go()
  await pass(500)
  byOther({ cooldown: 60 })
  slow = GROUP_READ
  lost = [COOLDOWN_PUT, () => {
    lost = null
    return says(409, { error: 'changed somewhere else', code: 'save_left' })
  }]
  await goAll(waits.splice(0))
  const read = waits.splice(0)
  assert.ok(read.length > 0, 'the group is read again')
  slow = null
  room = { ...room, channels: room.channels.map((one) => (one.name === 'one' ? { ...one, name: 'news' } : one)) }
  await goAll(read)
  assert.deepEqual(lit('cooldown-0', 'cooldown-30', 'cooldown-60'), [false, false, true])
  puts.length = 0
  await nameAndSave('second')
  await pass(500)
  assert.deepEqual(puts, ['news "second"'])
})

test('settings: a cooldown saved before cancel and stored by the save sent at once does not overwrite a later one of another owner when the refused name is corrected', async () => {
  const held = await carriedAtOnce(() => pickAndSave('channel-cooldown-30'), () => nameAndSave('second'))
  lost = [PUT_ONE, () => says(409, { error: 'name taken' })]
  await goAll(held)
  lost = null
  await elsewhere({ cooldown: 60 })
  puts.length = 0
  await nameAndSave('third')
  await pass(500)
  assert.deepEqual([puts, stage.shown], [['one "third"'], []])
})

for (const known of [false, true] as const)
  test(`settings: a role another owner adds while your own is taken away beside theirs stays after changed somewhere else${known ? ', once it is heard too' : ''}`, async () => {
    room = { ...room, roles: [...room.roles, role('green')] }
    const ends = await redTwice('answered')
    await elsewhere({ roles: ['blue'], hidden: false })
    await press('channel-role-red')
    await submit('channel-name')
    let asked = 0
    lost = [/\/roles$/, () => {
      asked += 1
      if (asked === 1) {
        byOther({ roles: ['red', 'blue'] })
        return says(200, { channel: 'one', roles: ['blue', 'red'] })
      }
      byOther({ roles: ['red', 'blue', 'green'] })
      return saveLeft()
    }]
    await ends()
    lost = null
    if (known) await elsewhere({ roles: ['red', 'blue', 'green'] })
    assert.deepEqual([asked, lit('role-blue', 'role-green')], [2, [true, true]])
    parts.length = 0
    await pass(600)
    await press('channel-role-red')
    await submit('channel-name')
    await pass(500)
    assert.deepEqual(parts.flatMap((part) => part?.remove ?? []).filter((id) => id !== 'red'), [])
  })

const answeredInOrder = async () => {
  for (let held = waits.splice(0); held.length > 0; held = waits.splice(0)) for (const { go } of held) {
    go()
    await pass(300)
  }
  slow = null
}
const openedBehind = async (byOwner: ByOther, first: string[], ...then: string[]) => {
  byOther(byOwner)
  await openOne()
  slow = /^PUT /
  for (const id of first) await press(id)
  await saveKey()
  for (const id of then) {
    await press(id)
    await saveKey()
  }
  await press('channel-cancel')
  await press('channel-open-one')
}
const EVERYONE_15 = ['channel-seers-everyone', 'channel-cooldown-15']

for (const [how, first, then] of [
  ['one save', EVERYONE_15, []],
  ['two saves', ['channel-cooldown-15'], ['channel-seers-everyone']]
] as [string, string[], string[]][]) {
  test(`settings: a name saved in the form opened again behind ${how} of who sees it and the cooldown closes the form once all is stored`, async () => {
    await openedBehind({ roles: ['red'] }, first, ...then)
    await nameAndSave('news')
    await answeredInOrder()
    assert.deepEqual([has('channel-name'), stage.shown], [false, []])
  })

  test(`settings: a name saved by key in the form opened again behind ${how} leaves who sees it and the cooldown to another owner afterwards`, async () => {
    await openedBehind({ roles: ['red'] }, first, ...then)
    type('channel-name', 'news')
    await saveKey()
    await answeredInOrder()
    assert.deepEqual([keys.save!.dirty, lit('seers-everyone', 'role-red', 'cooldown-15')], [false, [true, false, true]])
    room = { ...room, channels: room.channels.map((one) => (one.name === 'one' ? { ...one, name: 'news' } : one)), roles: room.roles.map((one) => ({ ...one, channels: one.id === 'red' ? ['news'] : [] })) }
    store.set(roomAtom, room)
    await pass(100)
    assert.deepEqual(lit('seers-everyone', 'role-red'), [false, true])
    puts.length = 0
    await nameAndSave('second')
    await pass(500)
    assert.deepEqual(puts, ['news "second"'])
  })
}

test('settings: a role picked after the save behind an everyone that is stored is sent', async () => {
  await openedBehind({ roles: ['red'] }, EVERYONE_15)
  type('channel-name', 'news')
  await saveKey()
  await answeredInOrder()
  await pickAndSave('channel-role-red')
  await pass(500)
  assert.deepEqual([seers.at(-1), has('channel-name')], [['red'], false])
})

test('settings: a role of a hidden channel stored before the save of the form opened again is asked about when it is taken back', async () => {
  await openedBehind({ hidden: true }, ['channel-role-red', 'channel-cooldown-15'])
  type('channel-name', 'news')
  await saveKey()
  await answeredInOrder()
  assert.deepEqual(lit('role-red'), [true])
  await pickAndSave('channel-role-red')
  await pass(500)
  assert.match(inWindow(), /pick everyone or a role$/)
})

const keptAs = (name: string, ...roles: string[]) => {
  room = { ...room, channels: room.channels.map((one) => (one.name === 'one' ? { ...one, name } : one)), roles: room.roles.map((one) => ({ ...one, channels: roles.includes(one.id) ? [name] : [] })) }
  store.set(roomAtom, room)
}

for (const more of [false, true])
  test(`settings: a role picked while a name waits leaves the one another owner gave meanwhile${more ? ', and does not give back the one they took away' : ''}`, async () => {
    if (more) room = { ...room, roles: [...room.roles, role('green')] }
    await openedBehind(more ? { roles: ['blue', 'green'] } : {}, ['channel-cooldown-15'])
    await nameAndSave('news')
    await press('channel-role-red')
    await elsewhere({ roles: ['blue'] })
    await answeredInOrder()
    keptAs('news', 'blue')
    await pass(100)
    assert.deepEqual([has('channel-name'), lit('role-red')], [true, [true]])
    parts.length = 0
    await submit('channel-name')
    await pass(500)
    assert.deepEqual(parts, [{ add: ['red'], remove: [] }])
  })

test('settings: a role pressed on and off while a name waits does not open a channel another owner kept to a role meanwhile', async () => {
  await openedBehind({}, ['channel-cooldown-15'])
  type('channel-name', 'news')
  await saveKey()
  await press('channel-role-red')
  await press('channel-role-red')
  await elsewhere({ roles: ['blue'] })
  await answeredInOrder()
  keptAs('news', 'blue')
  await pass(100)
  assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), [false, false, true])
  puts.length = 0
  await nameAndSave('second')
  await pass(500)
  assert.deepEqual(puts, ['news "second"'])
})

test('settings: a role pressed on and off while a name waits leaves the role saved before cancel', async () => {
  await openedBehind({}, ['channel-role-red'])
  type('channel-name', 'news')
  await saveKey()
  await press('channel-role-blue')
  await press('channel-role-blue')
  await answeredInOrder()
  keptAs('news', 'red')
  await pass(100)
  puts.length = 0
  await nameAndSave('second')
  await pass(500)
  assert.deepEqual(puts, ['news "second"'])
  assert.equal(has('channel-name'), false)
})

test('settings: a role picked while a name waits is stored beside the role saved before cancel', async () => {
  await openedBehind({}, ['channel-role-red'])
  await nameAndSave('news')
  await press('channel-role-blue')
  await answeredInOrder()
  keptAs('news', 'red')
  await pass(100)
  parts.length = 0
  await submit('channel-name')
  await pass(500)
  assert.deepEqual([parts.flatMap((part) => part?.remove ?? []), parts.at(-1)?.add.includes('blue')], [[], true])
})

test('settings: a name saved in an untouched form of a hidden channel closes it when another owner opens the channel meanwhile', async () => {
  await openOne()
  await elsewhere({ roles: [], hidden: true })
  slow = /^PUT /
  await nameAndSave('news')
  await elsewhere({ roles: [], hidden: false })
  await answerAll()
  assert.deepEqual([has('channel-name'), stage.shown], [false, []])
})

test('settings: a name saved before the channel is hidden leaves the form open when a role is pressed on and off meanwhile, and the next save asks', async () => {
  await openOne()
  slow = /^PUT /
  await nameAndSave('news')
  await press('channel-role-red')
  await elsewhere({ roles: [], hidden: true })
  await press('channel-role-red')
  await answerAll()
  assert.deepEqual([has('channel-name'), stage.shown], [true, []])
  await nameAndSave('second')
  await pass(500)
  assert.match(inWindow(), /pick everyone or a role$/)
})

test('settings: a name that waits in a form of a hidden channel is stored without a question when another owner opens the channel meanwhile', async () => {
  await openOne()
  await press('channel-role-red')
  await elsewhere({ roles: [], hidden: true })
  slow = COOLDOWN_PUT
  await press('channel-cooldown-30')
  await saveKey()
  await press('channel-role-red')
  await nameAndSave('news')
  await elsewhere({ roles: [], hidden: false })
  await answerAll()
  assert.deepEqual([puts.at(-1), has('channel-name'), stage.shown, inWindow()], ['one "news"', false, [], ''])
})

for (const [what, first, meanwhile] of [
  ['everyone was saved before cancel', 'channel-seers-everyone', null],
  ['another owner opened the channel meanwhile', 'channel-cooldown-15', { roles: [] }]
] as const)
  test(`settings: a role taken off while a name waits keeps the channel to the one left lit when ${what}`, async () => {
    await openedBehind({ roles: ['red', 'blue'] }, [first])
    await nameAndSave('news')
    await press(meanwhile ? 'channel-role-red' : 'channel-role-blue')
    if (meanwhile) await elsewhere({ roles: [...meanwhile.roles] })
    await answeredInOrder()
    keptAs('news')
    await pass(100)
    assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), [false, false, true])
    puts.length = 0
    parts.length = 0
    await submit('channel-name')
    await pass(500)
    assert.deepEqual([puts, parts.map((part) => part?.add)], [['news/roles ["blue"]'], [['blue']]])
    assert.deepEqual([has('channel-name'), stage.shown], [false, []])
  })

for (const when of ['before', 'after', 'once'] as const)
  test(`settings: ${when === 'before' ? 'a role taken off before another owner hides the channel does not open it to the one left lit' : when === 'after' ? 'a role taken off and ticked again before another owner hides the channel goes dark with the other one, and pressed after that it is the only one the channel is kept to' : 'a role taken off a channel another owner hides, sent at once with a name, does not open it to the one left lit'}`, async () => {
    byOther({ roles: ['red', 'blue'] })
    await openOne()
    if (when === 'once') {
      slow = /^PUT /
      type('channel-name', 'news')
      await saveKey()
    }
    await press('channel-role-red')
    if (when === 'after') await press('channel-role-red')
    if (when === 'once') await saveKey()
    await elsewhere({ roles: [], hidden: true })
    if (when === 'after') {
      assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), [false, false, false])
      await press('channel-role-red')
    }
    assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), when === 'after' ? [false, true, false] : [false, false, true])
    if (when === 'once') {
      lost = [/^PUT /, noLink]
      waits.splice(0, 1)[0]!.go()
      await pass(500)
      lost = null
      await answerAll()
    } else {
      await submit('channel-name')
      await pass(500)
    }
    assert.deepEqual(parts, [when === 'after' ? { add: ['red'], remove: [] } : { add: [], remove: ['red'] }])
    assert.deepEqual([has('channel-name'), stage.shown, inWindow()], [when === 'once', [], ''])
  })

test('settings: a role added while a name waits behind everyone saved before cancel does not bring back the one that was lit', async () => {
  await openedBehind({ roles: ['blue'] }, ['channel-seers-everyone'])
  await nameAndSave('news')
  await press('channel-role-red')
  await answeredInOrder()
  keptAs('news')
  await pass(100)
  parts.length = 0
  await submit('channel-name')
  await pass(500)
  assert.deepEqual(parts, [{ add: ['red'], remove: [] }])
})

for (const saved of [false, true])
  test(`settings: everyone and then the role again, picked while a name waits behind everyone saved before cancel, keeps the channel to that role${saved ? ', also when saved while the name is out' : ''}`, async () => {
    await openedBehind({ roles: ['red'] }, ['channel-seers-everyone'])
    await nameAndSave('news')
    await press('channel-seers-everyone')
    await press('channel-role-red')
    waits.splice(0)[0]!.go()
    await pass(300)
    byOther({ roles: [] })
    await pass(100)
    puts.length = 0
    parts.length = 0
    if (saved) {
      await submit('channel-name')
      await answeredInOrder()
      await pass(500)
    } else {
      await answeredInOrder()
      keptAs('news')
      await pass(100)
      assert.deepEqual([has('channel-name'), has('channel-name') && lit('seers-everyone', 'role-red')], [true, [false, true]])
      await submit('channel-name')
      await pass(500)
    }
    assert.deepEqual(puts.filter((put) => put.includes('/roles')), ['news/roles ["red"]'])
    assert.deepEqual([parts.at(-1)?.add ?? ['red'], has('channel-name'), stage.shown], [['red'], false, []])
  })

for (const stays of [false, true])
  test(`settings: a role picked ${stays ? '' : 'and taken back '}after a name was saved leaves the role saved before cancel when both are sent at once`, async () => {
    const held = await carriedAtOnce(() => pickAndSave('channel-role-red'), async () => {
      await nameAndSave('news')
      await press('channel-role-blue')
      if (!stays) await press('channel-role-blue')
    })
    await goAll(held)
    keptAs('news', 'red')
    await pass(100)
    puts.length = 0
    parts.length = 0
    if (!has('channel-name')) await press('channel-open-news')
    if (stays) await submit('channel-name')
    else await nameAndSave('second')
    await pass(500)
    if (stays) assert.deepEqual(parts.map((part) => [part?.add.includes('blue'), part?.remove]), [[true, []]])
    else assert.deepEqual(puts, ['news "second"'])
  })

for (const stays of [false, true])
  test(`settings: a role picked ${stays ? '' : 'and taken back '}after a name was saved leaves the role saved before cancel, also when that is stored beside a refused name`, async () => {
    const held = await carriedAtOnce(() => pickAndSave('channel-role-red'), async () => {
      await nameAndSave('news')
      await press('channel-role-blue')
      if (!stays) await press('channel-role-blue')
    })
    refused = PUT_ONE
    await goAll(held)
    refused = null
    keptAs('one', 'red')
    await pass(100)
    assert.deepEqual(lit('role-red', 'role-blue'), [true, stays])
    puts.length = 0
    parts.length = 0
    await nameAndSave('second')
    await pass(500)
    assert.deepEqual([parts.map((part) => [part?.add.includes('blue'), part?.remove]), puts.at(-1)], [stays ? [[true, []]] : [], 'one "second"'])
  })

test('settings: everyone and then the role again, picked after a name was saved, keeps the channel to that role when everyone from before cancel is sent at once with the name', async () => {
  byOther({ roles: ['red'] })
  const held = await carriedAtOnce(() => pickAndSave('channel-seers-everyone'), async () => {
    await nameAndSave('news')
    await press('channel-seers-everyone')
    await press('channel-role-red')
  })
  await goAll(held)
  keptAs('news')
  await pass(100)
  assert.deepEqual([has('channel-name'), has('channel-name') && lit('seers-everyone', 'role-red')], [true, [false, true]])
  parts.length = 0
  await submit('channel-name')
  await pass(500)
  assert.deepEqual([parts, has('channel-name')], [[{ add: ['red'], remove: [] }], false])
})

test('settings: a role taken off in each of two openings in turn sends only what was taken off, and the channel ends hidden', async () => {
  await openedBehind({ roles: ['red', 'blue'] }, ['channel-role-blue'])
  await pickAndSave('channel-role-red')
  await answeredInOrder()
  assert.deepEqual(parts.at(-1), { add: [], remove: ['red'] })
})

for (const [then, last] of [['leaves it at that', null], ['picks everyone', 'channel-seers-everyone'], ['picks a role', 'channel-role-blue']] as const)
  test(`settings: a role taken off in each of two openings in turn lights nothing, sends what was taken off and asks, and the channel ends hidden unless she picks: she ${then}`, async () => {
    await openedBehind({ roles: ['red', 'blue'] }, ['channel-role-blue'])
    assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), [false, true, false])
    await press('channel-role-red')
    assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), [false, false, false])
    await submit('channel-name')
    lost = [ROLES_PUT, () => (byOther({ roles: ['red'] }), says(200, { channel: 'one', roles: ['red'] }))]
    waits.splice(0, 1)[0]!.go()
    await pass(300)
    lost = null
    byOther({ roles: [], hidden: true })
    await answeredInOrder()
    await pass(500)
    assert.deepEqual([parts.at(-1), lit('seers-everyone', 'role-red', 'role-blue'), has('channel-name')], [{ add: [], remove: ['red'] }, [false, false, false], true])
    assert.match(inWindow(), /pick everyone or a role$/)
    if (!last) return
    await press(last)
    await submit('channel-name')
    await pass(500)
    assert.deepEqual([rolePuts().at(-1), has('channel-name')], [last === 'channel-role-blue' ? 'one/roles ["blue"]' : 'one/roles []', false])
  })

test('settings: a role taken off in each of two openings, both sent at once, takes both away and asks', async () => {
  byOther({ roles: ['red', 'blue'] })
  const held = await carriedAtOnce(() => pickAndSave('channel-role-blue'), () => pickAndSave('channel-role-red'))
  await goAll(held)
  assert.deepEqual([[...(parts.at(-1)?.remove ?? [])].sort(), parts.at(-1)?.add, rolePuts().at(-1) !== 'one/roles []', has('channel-name')], [['blue', 'red'], [], true, true])
  assert.match(inWindow(), /pick everyone or a role$/)
})

for (const by of ['the keys', 'the button'])
  test(`settings: the second try of a role taken off names the role she lit again, so that the channel is not opened when the others are gone, saved by ${by}`, async () => {
    const save = by === 'the keys' ? saveKey : () => submit('channel-name')
    withThree({ roles: ['red'] })
    await openOne()
    await press('channel-role-red')
    await elsewhere({ roles: ['red', 'green'] })
    slow = /^PUT /
    await save()
    await press('channel-role-red')
    type('channel-name', 'news')
    await save()
    assert.deepEqual(lit('seers-everyone', 'role-red'), [false, true])
    breaksOnce()
    waits.splice(0)[0]!.go()
    await pass(300)
    puts.length = 0
    parts.length = 0
    await answeredInOrder()
    await pass(500)
    assert.deepEqual([rolePuts(), parts[0]], [['one/roles ["red"]'], { add: ['red'], remove: [] }])
  })

test('settings: the second try of a role taken off opens the channel when everyone is what she lit last', async () => {
  withThree({ roles: ['red'] })
  await openOne()
  await press('channel-role-red')
  slow = /^PUT /
  await saveKey()
  type('channel-name', 'news')
  await saveKey()
  breaksOnce()
  waits.splice(0)[0]!.go()
  await pass(300)
  puts.length = 0
  parts.length = 0
  await answeredInOrder()
  await pass(500)
  assert.deepEqual([rolePuts(), parts[0]], [['one/roles []'], { add: [], remove: ['red'] }])
})

test('settings: the last role taken off in the form opened again once the other one is stored as taken off lights everyone', async () => {
  await openedBehind({ roles: ['red', 'blue'] }, ['channel-role-blue'])
  await answeredInOrder()
  await elsewhere({ roles: ['red'] })
  await press('channel-role-red')
  assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), [true, false, false])
})

test('settings: a role taken off after another owner took the other one off does not give that one back', async () => {
  byOther({ roles: ['red', 'blue'] })
  await openOne()
  await press('channel-role-red')
  await elsewhere({ roles: ['red'] })
  await submit('channel-name')
  await pass(500)
  assert.deepEqual(parts, [{ add: [], remove: ['red'] }])
})

for (const opens of [false, true])
  test(`settings: a role taken off beside one that another owner deleted${opens ? ' in a channel that is everyone\'s by then' : ''} does not name the deleted one, and the name beside it is sent`, async () => {
    byOther({ roles: ['red', 'blue'] })
    await openOne()
    await press('channel-role-red')
    room = { ...room, roles: room.roles.filter((one) => one.id !== 'blue') }
    await elsewhere({ roles: opens ? [] : ['red'] })
    await nameAndSave('news')
    await pass(500)
    assert.deepEqual([parts.map((part) => part?.add), puts.at(-1)], [[[]], 'one "news"'])
  })

test('settings: a role saved on a channel another owner opened and taken off while that save is out does not keep the channel to the one left lit', async () => {
  byOther({ roles: ['blue'] })
  await openOne()
  await press('channel-role-red')
  await elsewhere({ roles: [] })
  slow = /^PUT /
  await saveKey()
  await press('channel-role-red')
  await submit('channel-name')
  await answeredInOrder()
  await pass(500)
  assert.deepEqual(parts.at(-1), { add: [], remove: ['red'] })
})

test('settings: a role only ticked on and off asks who sees the channel once another owner hides it, and sends nothing', async () => {
  await openOne()
  await press('channel-role-red')
  await press('channel-role-red')
  await elsewhere({ roles: [], hidden: true })
  await submit('channel-name')
  await pass(500)
  assert.deepEqual([puts, has('channel-name')], [[], true])
  assert.match(inWindow(), /pick everyone or a role$/)
})

const ON_AND_OFF: [string, string[]][] = [
  ['another role on and off', ['channel-role-blue', 'channel-role-blue']],
  ['the role off and on', ['channel-role-red', 'channel-role-red']]
]
for (const [what, ids] of ON_AND_OFF)
  for (const by of ['another owner', 'the form before cancel', 'another owner, the next name already waiting'])
    test(`settings: ${what} while a name is saved is no change when the channel was opened by ${by}, and a name sends nothing of who sees it`, async () => {
      if (by === 'the form before cancel') await openedBehind({ roles: ['red'] }, ['channel-seers-everyone'])
      else {
        byOther({ roles: ['red'] })
        await openOne()
        slow = /^PUT /
      }
      type('channel-name', 'news')
      await saveKey()
      for (const id of ids) await press(id)
      if (by.endsWith('waiting')) {
        type('channel-name', 'second')
        await saveKey()
      }
      if (by === 'the form before cancel') {
        waits.splice(0)[0]!.go()
        await pass(300)
      }
      await elsewhere({ roles: [] })
      parts.length = 0
      puts.length = 0
      await answeredInOrder()
      if (!by.endsWith('waiting')) {
        keptAs('news')
        await pass(100)
        assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), [true, false, false])
        await nameAndSave('second')
        await pass(500)
      }
      assert.deepEqual([rolePuts(), puts.at(-1)?.split(' ')[1]], [[], '"second"'])
    })

test('settings: a role picked and taken off again after a name closes the form when everyone from before cancel is sent at once with it, and a later name leaves another owner\'s role', async () => {
  byOther({ roles: ['red'] })
  const held = await carriedAtOnce(() => pickAndSave('channel-seers-everyone'), async () => {
    await nameAndSave('news')
    await press('channel-role-red')
    await press('channel-role-red')
  })
  await goAll(held)
  assert.deepEqual([has('channel-name'), stage.shown, inWindow()], [false, [], ''])
  keptAs('news', 'red')
  await pass(100)
  await press('channel-open-news')
  puts.length = 0
  await nameAndSave('second')
  await pass(500)
  assert.deepEqual(puts, ['news "second"'])
})

test('settings: everyone and then the role again, saved while everyone from before cancel is still out, keeps the channel to that role', async () => {
  await openedBehind({ roles: ['red'] }, ['channel-seers-everyone'])
  await nameAndSave('news')
  await press('channel-seers-everyone')
  await press('channel-role-red')
  await submit('channel-name')
  parts.length = 0
  await answeredInOrder()
  await pass(500)
  assert.deepEqual([parts.at(-1)?.add ?? null, rolePuts().length, has('channel-name')], [['red'], 2, false])
})

test('settings: a role pressed off and on while a name waits follows to the one another owner kept the channel to', async () => {
  await openedBehind({ roles: ['red'] }, ['channel-cooldown-15'])
  type('channel-name', 'news')
  await saveKey()
  await press('channel-role-red')
  await press('channel-role-red')
  await elsewhere({ roles: ['blue'] })
  await answeredInOrder()
  keptAs('news', 'blue')
  await pass(100)
  assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), [false, false, true])
  puts.length = 0
  await nameAndSave('second')
  await pass(500)
  assert.deepEqual(puts, ['news "second"'])
})

test('settings: a role stored with a name follows to everyone when another owner opens the channel before the name is stored', async () => {
  await openOne()
  slow = /^PUT /
  await press('channel-role-red')
  type('channel-name', 'news')
  await saveKey()
  waits.splice(0)[0]!.go()
  await pass(300)
  await elsewhere({ roles: [] })
  await answeredInOrder()
  keptAs('news')
  await pass(100)
  assert.deepEqual(lit('seers-everyone', 'role-red'), [true, false])
})

const openedAgain = async () => {
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-role-red')
  await press('channel-cancel')
  await press('channel-open-one')
  assert.deepEqual([lit('seers-everyone', 'role-red'), keys.save!.dirty], [[false, true], false])
  puts.length = 0
  parts.length = 0
}

test('settings: the save button of a form opened again can be pressed while the save before is on its way, and that sends nothing more', async () => {
  await openedAgain()
  assert.equal(Boolean(propsAt('channel-save').disabled), false)
  await submit('channel-name')
  slow = null
  await goAll(waits.splice(0))
  assert.deepEqual([puts, stage.shown, has('channel-name')], [['one/roles ["red"]'], [], false])
})

for (const breaks of [false, true])
  test(`settings: a role on its way is lit in the form opened again, and one picked there is stored beside it${breaks ? ', both sent at once' : ''}`, async () => {
    await openedAgain()
    await press('channel-role-blue')
    assert.deepEqual(lit('role-red', 'role-blue'), [true, true])
    await submit('channel-name')
    if (breaks) {
      lost = [/^PUT /, () => {
        lost = null
        throw new TypeError('Failed to fetch')
      }]
      waits.splice(0)[0]!.go()
      await pass(500)
    }
    slow = null
    await goAll(waits.splice(0))
    assert.deepEqual([puts.at(-1), parts.at(-1), stage.shown, inWindow()], ['one/roles ["red","blue"]', { add: ['red', 'blue'], remove: [] }, [], ''])
  })

for (const breaks of [false, true])
  test(`settings: a role on its way that is taken back in the form opened again is taken away${breaks ? ', both sent at once' : ''}`, async () => {
    await openedAgain()
    await pickAndSave('channel-role-red')
    if (breaks) {
      lost = [/^PUT /, () => {
        lost = null
        throw new TypeError('Failed to fetch')
      }]
      waits.splice(0)[0]!.go()
      await pass(500)
    }
    slow = null
    await goAll(waits.splice(0))
    assert.deepEqual([puts.at(-1), parts.at(-1), stage.shown, inWindow()], ['one/roles []', { add: [], remove: ['red'] }, [], ''])
  })

for (const ends of ['is stored', 'gets no answer', 'is refused'] as const)
  test(`settings: a role pressed on and off in a form opened while everyone is on its way sends nothing, and the save before is ${ends === 'is stored' ? 'not told when it is stored' : `told when it ${ends}`}`, async () => {
    byOther({ roles: ['red'] })
    await openOne()
    slow = /^PUT /
    await pickAndSave('channel-seers-everyone')
    await press('channel-cancel')
    await press('channel-open-one')
    assert.deepEqual(lit('seers-everyone', 'role-red'), [true, false])
    await pickAndSave('channel-role-red', 'channel-role-red')
    if (ends !== 'is stored') lost = [ROLES_PUT, () => (ends === 'is refused' ? says(403, { error: 'not allowed' }) : says(502, { error: 'no answer here' }))]
    await answerAll()
    lost = null
    assert.deepEqual(puts, ['one/roles []'])
    assert.equal(/(channel|#one) visibility not saved/.test(JSON.stringify([stage.shown, inWindow()])), ends !== 'is stored')
  })

const everyoneThen = async (...saves: (() => Promise<void>)[]) => {
  byOther({ roles: ['red'] })
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-seers-everyone')
  for (const save of saves) {
    await press('channel-cancel')
    await press('channel-open-one')
    await save()
  }
}
const firstBreaks = async (breaks: boolean) => {
  if (breaks) breaksOnce()
  waits.splice(0)[0]!.go()
  await pass(500)
  byOther({ roles: [] })
}
for (const atOnce of [false, true]) {
  const how = atOnce ? 'at once' : 'in turn'
  test(`settings: a role saved in the second of three openings is sent when everyone came before it and a name after it, ${how}`, async () => {
    await everyoneThen(() => pickAndSave('channel-seers-everyone', 'channel-role-red'), () => nameAndSave('news'))
    await firstBreaks(atOnce)
    await answeredInOrder()
    await pass(1000)
    assert.deepEqual([rolePuts().at(-1), puts.filter((put) => put === 'one "news"').length, has('channel-name'), stage.shown, inWindow()], ['one/roles ["red"]', 1, false, [], ''])
  })

  test(`settings: everyone and then two roles behind an everyone from before cancel keeps the channel to both, ${how}`, async () => {
    await everyoneThen(() => pickAndSave('channel-seers-everyone', 'channel-role-red', 'channel-role-blue'))
    await firstBreaks(atOnce)
    await answeredInOrder()
    await pass(1000)
    assert.deepEqual([rolePuts().at(-1), parts.at(-1)?.add ?? ['red', 'blue'], has('channel-name'), inWindow()], ['one/roles ["red","blue"]', ['red', 'blue'], false, ''])
  })

  for (const [what, change, line] of [['name', () => type('channel-name', 'news'), 'channel name not saved: name taken'], ['cooldown', () => press('channel-cooldown-15'), 'channel cooldown not saved: name taken']] as const)
    test(`settings: a ${what} of a cancelled form that is refused is told when the form opened again saved everyone and then a role, ${how}`, async () => {
      byOther({ roles: ['red'] })
      await openOne()
      slow = /^PUT /
      await change()
      await pickAndSave('channel-seers-everyone')
      await press('channel-cancel')
      await press('channel-open-one')
      await pickAndSave('channel-seers-everyone', 'channel-role-red')
      await firstBreaks(atOnce)
      byOther({ roles: ['red'] })
      lost = [/\/(one|cooldown)$/, () => says(403, { error: 'name taken' })]
      await answeredInOrder()
      await pass(1000)
      lost = null
      assert.deepEqual([rolePuts().at(-1), has('channel-name') && lit('seers-everyone', 'role-red'), inWindow()], ['one/roles ["red"]', [false, true], line])
    })
}

test('settings: a role saved after everyone is the one thing sent when the page is closed', async () => {
  await everyoneThen(() => pickAndSave('channel-seers-everyone', 'channel-role-red'))
  const before = waits.length
  globalThis.dispatchEvent(new Event('pagehide'))
  await pass(300)
  const sent = waits.splice(before)
  waits = []
  await goAll(sent)
  slow = null
  assert.deepEqual([sent.length, rolePuts()], [1, ['one/roles ["red"]']])
})

test('settings: a cooldown picked while the saves before it are sent at once keeps its own later number, and the older one is not sent after it', async () => {
  await everyoneThen(() => pickAndSave('channel-seers-everyone', 'channel-role-red', 'channel-cooldown-15'))
  turns.length = 0
  breaksOnce()
  waits.splice(0)[0]!.go()
  await pass(500)
  await pickAndSave('channel-cooldown-30')
  byOther({ roles: ['red'] })
  await answeredInOrder()
  await pass(1000)
  const sent = turns.map((turn) => (turn as { n: number }).n)
  assert.deepEqual([puts.filter((put) => put.startsWith('one/cooldown')), sent.at(-1)! > sent.at(-2)!, has('channel-name'), inWindow()], [['one/cooldown 15', 'one/cooldown 30'], true, false, ''])
})

test('settings: a role saved after everyone is sent although the form is cancelled and everyone got no answer', async () => {
  await everyoneThen(() => pickAndSave('channel-seers-everyone', 'channel-role-red'))
  await press('channel-cancel')
  await firstBreaks(true)
  lost = [/\/roles$/, () => (puts.at(-1) === 'one/roles []' ? says(502, { error: 'no answer here' }) : says(200, { channel: 'one', roles: ['red'] }))]
  await answeredInOrder()
  await pass(1000)
  lost = null
  assert.deepEqual([rolePuts().at(-1), stage.shown, inWindow()], ['one/roles ["red"]', [], ''])
})

test('settings: a role taken off without an answer is still told while it is there, when it was given without an answer in the same form', async () => {
  withThree({ roles: ['red'] })
  await openOne()
  lost = [/\/roles$/, noLink]
  await press('channel-role-blue')
  await saveKey()
  await pass(20_000)
  await elsewhere({ roles: ['red', 'blue'] })
  await press('channel-role-blue')
  await saveKey()
  await pass(20_000)
  lost = null
  slow = /^PUT /
  await press('channel-cancel')
  await press('channel-open-one')
  await press('channel-cooldown-15')
  await saveKey()
  for (const id of ['red', 'blue', 'green']) if (lit(`role-${id}`)[0]) await press(`channel-role-${id}`)
  await elsewhere({ roles: [], hidden: true })
  await saveKey()
  await press('channel-cancel')
  await press('channel-open-one')
  await press('channel-cooldown-60')
  await saveKey()
  waits.splice(0, 1)[0]!.go()
  await pass(300)
  await elsewhere({ roles: ['red', 'blue'], hidden: false })
  await press('channel-cancel')
  await press('channel-open-one')
  for (let i = 0; i < 2; i += 1) await press('channel-role-green')
  await nameAndSave('news')
  byOther({ cooldown: 60 })
  await answerAll()
  await pass(1000)
  assert.deepEqual([inWindow(), has('channel-name')], [here('channel visibility not saved: could not reach the server'), false])
})

test('settings: a role on its way taken back in a hidden channel opened again does not open it to everyone', async () => {
  byOther({ hidden: true })
  await openedAgain()
  await pickAndSave('channel-role-red')
  slow = null
  await goAll(waits.splice(0))
  assert.deepEqual(puts, ['one/roles ["red"]'])
  assert.match(inWindow(), /pick everyone or a role$/)
})

const ON_ITS_WAY: [string, () => Promise<void>, RegExp, () => unknown, [unknown, unknown, unknown], ByOther & { name?: string }, () => unknown, string][] = [
  ['role', () => pickAndSave('channel-role-red'), ROLES_PUT, () => lit('seers-everyone', 'role-red', 'role-blue'), [[true, false, false], [false, true, false], [false, false, true]], { roles: ['blue'] }, () => byOther({ roles: ['red'] }), 'one/roles ["red"]'],
  ['cooldown', () => pickAndSave('channel-cooldown-30'), COOLDOWN_PUT, () => lit('cooldown-0', 'cooldown-30', 'cooldown-60'), [[true, false, false], [false, true, false], [false, false, true]], { cooldown: 60 }, () => byOther({ cooldown: 30 }), 'one/cooldown 30'],
  ['name', () => nameAndSave('news'), PUT_ONE, () => propsAt('channel-name').value, ['one', 'news', 'theirs'], { name: 'theirs' }, () => undefined, 'one "news"']
]
const calledNow = (name: string) => {
  room = { ...room, channels: room.channels.map((one) => (one.name === 'one' ? { ...one, name } : one)) }
}
const sendsOnItsWay = async (first: () => Promise<void>, look: () => unknown, shown: unknown) => {
  await openOne()
  slow = /^PUT /
  await first()
  await press('channel-cancel')
  await press('channel-open-one')
  assert.deepEqual([look(), keys.save!.dirty], [shown, false])
  puts.length = 0
}

for (const [what, first, path, look, [, sent, theirs], other, , put] of ON_ITS_WAY) {
  for (const [how, answer, why] of [
    ['refused', () => says(403, { error: 'not allowed' }), /not allowed/],
    ['left without an answer', () => says(502, { error: 'no answer here' }), /no answer here/]
  ] as const)
    for (const again of [false, true])
      test(`settings: a ${what} on its way is shown in the form opened again${again ? ', also after settings was closed,' : ''} and ${what === 'role' && how === 'refused' && !again ? 'goes dark, to be ticked again,' : 'stays there to be saved again'} when it is ${how}`, async () => {
        await sendsOnItsWay(first, look, sent)
        if (again) {
          await shut()
          await press('group-manage-open')
          await pass(300)
          await press('manage-tab-channels')
          await press('channel-open-one')
          assert.deepEqual([look(), keys.save!.dirty], [sent, false])
        }
        lost = [path, answer]
        slow = null
        await goAll(waits.splice(0), 12_000)
        lost = null
        const isDone = what === 'role' && how === 'refused' && !again
        assert.deepEqual([look(), keys.save!.dirty], isDone ? [[true, false, false], false] : [sent, true])
        assert.match(JSON.stringify([stage.shown, inWindow()]), why)
        puts.length = 0
        if (isDone) await press('channel-role-red')
        await submit('channel-name')
        await pass(500)
        assert.deepEqual([puts, has('channel-name')], [[put], false])
      })

  test(`settings: a ${what} on its way in the form opened again gives way to what is stored when it was changed somewhere else`, async () => {
    await sendsOnItsWay(first, look, sent)
    byOther(other)
    if (other.name) calledNow(other.name)
    lost = [path, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
    slow = null
    await goAll(waits.splice(0))
    lost = null
    if (what === 'name') return assert.equal(has('channel-name'), false)
    assert.deepEqual([look(), keys.save!.dirty], [theirs, false])
    assert.match(JSON.stringify([stage.shown, inWindow()]), /changed somewhere else/)
  })

  test(`settings: a form opened while a ${what} is on its way closes once that is stored, when nobody touched it`, async () => {
    await sendsOnItsWay(first, look, sent)
    slow = null
    await goAll(waits.splice(0))
    assert.deepEqual([puts, has('channel-name'), stage.shown], [[put], false, []])
  })
}

test('settings: the old cooldown and the old name put back in a form opened while new ones are on their way are sent', async () => {
  await openOne()
  slow = /^PUT /
  await press('channel-cooldown-30')
  await nameAndSave('news')
  await press('channel-cancel')
  await press('channel-open-one')
  await press('channel-cooldown-0')
  await nameAndSave('one')
  puts.length = 0
  slow = null
  await goAll(waits.splice(0))
  assert.deepEqual([puts, stage.shown], [['one/cooldown 30', 'one "news"', 'news/cooldown 0', 'news "one"'], []])
})

test('settings: the old name put back in a form opened while a new one is on its way is sent at once when the line breaks', async () => {
  const held = await carriedAtOnce(() => nameAndSave('news'), () => nameAndSave('one'))
  await goAll(held)
  assert.deepEqual([puts, stage.shown, inWindow(), has('channel-name')], [['one "one"'], [], '', false])
})

test('settings: a cooldown refused stays in the form opened again although that form stored its role meanwhile', async () => {
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-cooldown-30')
  await press('channel-cancel')
  await press('channel-open-one')
  await pickAndSave('channel-role-red')
  failsOnce(COOLDOWN_PUT)
  slow = null
  puts.length = 0
  await goAll(waits.splice(0))
  assert.deepEqual([puts, lit('cooldown-30', 'role-red'), keys.save!.dirty], [['one/cooldown 30', 'one/roles ["red"]'], [true, true], true])
  assert.match(inWindow(), /cooldown not saved: not allowed$/)
})

test('settings: a form opened while a role is on its way keeps what was picked there when that role is refused', async () => {
  await openedAgain()
  await press('channel-role-blue')
  failsOnce(ROLES_PUT)
  slow = null
  await goAll(waits.splice(0))
  assert.deepEqual(lit('role-red', 'role-blue'), [true, true])
  await submit('channel-name')
  await pass(500)
  assert.deepEqual(parts, [{ add: ['red', 'blue'], remove: [] }])
})

test('settings: a form opened while a role is on its way saves only its cooldown', async () => {
  await openedAgain()
  await pickAndSave('channel-cooldown-30')
  slow = null
  await goAll(waits.splice(0))
  assert.deepEqual([puts, stage.shown, inWindow()], [['one/roles ["red"]', 'one/cooldown 30'], [], ''])
})

const inTurnOrAtOnce = async (breaks: boolean, first: () => Promise<void>, reopened: () => Promise<void>) => {
  if (breaks) return carriedAtOnce(first, reopened)
  await openOne()
  slow = /^PUT /
  await first()
  await press('channel-cancel')
  await press('channel-open-one')
  await reopened()
  slow = null
  return waits.splice(0)
}

for (const breaks of [false, true]) {
  const how = breaks ? ', both sent at once' : ''

  test(`settings: a role picked again while everyone is on its way keeps the channel to that role${how}`, async () => {
    byOther({ roles: ['red'] })
    const held = await inTurnOrAtOnce(breaks, () => pickAndSave('channel-seers-everyone'), async () => {
      assert.deepEqual(lit('seers-everyone', 'role-red'), [true, false])
      await pickAndSave('channel-role-red')
    })
    await goAll(held)
    assert.deepEqual([seers.at(-1), stage.shown, inWindow(), has('channel-name')], [['red'], [], '', false])
  })

  test(`settings: everyone on its way is lit in the form opened again, not the roles it replaces, and one picked there is the only one kept${how}`, async () => {
    byOther({ roles: ['red', 'blue'] })
    const held = await inTurnOrAtOnce(breaks, () => pickAndSave('channel-seers-everyone'), async () => {
      assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), [true, false, false])
      await pickAndSave('channel-role-blue')
    })
    await goAll(held)
    assert.deepEqual([seers.at(-1), stage.shown, inWindow(), has('channel-name')], [['blue'], [], '', false])
  })

  test(`settings: a role on its way stays the one stored when another is picked and taken back beside a cooldown${how}`, async () => {
    const held = await inTurnOrAtOnce(breaks, () => pickAndSave('channel-role-red'), () => pickAndSave('channel-role-blue', 'channel-role-blue', 'channel-cooldown-30'))
    await goAll(held)
    assert.deepEqual([seers.at(-1), puts.filter((one) => one.startsWith('one/cooldown')), stage.shown, inWindow(), has('channel-name')], [['red'], ['one/cooldown 30'], [], '', false])
  })

  test(`settings: the old cooldown put back while a new one is on its way is the last one stored${how}`, async () => {
    const held = await inTurnOrAtOnce(breaks, () => pickAndSave('channel-cooldown-30'), () => pickAndSave('channel-cooldown-15', 'channel-cooldown-0', 'channel-role-red'))
    await goAll(held)
    assert.deepEqual([puts.filter((one) => one.startsWith('one/cooldown')).at(-1), seers.at(-1), stage.shown, inWindow(), has('channel-name')], ['one/cooldown 0', ['red'], [], '', false])
  })

  test(`settings: the old name typed back while a new one is on its way is the last one stored${how}`, async () => {
    const held = await inTurnOrAtOnce(breaks, () => nameAndSave('news'), async () => {
      type('channel-name', 'second')
      type('channel-name', 'one')
      await pickAndSave('channel-cooldown-30')
    })
    await goAll(held)
    assert.deepEqual([puts.filter((one) => one.includes('"')).at(-1)?.split(' ')[1], stage.shown, inWindow(), has('channel-name')], ['"one"', [], '', false])
  })
}

test('settings: a name saved by key and then typed back while an earlier new one is on its way is sent at once as the old one', async () => {
  const held = await carriedAtOnce(() => nameAndSave('news'), async () => {
    await press('channel-cooldown-30')
    await saveKey()
    type('channel-name', 'second')
    await saveKey()
    type('channel-name', 'one')
    await saveKey()
  })
  await goAll(held)
  assert.deepEqual([puts.sort(), stage.shown, inWindow()], [['one "one"', 'one/cooldown 30'], [], ''])
})

for (const [pressed, sent, part] of [
  ['channel-role-red', 'one/roles ["blue"]', { add: [], remove: ['red'] }],
  ['channel-cooldown-30', 'one/cooldown 30', undefined]
] as const)
  test(`settings: a role another owner gave while one is on its way is lit beside it in the form opened again and stays when ${pressed} is pressed`, async () => {
    await openOne()
    slow = /^PUT /
    await pickAndSave('channel-role-red')
    await elsewhere({ roles: ['blue'] })
    await press('channel-cancel')
    await press('channel-open-one')
    assert.deepEqual([lit('seers-everyone', 'role-red', 'role-blue'), keys.save!.dirty], [[false, true, true], false])
    parts.length = 0
    puts.length = 0
    await pickAndSave(pressed)
    slow = null
    await goAll(waits.splice(0))
    assert.deepEqual([puts.at(-1), parts.slice(1).at(-1), stage.shown, inWindow()], [sent, part, [], ''])
  })

for (const [how, answer] of [
  ['stored', null],
  ['left without an answer', () => says(502, { error: 'no answer here' })]
] as [string, (() => Response) | null][])
  for (const breaks of [false, true])
    test(`settings: a name saved in a hidden channel's form opened again while a role is on its way is never held up by a question, the role ${how}${breaks ? ', both sent at once' : ''}`, async () => {
      byOther({ hidden: true })
      const held = await inTurnOrAtOnce(breaks, () => pickAndSave('channel-role-red'), async () => {
        assert.deepEqual(lit('seers-everyone', 'role-red'), [false, true])
        await nameAndSave('news')
      })
      if (answer) lost = [ROLES_PUT, answer]
      await goAll(held, 12_000)
      lost = null
      assert.deepEqual([puts.includes('one "news"'), /pick everyone/.test(JSON.stringify([stage.shown, inWindow()]))], [true, false])
      if (!answer) return assert.deepEqual([has('channel-name'), seers.at(-1)], [false, ['red']])
      puts.length = 0
      await nameAndSave('third')
      await pass(500)
      assert.deepEqual([puts.filter((one) => one.includes('"third"')).length, /pick everyone/.test(JSON.stringify([stage.shown, inWindow()]))], [1, false])
    })

test('settings: a name is sent also while the question who sees a hidden channel stands', async () => {
  const ends = await redTwice('answered')
  await press('channel-role-red')
  await submit('channel-name')
  lost = [ROLES_PUT, noLink]
  await ends()
  lost = null
  assert.match(inWindow(), /pick everyone or a role$/)
  await pass(600)
  puts.length = 0
  await nameAndSave('news')
  await pass(500)
  assert.deepEqual(puts, ['one "news"'])
  await pass(600)
  puts.length = 0
  await press('channel-role-blue')
  await submit('channel-name')
  assert.deepEqual(puts, ['news/roles ["blue"]'])
})

test('settings: a role picked and taken back in a hidden channel opened again leaves the one on its way, lit and stored, in turn', async () => {
  byOther({ hidden: true })
  const held = await inTurnOrAtOnce(false, () => pickAndSave('channel-role-red'), () => pickAndSave('channel-role-blue', 'channel-role-blue', 'channel-cooldown-30'))
  assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), [false, true, false])
  await goAll(held)
  assert.deepEqual([puts.filter((one) => one.includes('roles')).at(-1), puts.at(-1), has('channel-name'), inWindow()], ['one/roles ["red"]', 'one/cooldown 30', false, ''])
})

test('settings: a role on its way taken back in a hidden channel opened again asks for a pick and shows that role, in turn', async () => {
  byOther({ hidden: true })
  const held = await inTurnOrAtOnce(false, () => pickAndSave('channel-role-red'), () => pickAndSave('channel-role-red', 'channel-cooldown-30'))
  await goAll(held)
  assert.deepEqual([puts.filter((one) => one.includes('roles')), has('channel-name') && lit('role-red')], [['one/roles ["red"]'], [true]])
  assert.match(inWindow(), /pick everyone or a role$/)
})

for (const arrived of [false, true])
  test(`settings: a role saved and taken back before cancel is taken away with the other one picked in the form opened again, both sent at once${arrived ? ', the first had arrived' : ''}`, async () => {
    byOther({ hidden: true })
    const held = await carriedAtOnce(async () => {
      await pickAndSave('channel-role-red')
      await pickAndSave('channel-role-red')
    }, () => pickAndSave('channel-role-blue'))
    if (arrived) byOther({ roles: ['red'], hidden: false })
    parts.length = 0
    await goAll(held)
    assert.deepEqual([parts, stage.shown, inWindow(), has('channel-name')], [[{ add: ['blue'], remove: ['red'] }], [], '', false])
  })

for (const [what, start, first, again, theirs, sent, of] of [
  ['role picked', { roles: ['red'] }, 'channel-seers-everyone', 'channel-role-red', { roles: ['red', 'blue'] }, 'one/roles ["red"]', 'roles'],
  ['cooldown put back', {}, 'channel-cooldown-30', 'channel-cooldown-0', { cooldown: 60 }, 'one/cooldown 0', 'cooldown']
] as [string, ByOther, string, string, ByOther, string, string][])
  test(`settings: a ${what} in the form opened again is the last one sent at once although another owner changed it meanwhile`, async () => {
    byOther(start)
    await openOne()
    slow = /^PUT /
    await pickAndSave(first)
    await press('channel-cancel')
    await press('channel-open-one')
    await pickAndSave(again)
    await elsewhere(theirs)
    lost = [/^PUT /, () => {
      lost = null
      return noLink()
    }]
    await answerAll()
    await pass(1000)
    assert.deepEqual([puts.filter((one) => one.includes(of)).at(-1), has('channel-name'), stage.shown, inWindow()], [sent, false, [], ''])
  })

for (const [what, first, second] of [
  ['a role taken back before cancel', ['role-red'], ['role-red']],
  ['a role picked and taken back after everyone was saved before cancel', ['seers-everyone'], ['role-red', 'role-red']]
])
  test(`settings: ${what} still asks for a pick after the form opened again saves only a name`, async () => {
    byOther({ hidden: true })
    await openOne()
    slow = /^PUT /
    await pickAndSave(...first!.map((id) => `channel-${id}`))
    await pickAndSave(...second!.map((id) => `channel-${id}`))
    await press('channel-cancel')
    await press('channel-open-one')
    await nameAndSave('news')
    await elsewhere({ roles: first![0] === 'role-red' ? ['red'] : [], hidden: false })
    lost = [/^PUT /, () => {
      lost = null
      return noLink()
    }]
    puts.length = 0
    await answerAll()
    assert.deepEqual(puts.slice(1), ['one "news"'])
    assert.deepEqual([stage.shown, inWindow()], [[], 'channel visibility not saved: pick everyone or a role'])
    assert.deepEqual(lit(first![0]!), [true])
    slow = null
    puts.length = 0
    await pickAndSave('channel-role-blue')
    await pass(500)
    assert.equal(puts.length, 1)
    assert.match(puts[0]!, /roles/)
  })

test('settings: everyone picked in the form opened again answers the pick asked for before cancel, also when it is stored already', async () => {
  byOther({ hidden: true })
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-seers-everyone')
  await pickAndSave('channel-role-red', 'channel-role-red')
  await press('channel-cancel')
  await elsewhere({ roles: [], hidden: false })
  await press('channel-open-one')
  await press('channel-role-blue')
  await press('channel-seers-everyone')
  await nameAndSave('news')
  lost = [/^PUT /, () => {
    lost = null
    return noLink()
  }]
  await answerAll()
  assert.deepEqual([stage.shown, inWindow().includes('pick'), has('channel-name')], [[], false, false])
})

for (const [what, hidden, change] of [
  ['opens the channel', true, { roles: [], hidden: false }],
  ['opens the channel and sets its cooldown', true, { roles: [], hidden: false, cooldown: 60 }],
  ['hides the channel', false, { roles: [], hidden: true }]
] as const)
  test(`settings: a name sent at once in an untouched form closes it when another owner ${what} meanwhile`, async () => {
    const held = await carriedAtOnce(() => pickAndSave('channel-cooldown-15'), async () => {
      if (hidden) await elsewhere({ roles: [], hidden })
      await nameAndSave('news')
    })
    await elsewhere(change as unknown as ByOther)
    await goAll(held)
    assert.deepEqual([has('channel-name'), stage.shown], [false, []])
  })

test('settings: a name sent at once before the channel is hidden leaves the form open when a role is pressed on and off meanwhile, and the next save asks', async () => {
  const held = await carriedAtOnce(() => pickAndSave('channel-cooldown-15'), async () => {
    await nameAndSave('news')
    await press('channel-role-red')
  })
  await elsewhere({ roles: [], hidden: true })
  await press('channel-role-red')
  await goAll(held)
  assert.deepEqual([has('channel-name'), stage.shown], [true, []])
  await nameAndSave('second')
  await pass(500)
  assert.match(inWindow(), /pick everyone or a role$/)
})

test('settings: a name that waits while the channel is hidden leaves the form open when a role is pressed on and off meanwhile, and the next save asks', async () => {
  await openedBehind({}, ['channel-cooldown-15'])
  await nameAndSave('news')
  await press('channel-role-red')
  await elsewhere({ roles: [], hidden: true })
  await press('channel-role-red')
  await answeredInOrder()
  assert.deepEqual([has('channel-name'), stage.shown], [true, []])
  await nameAndSave('second')
  await pass(500)
  assert.match(inWindow(), /pick everyone or a role$/)
})

for (const at of ['in turn', 'at once'] as const)
  test(`settings: a role picked after a name was saved ${at} keeps the form open when another owner hides the channel meanwhile`, async () => {
    const pick = async () => {
      await nameAndSave('news')
      await press('channel-role-red')
    }
    if (at === 'at once') {
      const held = await carriedAtOnce(() => pickAndSave('channel-cooldown-15'), pick)
      await elsewhere({ roles: [], hidden: true })
      await goAll(held)
    } else {
      await openedBehind({}, ['channel-cooldown-15'])
      await pick()
      await elsewhere({ roles: [], hidden: true })
      await answeredInOrder()
    }
    assert.deepEqual([has('channel-name'), has('channel-name') && lit('role-red')], [true, [true]])
  })

for (const [what, id] of [['the last role taken off', 'role-red'], ['everyone picked', 'seers-everyone']])
  test(`settings: ${what} beside a name leaves the form open when the answer says the channel is hidden, and the next save asks`, async () => {
    byOther({ roles: ['red'] })
    await openOne()
    slow = /^PUT /
    await press(`channel-${id}`)
    await nameAndSave('news')
    const said = { channel: 'one', roles: [], hidden: true }
    lost = [/\/roles$/, () => says(200, said)]
    waits.splice(0)[0]!.go()
    await pass(100)
    await elsewhere({ roles: [], hidden: true })
    lost = null
    await answerAll()
    assert.deepEqual([has('channel-name'), has('channel-name') && lit('seers-everyone', 'role-red')], [true, [false, false]])
    await nameAndSave('second')
    await pass(500)
    assert.match(inWindow(), /pick everyone or a role$/)
  })

test('settings: the last role taken off while a name is saved stays in the open form when the channel is hidden meanwhile', async () => {
  byOther({ roles: ['red'] })
  await openOne()
  slow = /^PUT /
  await nameAndSave('news')
  await press('channel-role-red')
  await elsewhere({ roles: [], hidden: true })
  await answerAll()
  assert.deepEqual([has('channel-name'), has('channel-name') && lit('seers-everyone', 'role-red')], [true, [false, false]])
})

for (const [what, hidden, changes] of [
  ['opens the channel and sets its cooldown', true, [{ roles: [], hidden: false, cooldown: 60 }]],
  ['opens the channel and then keeps it to a role', true, [{ roles: [], hidden: false }, { roles: ['blue'] }]],
  ['hides the channel and sets its cooldown', false, [{ roles: [], hidden: true }, { cooldown: 60 }]]
] as const)
  test(`settings: a name saved in an untouched form closes it when another owner ${what} meanwhile`, async () => {
    await openOne()
    if (hidden) await elsewhere({ roles: [], hidden })
    slow = /^PUT /
    await nameAndSave('news')
    for (const change of changes) await elsewhere(change as unknown as ByOther)
    await answerAll()
    assert.deepEqual([has('channel-name'), stage.shown], [false, []])
  })

for (const at of ['in turn', 'at once'] as const)
  for (const closes of [false, true])
    test(`settings: everyone picked in the form opened again leaves nothing told of the pick asked for before cancel when it is stored already, ${at}${closes ? ', settings closed' : ''}`, async () => {
      byOther({ hidden: true })
      await openOne()
      slow = /^PUT /
      await pickAndSave('channel-seers-everyone')
      await pickAndSave('channel-role-red', 'channel-role-red')
      await press('channel-cancel')
      await elsewhere({ roles: [], hidden: false })
      await press('channel-open-one')
      await press('channel-role-blue')
      await press('channel-seers-everyone')
      await nameAndSave('news')
      if (closes) await shut()
      if (at === 'at once') breaksOnce()
      await answerAll()
      await pass(1000)
      assert.deepEqual([puts, stage.shown, store.get(waitingAtom)], [['one/roles []', 'one "news"'], [], []])
      if (!closes) assert.deepEqual([inWindow(), has('channel-name')], ['', false])
    })

for (const first of ['role-red', 'seers-everyone'] as const)
  for (const [when, late, later] of [
    ['before the request breaks', false, null],
    ['after the question', true, null],
    ['before the request breaks, and another owner keeps the channel to a role after it', false, ['blue']]
  ] as const)
    test(`settings: a name saved after the question kept from before cancel sends only the name once the page holds ${first === 'role-red' ? 'the role' : 'everyone'}, heard ${when}`, async () => {
      byOther({ hidden: true })
      await openOne()
      slow = /^PUT /
      await pickAndSave(`channel-${first}`)
      await pickAndSave(...(first === 'role-red' ? ['channel-role-red'] : ['channel-role-red', 'channel-role-red']))
      await press('channel-cancel')
      await press('channel-open-one')
      await nameAndSave('news')
      const stored = { roles: first === 'role-red' ? ['red'] : [], hidden: false }
      if (!late) await elsewhere(stored)
      breaksOnce()
      await answerAll()
      slow = null
      assert.match(inWindow(), /pick everyone or a role$/)
      if (late) await elsewhere(stored)
      if (later) await elsewhere({ roles: [...later] })
      assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), later ? [false, false, true] : [first !== 'role-red', first === 'role-red', false])
      await pass(600)
      puts.length = 0
      await nameAndSave('second')
      await pass(500)
      assert.deepEqual([puts.map((put) => put.split(' ').at(-1)), inWindow(), has('channel-name')], [['"second"'], '', false])
    })

test('settings: a name saved after the question kept from before cancel is asked about again while the page holds the channel as hidden', async () => {
  byOther({ hidden: true })
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-role-red')
  await pickAndSave('channel-role-red')
  await press('channel-cancel')
  await press('channel-open-one')
  await nameAndSave('news')
  breaksOnce()
  await answerAll()
  slow = null
  await pass(600)
  puts.length = 0
  await nameAndSave('second')
  await pass(500)
  assert.deepEqual([puts.map((put) => put.split(' ').at(-1)), rolePuts(), has('channel-name')], [['"second"'], [], true])
  assert.match(inWindow(), /pick everyone or a role$/)
})

test('settings: a role picked while the save that keeps the question from before cancel is out stays when another owner keeps the channel to one', async () => {
  byOther({ hidden: true })
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-role-red')
  await pickAndSave('channel-role-red')
  await press('channel-cancel')
  await press('channel-open-one')
  await nameAndSave('news')
  await press('channel-role-blue')
  breaksOnce()
  await answerAll()
  slow = null
  await elsewhere({ roles: ['red'], hidden: false })
  assert.deepEqual(lit('role-blue'), [true])
})

const OTHER_PICKS = [
  ['everyone', {}, 'role-red', ['seers-everyone']],
  ['the role that was lit, pressed off and on,', { roles: ['red'] }, 'seers-everyone', ['role-red', 'role-red']]
] as const

for (const [what, kept, first, again] of OTHER_PICKS)
  for (const [how, answer, why] of [
    ['got no answer', () => says(502, { error: 'no answer here' }), 'no answer here'],
    ['was refused', () => says(403, { error: 'not your channel' }), 'not your channel']
  ] as const)
    for (const named of [false, true])
      test(`settings: ${what} saved${named ? ' with a name' : ''} in the form opened again ${what === 'everyone' && how === 'was refused' ? 'tells nothing of' : 'still tells'} that the save before cancel ${how}`, async () => {
        byOther(kept as unknown as ByOther)
        await openOne()
        slow = /^PUT /
        await pickAndSave(`channel-${first}`)
        await press('channel-cancel')
        await press('channel-open-one')
        for (const id of again) await press(`channel-${id}`)
        if (named) await nameAndSave('news')
        else await submit('channel-name')
        lost = [/\/roles$/, () => {
          lost = null
          return answer()
        }]
        await answerAll()
        await pass(500)
        const stays = what !== 'everyone' && how !== 'was refused'
        assert.deepEqual([stage.shown, inWindow(), has('channel-name')], [[], what === 'everyone' && how === 'was refused' ? '' : here(`channel visibility not saved: ${why}`), stays])
        if (stays) assert.deepEqual(lit('seers-everyone', 'role-red'), [true, false])
        assert.equal(puts.filter((put) => put.includes('"news"')).length, named ? 1 : 0)
      })

test('settings: everyone saved in the form opened again tells that the role from before cancel got no answer when another owner keeps the channel to a role meanwhile', async () => {
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-role-red')
  await press('channel-cancel')
  await press('channel-open-one')
  await press('channel-role-blue')
  await pickAndSave('channel-seers-everyone')
  await elsewhere({ roles: ['blue'] })
  lost = [/\/roles$/, () => {
    lost = null
    return says(502, { error: 'no answer here' })
  }]
  await answerAll()
  await pass(500)
  assert.deepEqual([stage.shown, inWindow(), has('channel-name')], [[], here('channel visibility not saved: no answer here'), false])
})

for (const at of ['in turn', 'at once'] as const)
  test(`settings: everyone saved in the form opened again is not counted as stored while a role from before cancel may still arrive, ${at}`, async () => {
    byOther({ hidden: true })
    await openOne()
    slow = /^PUT /
    await pickAndSave('channel-role-red')
    await pickAndSave('channel-role-red')
    await press('channel-cancel')
    await elsewhere({ roles: [], hidden: false })
    await press('channel-open-one')
    await press('channel-role-blue')
    await press('channel-seers-everyone')
    await nameAndSave('news')
    if (at === 'at once') breaksOnce()
    else
      lost = [/\/roles$/, () => {
        lost = null
        return says(502, { error: 'no answer here' })
      }]
    await answerAll()
    await pass(500)
    assert.deepEqual([stage.shown, inWindow(), has('channel-name')], [[], here(`channel visibility not saved: ${at === 'in turn' ? 'no answer here' : 'could not reach the server'}`), false])
    assert.equal(puts.at(-1), 'one "news"')
  })

for (const lostBefore of [false, true])
  test(`settings: everyone stored after the question ends it with a name${lostBefore ? ', also when an opening before had lost a red' : ''}`, async () => {
    await openOne()
    if (lostBefore) lost = [ROLES_PUT, () => (lost = null, says(502, { error: 'no answer here' }))]
    await pickAndSave('channel-role-red')
    await pass(500)
    assert.equal(inWindow(), lostBefore ? 'channel visibility not saved: no answer here' : '')
    if (has('channel-cancel')) await press('channel-cancel')
    await press('channel-open-one')
    await pickAndSave('channel-role-blue')
    await pass(500)
    assert.equal(inWindow(), '')
    if (has('channel-cancel')) await press('channel-cancel')
    await elsewhere({ roles: [], hidden: true })
    await press('channel-open-one')
    slow = /^PUT /
    await pickAndSave('channel-seers-everyone')
    await pickAndSave('channel-role-red', 'channel-role-red')
    await press('channel-cancel')
    await elsewhere({ roles: [], hidden: false })
    await press('channel-open-one')
    await press('channel-role-blue')
    await press('channel-seers-everyone')
    await nameAndSave('news')
    await answerAll()
    await pass(1000)
    assert.deepEqual([inWindow(), stage.shown, has('channel-name')], ['', [], false])
    assert.equal(puts.length, 4)
  })

for (const presses of [false, true])
  test(`settings: a blue put back without an answer is told when only the take-away arrived${presses ? ', also after blue is pressed off and on' : ''}`, async () => {
    byOther({ roles: ['blue', 'red'] })
    await openOne()
    slow = /^PUT /
    await pickAndSave('channel-role-blue')
    await pickAndSave('channel-role-blue')
    breaksOnce()
    waits.splice(0)[0]!.go()
    await pass(500)
    await press('channel-cancel')
    await press('channel-open-one')
    if (presses) for (let i = 0; i < 2; i += 1) await press('channel-role-blue')
    await nameAndSave('news')
    lost = [ROLES_PUT, () => (lost = null, byOther({ roles: ['red'] }), says(502, { error: 'no answer here' }))]
    await answerAll()
    await pass(500)
    assert.deepEqual([inWindow(), stage.shown, has('channel-name')], [here('channel visibility not saved: no answer here'), [], false])
    assert.deepEqual(puts, ['one/roles ["red"]', 'one/roles ["red","blue"]', 'one "news"'])
  })

const asksNext = async () => {
  slow = null
  puts.length = 0
  await nameAndSave('second')
  await pass(500)
  assert.match(inWindow(), /pick everyone or a role$/)
}

for (const [what, id] of [['everyone', 'seers-everyone'], ['the last role taken off', 'role-red']])
  for (const hides of [true, false])
    test(`settings: ${what} stored beside a name ${hides ? (id === 'role-red' ? 'leaves the form open and the next save asks when another owner hides the channel' : 'closes the form without asking when another owner hides the channel') : 'closes the form when another owner keeps the channel to a role'} before the name is stored`, async () => {
      byOther({ roles: ['red'] })
      await openOne()
      slow = /^PUT /
      await press(`channel-${id}`)
      await nameAndSave('news')
      byOther({ roles: [], hidden: false })
      waits.splice(0)[0]!.go()
      await pass(300)
      await elsewhere(hides ? { roles: [], hidden: true } : { roles: ['blue'] })
      await answerAll()
      const stays = hides && id === 'role-red'
      assert.deepEqual([has('channel-name'), stage.shown, inWindow()], [stays, [], ''])
      if (!stays) return
      assert.deepEqual(lit('seers-everyone', 'role-red'), [false, false])
      await asksNext()
    })

test('settings: everyone stored beside a name by the keys goes dark when another owner hides the channel before the name is stored, and the next save closes without asking', async () => {
  byOther({ roles: ['red'] })
  await openOne()
  slow = /^PUT /
  type('channel-name', 'news')
  await press('channel-seers-everyone')
  await saveKey()
  byOther({ roles: [], hidden: false })
  waits.splice(0)[0]!.go()
  await pass(300)
  await elsewhere({ roles: [], hidden: true })
  await answerAll()
  assert.deepEqual([has('channel-name'), inWindow(), stage.shown], [true, '', []])
  assert.deepEqual(lit('seers-everyone', 'role-red'), [false, false])
  slow = null
  puts.length = 0
  await nameAndSave('second')
  await pass(500)
  assert.deepEqual([puts, has('channel-name'), inWindow()], [['news "second"'], false, ''])
})

for (const by of ['the keys', 'the button'] as const)
  test(`settings: everyone stored at once beside a name by ${by} asks nothing more when another owner hides the channel before the name is stored`, async () => {
    byOther({ roles: ['red'] })
    await openOne()
    slow = /^PUT /
    await pickAndSave('channel-cooldown-15')
    await press('channel-cancel')
    await press('channel-open-one')
    type('channel-name', 'news')
    await press('channel-seers-everyone')
    await (by === 'the keys' ? saveKey() : submit('channel-name'))
    breaksOnce()
    const isName = (one: { ask: string }) => one.ask.endsWith('/one')
    for (let i = 0; i < 4 && !waits.some(isName); i += 1) {
      waits.splice(0, 1)[0]!.go()
      await pass(300)
    }
    const others = waits.filter((one) => !isName(one))
    waits = waits.filter(isName)
    await goAll(others, 300)
    await elsewhere({ roles: [], hidden: true })
    await answeredInOrder()
    await pass(500)
    assert.deepEqual([rolePuts(), puts.filter((put) => put.includes('"news"')).length, has('channel-name'), inWindow(), stage.shown], [['one/roles []'], 1, by === 'the keys', '', []])
    if (by === 'the button') return
    assert.deepEqual(lit('seers-everyone', 'role-red'), [false, false])
    slow = null
    puts.length = 0
    await nameAndSave('second')
    await pass(500)
    assert.deepEqual([puts, has('channel-name'), inWindow()], [['news "second"'], false, ''])
  })

for (const [what, from, ids, change] of [
  ['a role pressed on and off in a channel hidden from the start', { roles: [], hidden: true }, ['role-red', 'role-red'], null],
  ['a role pressed on and off, and another owner keeps the channel to a role,', {}, ['role-red', 'role-red'], { roles: ['blue'] }],
  ['a role pressed off and on, and another owner opens the channel,', { roles: ['red'] }, ['role-red', 'role-red'], { roles: [] }],
  ['a cooldown changed and put back, and another owner sets one,', { cooldown: 15 }, ['cooldown-30', 'cooldown-15'], { cooldown: 60 }]
] as const)
  test(`settings: ${what} while a name is saved closes the form`, async () => {
    byOther(from as unknown as ByOther)
    await openOne()
    slow = /^PUT /
    await nameAndSave('news')
    for (const id of ids) await press(`channel-${id}`)
    if (change) await elsewhere(change as unknown as ByOther)
    await answerAll()
    assert.deepEqual([has('channel-name'), stage.shown], [false, []])
  })

test('settings: an untouched form sent at once with a cooldown from before cancel closes when another owner sets a later one', async () => {
  const held = await carriedAtOnce(() => pickAndSave('channel-cooldown-15'), () => nameAndSave('news'))
  const [name, ...others] = [...held].sort((a) => (a.ask.endsWith('/one') ? -1 : 1))
  await goAll(others, 300)
  await elsewhere({ cooldown: 60 })
  await goAll([name!])
  assert.deepEqual([has('channel-name'), stage.shown], [false, []])
})

test('settings: the last role taken off and saved alone leaves the form open and the next save asks when the answer says the channel is hidden', async () => {
  byOther({ roles: ['red'] })
  await openOne()
  slow = /^PUT /
  await press('channel-role-red')
  await submit('channel-name')
  byOther({ roles: [], hidden: true })
  lost = [/\/roles$/, () => says(200, { channel: 'one', roles: [], hidden: true })]
  waits.splice(0)[0]!.go()
  await pass(300)
  lost = null
  assert.deepEqual([has('channel-name'), has('channel-name') && lit('seers-everyone', 'role-red')], [true, [false, false]])
  await asksNext()
})

test('settings: the last role taken off while a name is saved stays in the open form when the hiding is not drawn yet as the name is stored, and the next save asks', async () => {
  byOther({ roles: ['red'] })
  await openOne()
  slow = /^PUT /
  await nameAndSave('news')
  await press('channel-role-red')
  const off = store.sub(roomAtom, () => {
    off()
    byOther({ roles: [], hidden: true })
    keptAs('news')
  })
  await answerAll()
  assert.deepEqual([has('channel-name'), has('channel-name') && lit('seers-everyone', 'role-red')], [true, [false, false]])
  await asksNext()
})

for (const by of ['the keys', 'the button'] as const)
  for (const at of ['in turn', 'at once'] as const)
    for (const [ends, answer, why] of [['is refused', () => says(403, { error: 'not allowed' }), 'not allowed'], ['gets no answer', noLink, 'could not reach the server']] as const)
      test(`settings: a role taken back while one from before cancel may still arrive is told when the take-back ${ends}, ${at}, saved by ${by}`, async () => {
        withThree({ roles: ['blue'] })
        await openOne()
        await press('channel-role-green')
        await saveLost('roles', NO_ANSWER[0]![1])
        await press('channel-cancel')
        await press('channel-open-one')
        await press('channel-role-red')
        await saveLost('roles', NO_ANSWER[0]![1])
        await press('channel-role-red')
        assert.deepEqual(lit('role-red', 'role-blue', 'role-green'), [false, true, false])
        slow = /^PUT /
        parts.length = 0
        if (at === 'at once') await press('channel-cooldown-15')
        await (by === 'the keys' ? saveKey() : submit('channel-name'))
        if (at === 'at once') {
          breaksOnce()
          waits.splice(0, 1)[0]!.go()
          await pass(300)
          assert.deepEqual(waits.map(({ ask }) => ask.split('/').at(-1)), ['roles', 'cooldown'])
        }
        lost = [ROLES_PUT, answer]
        await answeredInOrder()
        await pass(1500)
        lost = null
        assert.deepEqual([has('channel-name'), inWindow()], [true, `channel visibility not saved: ${why}`])
      })

for (const by of ['the keys', 'the button'] as const)
  for (const at of ['in turn', 'at once'] as const) {
    test(`settings: a save that has nothing to send leaves the line of another channel, ${at}, saved by ${by}`, async () => {
      await openOne()
      slow = /^PUT .*\/one\//
      await pickAndSave('channel-cooldown-15')
      await press('channel-cancel')
      await press('channel-open-two')
      lost = [/two\/cooldown$/, () => says(403, { error: 'not allowed' })]
      await pickAndSave('channel-cooldown-30')
      await pass(300)
      lost = null
      const line = 'channel cooldown not saved: not allowed'
      assert.equal(inWindow(), line)
      await press('channel-cancel')
      await press('channel-open-one')
      const named = '#two cooldown not saved: not allowed'
      assert.deepEqual([inWindow(), inOpenForm()], [named, ''])
      await (by === 'the keys' ? saveKey() : submit('channel-name'))
      assert.equal(inWindow(), named)
      if (at === 'at once') breaksOnce()
      await answeredInOrder()
      await pass(1000)
      assert.deepEqual([inWindow(), inOpenForm(), puts.at(-1)], [named, '', 'one/cooldown 15'])
    })
  }

const keptNow = () => room.roles.filter((one) => (one.channels as string[]).includes('one')).map((one) => one.id).sort()
const isHiddenNow = () => room.channels.some((one) => one.name === 'one' && (one as { hidden?: boolean }).hidden === true)

for (const by of ['the keys', 'the button'] as const)
  for (const at of ['is still out as she saves', 'is stored before she saves', 'is sent at once with it'] as const)
    for (const named of [false, true])
      for (const answer of ['red', 'blue'])
        test(`settings: the question after the last role taken off${named ? ' with a name' : ''} is answered with ${answer}, and the channel is kept to it, when the save from before cancel ${at}, saved by ${by}`, async () => {
          const save = () => (by === 'the keys' ? saveKey() : submit('channel-name'))
          storing = true
          byOther({ roles: ['red', 'blue'] })
          await openOne()
          slow = /^PUT /
          await press('channel-role-blue')
          await save()
          await press('channel-cancel')
          await press('channel-open-one')
          await press('channel-role-red')
          if (named) type('channel-name', 'news')
          if (at === 'is stored before she saves') {
            await answeredInOrder()
            await pass(500)
          }
          await save()
          if (at === 'is sent at once with it') breaksOnce()
          await answeredInOrder()
          await pass(1500)
          assert.deepEqual([keptNow(), isHiddenNow(), inWindow(), has('channel-name')], [[], true, 'channel visibility not saved: pick everyone or a role', true])
          await press(`channel-role-${answer}`)
          await save()
          await pass(1000)
          assert.deepEqual([parts.at(-1)?.add, inWindow()], [[answer], ''])
          if (!named) assert.deepEqual([keptNow(), isHiddenNow()], [[answer], false])
        })

const AFTER_ONE_SAVE: [string, string[], string[], string[][], string[]][] = [
  ['a role of the save before is taken off and the one picked here stays', [], ['role-red'], [['role-green'], ['role-red']], ['green']],
  ['both roles are taken off', [], ['role-red'], [['role-green'], ['role-red', 'role-green']], []],
  ['a role put back stays when another one is pressed twice', ['red'], ['role-red'], [['role-red'], ['role-blue', 'role-blue']], ['red']],
  ['a role put back stays when it is pressed twice more', ['red'], ['role-red'], [['role-red'], ['role-red', 'role-red']], ['red']]
]
for (const by of ['the keys', 'the button'] as const)
  for (const at of ['in turn', 'at once'] as const)
    for (const [what, starts, first, then, ends] of AFTER_ONE_SAVE)
      test(`settings: the second save of the form opened again, the one from before cancel still out: ${what}, ${at}, saved by ${by}`, async () => {
        const save = () => (by === 'the keys' ? saveKey() : submit('channel-name'))
        storing = true
        withThree({ roles: starts })
        await openOne()
        slow = /^PUT /
        for (const id of first) await press(`channel-${id}`)
        await save()
        await press('channel-cancel')
        await press('channel-open-one')
        for (const ids of then) {
          for (const id of ids) await press(`channel-${id}`)
          await save()
        }
        assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue', 'role-green'), [ends.length === 0, ends.includes('red'), false, ends.includes('green')])
        if (at === 'at once') breaksOnce()
        await answeredInOrder()
        await pass(1500)
        assert.deepEqual([keptNow(), isHiddenNow(), inWindow(), stage.shown], [ends, false, '', []])
      })

const STORED_THEN_THEIRS: [string, string[], string[], 'roles' | 'cooldown', ByOther, string[], number, string[], string[]][] = [
  ['a role added', [], ['role-red', 'cooldown-30'], 'roles', { roles: ['blue'] }, ['blue'], 30, ['green'], []],
  ['a role taken off', ['red', 'blue'], ['role-blue', 'cooldown-30'], 'roles', { roles: ['red', 'blue'] }, ['red', 'blue'], 30, ['green'], []],
  ['a cooldown', [], ['cooldown-30'], 'cooldown', { cooldown: 60 }, [], 60, ['green'], []]
]
for (const by of ['the keys', 'the button'] as const)
  for (const at of ['in turn', 'at once'] as const)
    for (const [what, starts, picks, part, theirs, shows, cooldown, add, remove] of STORED_THEN_THEIRS)
      test(`settings: ${what} that is stored while the rest of that save is out is not shown or sent again over another owner's change in the form opened again, ${at}, saved by ${by}`, async () => {
        const save = () => (by === 'the keys' ? saveKey() : submit('channel-name'))
        storing = true
        withThree({ roles: starts })
        await openOne()
        slow = /^PUT /
        for (const id of picks) await press(`channel-${id}`)
        if (part === 'cooldown') type('channel-name', 'news')
        await save()
        if (at === 'at once') {
          breaksOnce()
          waits.splice(0)[0]!.go()
          await pass(300)
        }
        const i = waits.findIndex(({ ask }) => ask.endsWith(`/${part}`))
        waits.splice(i, 1)[0]!.go()
        await pass(300)
        assert.equal(waits.length, 1)
        await elsewhere(theirs)
        await press('channel-cancel')
        await press('channel-open-one')
        assert.deepEqual([lit('role-red', 'role-blue', 'role-green'), lit(`cooldown-${cooldown}`)], [['red', 'blue', 'green'].map((id) => shows.includes(id)), [true]])
        puts.length = 0
        parts.length = 0
        await press('channel-role-green')
        await save()
        await answeredInOrder()
        await pass(1500)
        assert.deepEqual([parts, puts.filter((put) => put.includes(`/${part} `)).length], [[{ add, remove }], part === 'roles' ? 1 : 0])
      })

for (const by of ['the keys', 'the button'] as const)
  for (const at of ['in turn', 'at once'] as const) {
    test(`settings: the last role taken off shows everyone in the form opened again while that save is out, and a name saved there closes it, ${at}, saved by ${by}`, async () => {
      const save = () => (by === 'the keys' ? saveKey() : submit('channel-name'))
      storing = true
      byOther({ roles: ['red'] })
      await openOne()
      slow = /^PUT /
      await press('channel-role-red')
      await save()
      await press('channel-cancel')
      await press('channel-open-one')
      assert.deepEqual([lit('seers-everyone', 'role-red'), seenAs('one')], [[true, false], 'everyone'])
      type('channel-name', 'news')
      await submit('channel-name')
      if (at === 'at once') breaksOnce()
      await answeredInOrder()
      await pass(1500)
      assert.deepEqual([puts.filter((put) => put.includes('"news"')).length, keptNow(), isHiddenNow(), inWindow(), has('channel-name')], [1, [], false, '', false])
    })

    test(`settings: the last roles taken off light everyone once the save from before cancel is stored, and the channel is everyone's, ${at}, saved by ${by}`, async () => {
      const save = () => (by === 'the keys' ? saveKey() : submit('channel-name'))
      storing = true
      withThree({ roles: ['red', 'blue'] })
      await openOne()
      slow = /^PUT /
      await press('channel-role-blue')
      await save()
      await press('channel-cancel')
      await press('channel-open-one')
      await press('channel-role-green')
      await saveKey()
      if (at === 'at once') breaksOnce()
      await answeredInOrder()
      await pass(1500)
      assert.deepEqual([keptNow(), lit('role-red', 'role-blue', 'role-green')], [['green', 'red'], [true, false, true]])
      await press('channel-role-green')
      await press('channel-role-red')
      assert.deepEqual([lit('seers-everyone', 'role-red', 'role-green'), seenAs('one')], [[true, false, false], 'everyone'])
      await save()
      await pass(1000)
      assert.deepEqual([keptNow(), isHiddenNow(), inWindow()], [[], false, ''])
    })
  }

for (const by of ['the keys', 'the button'] as const)
  for (const at of ['in turn', 'at once'] as const)
    for (const [why, answer] of [['not allowed', () => says(403, { error: 'not allowed' })], ['changed somewhere else', () => says(409, { error: 'changed somewhere else', code: 'save_left' })]] as const)
      test(`settings: the last role taken off that is answered "${why}" is told alone, and the name and cooldown of that save still go out, ${at}, saved by ${by}`, async () => {
        const save = () => (by === 'the keys' ? saveKey() : submit('channel-name'))
        storing = true
        byOther({ roles: ['red', 'blue'] })
        await openOne()
        slow = /^PUT /
        await press('channel-role-blue')
        await save()
        await press('channel-cancel')
        await press('channel-open-one')
        await press('channel-role-red')
        await press('channel-cooldown-30')
        type('channel-name', 'news')
        await save()
        if (at === 'at once') breaksOnce()
        waits.splice(0, 1)[0]!.go()
        await pass(300)
        lost = [ROLES_PUT, answer]
        await answeredInOrder()
        await pass(1500)
        assert.deepEqual([puts.filter((put) => put.includes('"news"') || put.includes('cooldown')).sort(), inWindow()], [['one "news"', 'one/cooldown 30'], here(`channel visibility not saved: ${why}`, why === 'not allowed' ? 'news' : 'one')])
      })

for (const atOnce of [false, true])
  for (const [what, first] of [['everyone', 'channel-seers-everyone'], ['the last role taken off', 'channel-role-red']] as const)
    for (const [how, error, line] of [['is refused', 'name taken', /^channel name not saved: name taken$/], ['gets no answer', 'no answer here', /^channel name not saved: no answer here$/]] as const)
      test(`settings: ${what} stored${atOnce ? ' at once' : ''} in a channel another owner hides before the name beside it ${how} goes dark and the next save closes without asking`, async () => {
        byOther({ roles: ['red'] })
        await openOne()
        slow = /^PUT /
        if (atOnce) {
          await pickAndSave('channel-cooldown-15')
          await press('channel-cancel')
          await press('channel-open-one')
        }
        type('channel-name', 'news')
        await pickAndSave(first)
        if (atOnce) breaksOnce()
        const isName = (one: { ask: string }) => one.ask.endsWith('/one')
        for (let i = 0; i < 4 && !waits.some(isName); i += 1) {
          waits.splice(0, 1)[0]!.go()
          await pass(300)
        }
        const others = waits.filter((one) => !isName(one))
        waits = waits.filter(isName)
        await goAll(others, 300)
        await elsewhere({ roles: [], hidden: true })
        lost = [PUT_ONE, () => says(how === 'is refused' ? 403 : 502, { error })]
        await answeredInOrder()
        await pass(500)
        lost = null
        assert.match(inWindow(), line)
        assert.deepEqual([rolePuts().length, lit('seers-everyone', 'role-red')], [1, [false, false]])
        slow = null
        puts.length = 0
        await nameAndSave('second')
        await pass(500)
        assert.deepEqual([rolePuts().length, puts.filter((put) => put.includes('second')).length, has('channel-name'), inWindow()], [0, 1, false, ''])
      })


for (const atOnce of [false, true])
  for (const [what, first] of [['everyone', 'channel-seers-everyone'], ['the last role taken off', 'channel-role-red']] as const)
    for (const [how, status, error] of [['is refused', 403, 'name taken'], ['gets no answer', 502, 'no answer here']] as const)
      test(`settings: ${what} stored${atOnce ? ' at once' : ''} in a channel another owner hides only after the name beside it ${how} goes dark and the next save closes without asking`, async () => {
        byOther({ roles: ['red'] })
        await openOne()
        slow = /^PUT /
        if (atOnce) {
          await pickAndSave('channel-cooldown-15')
          await press('channel-cancel')
          await press('channel-open-one')
        }
        type('channel-name', 'news')
        await pickAndSave(first)
        if (atOnce) {
          breaksOnce()
          waits.splice(0)[0]!.go()
          await pass(500)
        }
        byOther({ roles: [], cooldown: atOnce ? 15 : 0 })
        lost = [PUT_ONE, () => says(status, { error })]
        await answeredInOrder()
        await pass(1000)
        lost = null
        assert.deepEqual([rolePuts().length, lit('seers-everyone', 'role-red'), inWindow()], [1, [true, false], `channel name not saved: ${error}`])
        await elsewhere({ roles: [], hidden: true })
        assert.deepEqual(lit('seers-everyone', 'role-red'), [false, false])
        slow = null
        puts.length = 0
        await nameAndSave('second')
        await pass(500)
        assert.deepEqual([rolePuts().length, puts.filter((put) => put.includes('second')).length, has('channel-name'), inWindow()], [0, 1, false, ''])
      })

for (const by of ['the keys', 'the button'] as const)
  for (const at of ['in turn', 'at once'] as const)
    for (const then of ['is given by another owner later', 'never lands and red is the answer'] as const)
      test(`settings: a green without an answer is over once the last role taken off was stored after it, the green ${then}, ${at}, saved by ${by}`, async () => {
        const save = () => (by === 'the keys' ? saveKey() : submit('channel-name'))
        const goes = async () => {
          for (const { go } of waits.splice(0)) go()
          await pass(1500)
        }
        storing = true
        withThree({ roles: ['red', 'blue'] })
        await openOne()
        slow = /^PUT /
        await press('channel-role-blue')
        await save()
        await press('channel-cancel')
        await press('channel-open-one')
        await press('channel-role-green')
        await save()
        if (at === 'at once') breaksOnce()
        waits.splice(0, 1)[0]!.go()
        await pass(300)
        await press('channel-role-green')
        await press('channel-role-red')
        lost = [ROLES_PUT, noLink]
        await goes()
        await goes()
        lost = null
        slow = null
        assert.equal(inWindow(), 'channel visibility not saved: could not reach the server')
        await save()
        await pass(1000)
        const asks = [keptNow(), isHiddenNow(), inWindow()]
        const at1 = parts.length
        if (then === 'is given by another owner later') await elsewhere({ roles: ['green'], hidden: false })
        else await press('channel-role-red')
        await save()
        await pass(1000)
        const end = then === 'is given by another owner later' ? 'green' : 'red'
        assert.deepEqual([asks, parts.slice(at1).some((part) => part?.remove.includes('green')), keptNow(), inWindow()], [[[], true, 'channel visibility not saved: pick everyone or a role'], false, [end], ''])
      })

for (const by of ['the keys', 'the button'] as const)
  for (const then of ['only looks', 'presses everyone', 'adds blue'] as const)
    test(`settings: a role of the first form is lit in a third one opened while both saves before are sent at once, and she ${then}, saved by ${by}`, async () => {
      const save = () => (by === 'the keys' ? saveKey() : submit('channel-name'))
      storing = true
      await openOne()
      slow = /^PUT /
      for (const id of ['role-red', 'cooldown-15']) {
        await press(`channel-${id}`)
        await save()
        await press('channel-cancel')
        if (id === 'role-red') await press('channel-open-one')
      }
      breaksOnce()
      for (const { go } of waits.splice(0)) go()
      await pass(300)
      assert.deepEqual(waits.map(({ ask }) => ask.split('/').at(-1)), ['roles', 'cooldown'])
      await press('channel-open-one')
      assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue', 'cooldown-15'), [false, true, false, true])
      if (then !== 'only looks') {
        await press(then === 'adds blue' ? 'channel-role-blue' : 'channel-seers-everyone')
        await save()
      }
      await answeredInOrder()
      await pass(1500)
      assert.deepEqual([keptNow(), isHiddenNow(), inWindow()], [{ 'only looks': ['red'], 'presses everyone': [], 'adds blue': ['blue', 'red'] }[then], false, ''])
    })

for (const by of ['the keys', 'the button'] as const)
  for (const own of [false, true])
    test(`settings: a save that has nothing to send and finds no other one out leaves the line of another channel${own ? ' and ends the one of its own' : ''}, saved by ${by}`, async () => {
      await openOne()
      if (own) {
        lost = [/one\/cooldown$/, () => says(403, { error: 'not allowed' })]
        await pickAndSave('channel-cooldown-30')
        await pass(300)
      }
      await press('channel-cancel')
      await press('channel-open-two')
      lost = [/two\/cooldown$/, () => says(403, { error: 'not allowed' })]
      await pickAndSave('channel-cooldown-30')
      await pass(300)
      lost = null
      await press('channel-cancel')
      await press('channel-open-one')
      const other = '#two cooldown not saved: not allowed'
      const first = inWindow()
      const before = puts.length
      await (by === 'the keys' ? saveKey() : submit('channel-name'))
      await pass(300)
      assert.deepEqual([first.includes(other), inWindow(), inOpenForm(), puts.length - before], [true, other, '', 0])
    })

for (const by of ['the keys', 'the button'] as const) {
  const save = () => (by === 'the keys' ? saveKey() : submit('channel-name'))
  for (const mirror of [false, true])
    for (const road of ['first', 'second'] as const)
      test(`settings: a second save pressed before the first list was stored does not ${mirror ? 'take off the blue' : 'give back the red'} another owner changed since when the form is opened again${road === 'second' ? ', after a green that got no answer' : ''}, saved by ${by}`, async () => {
        storing = true
        withThree(mirror ? { roles: ['red', 'blue'] } : {})
        room = { ...room, roles: [...room.roles, role('yellow')] }
        await openOne()
        if (road === 'second') {
          lost = [ROLES_PUT, noLink]
          await press('channel-role-green')
          await save()
          await pass(1500)
          lost = null
          await press('channel-role-green')
          if (!has('channel-name')) await press('channel-open-one')
        }
        slow = /^PUT /
        await press(mirror ? 'channel-role-blue' : 'channel-role-red')
        type('channel-name', 'news')
        await save()
        await press('channel-role-green')
        await save()
        const lists = waits.splice(0, 1)
        await goAll(lists, 300)
        await elsewhere({ roles: mirror ? ['red', 'blue'] : ['blue'] })
        await press('channel-cancel')
        await press('channel-open-one')
        assert.deepEqual(lit('role-red', 'role-blue', 'role-green'), mirror ? [true, true, true] : [false, true, true])
        await press('channel-role-yellow')
        await save()
        const n = parts.length
        lost = [ROLES_PUT, () => {
          lost = null
          return says(409, { error: 'changed somewhere else', code: 'save_left' })
        }]
        await answeredInOrder()
        assert.equal(lost, null)
        await pass(1000)
        const last = parts.slice(n)
        assert.deepEqual([last.some((one) => one?.[mirror ? 'remove' : 'add'].includes(mirror ? 'blue' : 'red')), inWindow()], [false, ''])
      })
}

for (const by of ['the keys', 'the button'] as const) {
  const save = () => (by === 'the keys' ? saveKey() : submit('channel-name'))
  const again = async () => {
    await press('channel-cancel')
    await press('channel-open-one')
  }
  for (const end of ['holds', 'breaks'] as const)
    for (const theirs of [true, false])
      test(`settings: the last role taken off and stored before the question is not on its way in the form opened again, ${theirs ? 'another owner gave it back' : 'the channel is still hidden'}, the connection ${end}, saved by ${by}`, async () => {
      storing = true
      byOther({ roles: ['red', 'blue'] })
      await openOne()
      slow = /^PUT /
      await press('channel-role-blue')
      await save()
      await again()
      await press('channel-role-red')
      type('channel-name', 'news')
      await save()
      waits.splice(0, 1)[0]!.go()
      await pass(300)
      waits.splice(0, 1)[0]!.go()
      await pass(300)
      if (theirs) await elsewhere({ roles: ['red'], hidden: false })
      await again()
      const shown = lit('role-red')[0]
      await press('channel-cooldown-30')
      await save()
      const before = parts.length
      if (end === 'breaks') breaksOnce()
      await answeredInOrder()
      await pass(1000)
      assert.deepEqual([shown, parts.slice(before), keptNow(), isHiddenNow()], theirs ? [true, [], ['red'], false] : [false, [], [], true])
      assert.match(inWindow(), theirs ? /^$/ : /pick everyone or a role$/)
    })
}

const BESIDE_ONE: [string, string, () => Promise<void>][] = [
  ['the red line of another channel', '#two cooldown not saved: not allowed', async () => {
    await openOne()
    await press('channel-cancel')
    await press('channel-open-two')
    lost = [/two\/cooldown$/, () => says(403, { error: 'not allowed' })]
    await pickAndSave('channel-cooldown-30')
    await pass(300)
    await press('channel-cancel')
  }],
  ['the red line of a role saved in the other tab', 'role cooldown not saved: not allowed', async () => {
    await manage('/groups/slop', 'roles')
    await press('role-row-red')
    await press('role-cooldown-15')
    slow = /\/roles\/red$/
    await submit('role-name')
    await press('manage-tab-channels')
    lost = [/\/roles\/red$/, () => says(403, { error: 'not allowed' })]
    await answeredInOrder()
    await pass(300)
  }],
  ['the error of a channel that was not added', 'broke', async () => {
    await openOne()
    await press('channel-cancel')
    lost = [/^POST /, () => says(500, { error: 'broke' })]
    await press('manage-channel-add')
    await pass(300)
  }]
]
for (const by of ['the keys', 'the button'] as const)
  for (const [what, line, starts] of BESIDE_ONE)
    for (const then of ['stored', 'refused', 'asked about'] as const)
      test(`settings: ${what} stays when a save in the open channel is ${then}, saved by ${by}`, async () => {
        await starts()
        lost = then === 'refused' ? [/one\/cooldown$/, () => says(403, { error: 'name taken' })] : null
        slow = null
        await press('channel-open-one')
        const before = inWindow()
        if (then === 'asked about') {
          for (let i = 0; i < 2; i += 1) await press('channel-role-red')
          await elsewhere({ roles: [], hidden: true })
        } else await press('channel-cooldown-30')
        await (by === 'the keys' ? saveKey() : submit('channel-name'))
        await pass(500)
        lost = null
        const own = { stored: '', refused: 'channel cooldown not saved: name taken', 'asked about': 'channel visibility not saved: pick everyone or a role' }[then]
        assert.deepEqual([before, inWindow(), inOpenForm()], [line, line, own])
      })

for (const by of ['the keys', 'the button'] as const) {
  const save = () => (by === 'the keys' ? saveKey() : submit('channel-name'))
  const asksNothing = async () => {
    assert.deepEqual([has('channel-name'), inWindow()], [by === 'the keys', ''])
    if (by === 'the keys') assert.deepEqual(lit('seers-everyone', 'role-red'), [false, false])
    slow = null
    if (!has('channel-name')) await press(has('channel-open-news') ? 'channel-open-news' : 'channel-open-one')
    const lists = rolePuts().length
    await nameAndSave('second')
    await pass(500)
    assert.deepEqual([rolePuts().length - lists, puts.at(-1)?.endsWith('"second"'), has('channel-name'), inWindow()], [0, true, false, ''])
  }
  for (const beside of ['alone', 'with a cooldown'] as const)
    test(`settings: everyone stored at once ${beside} behind a save from before cancel asks nothing more when another owner hides the channel before the cooldown is stored, saved by ${by}`, async () => {
      storing = true
      byOther({ roles: ['red'] })
      await openOne()
      slow = /^PUT /
      await press('channel-cooldown-15')
      await save()
      await press('channel-cancel')
      await press('channel-open-one')
      await press('channel-seers-everyone')
      if (beside === 'with a cooldown') await press('channel-cooldown-30')
      await save()
      breaksOnce()
      waits.splice(0, 1)[0]!.go()
      await pass(300)
      const lists = waits.filter((one) => one.ask.endsWith('/roles'))
      waits = waits.filter((one) => !one.ask.endsWith('/roles'))
      assert.deepEqual([lists.length, waits.length], [1, 1])
      await goAll(lists, 300)
      await elsewhere({ roles: [], hidden: true })
      await answeredInOrder()
      await pass(500)
      await asksNothing()
    })
  for (const beside of ['alone', 'with a name', 'with a cooldown'] as const)
    test(`settings: everyone stored ${beside} asks nothing more when the page hears that another owner hid the channel before her answer, saved by ${by}`, async () => {
      byOther({ roles: ['red'] })
      await openOne()
      slow = /^PUT /
      if (beside === 'with a name') type('channel-name', 'news')
      if (beside === 'with a cooldown') await press('channel-cooldown-30')
      await press('channel-seers-everyone')
      await save()
      room = { ...room, channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, seers_seq: 20, save_seq: 20 } : one)) } as never
      await elsewhere({ roles: [], hidden: true })
      lost = [ROLES_PUT, () => says(200, { channel: 'one', roles: [], hidden: false, seq: 9 })]
      waits.splice(0, 1)[0]!.go()
      await pass(300)
      lost = null
      assert.equal(isHiddenNow(), true)
      await answeredInOrder()
      await pass(500)
      await asksNothing()
    })
}

for (const [by, save] of [['the keys', saveKey], ['the button', () => submit('channel-name')]] as const)
  for (const mirror of [false, true])
    for (const [when, sendsNow] of [['the connection of the first breaks', () => {
      breaksOnce()
      waits.splice(0, 1)[0]!.go()
    }], ['the page is left', () => void globalThis.dispatchEvent(new Event('pagehide'))]] as const)
      test(`settings: a save of the form opened again that is sent at once when ${when} does not ${mirror ? 'take off the blue' : 'give back the red'} another owner changed since the first list was stored, though a second save pressed before that is carried, saved by ${by}`, async () => {
        storing = true
        withThree(mirror ? { roles: ['red', 'blue'] } : {})
        room = { ...room, roles: [...room.roles, role('yellow')] }
        await openOne()
        slow = /^PUT /
        await press(mirror ? 'channel-role-blue' : 'channel-role-red')
        type('channel-name', 'news')
        await save()
        await press('channel-role-green')
        await save()
        await goAll(waits.splice(0, 1), 300)
        await elsewhere({ roles: mirror ? ['red', 'blue'] : ['blue'] })
        await press('channel-cancel')
        await press('channel-open-one')
        assert.deepEqual(lit('role-red', 'role-blue', 'role-green'), mirror ? [true, true, true] : [false, true, true])
        await press('channel-role-yellow')
        await save()
        const n = parts.length
        sendsNow()
        await pass(300)
        await answeredInOrder()
        await pass(1000)
        assert.deepEqual([parts.slice(n).some((one) => one?.[mirror ? 'remove' : 'add'].includes(mirror ? 'blue' : 'red')), keptNow(), inWindow()], [false, mirror ? ['blue', 'green', 'red', 'yellow'] : ['blue', 'green', 'yellow'], ''])
      })

for (const [by, save] of [['the keys', saveKey], ['the button', () => submit('channel-name')]] as const)
  for (const mirror of [false, true])
    for (const when of ['the connection broke', 'the page was left'] as const)
      test(`settings: a second save pressed once the list is stored, while the name of the first is still out after ${when}, does not ${mirror ? 'take off the blue' : 'give back the red'} another owner changed since when the form is opened again, saved by ${by}`, async () => {
        storing = true
        withThree(mirror ? { roles: ['red', 'blue'] } : {})
        room = { ...room, roles: [...room.roles, role('yellow')] }
        await openOne()
        slow = /^PUT /
        await press(mirror ? 'channel-role-blue' : 'channel-role-red')
        type('channel-name', 'news')
        await save()
        if (when === 'the page was left') globalThis.dispatchEvent(new Event('pagehide'))
        else breaksOnce()
        waits.splice(0, 1)[0]!.go()
        await pass(1500)
        const isList = ({ ask }: (typeof waits)[number]) => ask.endsWith('/roles')
        assert.equal(waits.filter(isList).length, 1)
        const list = waits.filter(isList)
        waits = waits.filter((one) => !isList(one))
        assert.ok(waits.length > 0)
        await goAll(list, 300)
        await press('channel-role-green')
        await save()
        await elsewhere({ roles: mirror ? ['red', 'blue'] : ['blue'] })
        await press('channel-cancel')
        await press('channel-open-one')
        assert.deepEqual(lit('role-red', 'role-blue', 'role-green'), mirror ? [true, true, true] : [false, true, true])
        await press('channel-role-yellow')
        await save()
        const n = parts.length
        await answeredInOrder()
        await pass(1000)
        assert.deepEqual([parts.slice(n).some((one) => one?.[mirror ? 'remove' : 'add'].includes(mirror ? 'blue' : 'red')), inWindow()], [false, ''])
      })

for (const [by, save] of [['the keys', saveKey], ['the button', () => submit('channel-name')]] as const)
  for (const [refused, pick] of [['a cooldown', () => press('channel-cooldown-30')], ['a name', () => void type('channel-name', 'news')]] as const)
    for (const told of ['with no form open', "over another channel's form"] as const)
      test(`settings: ${refused} refused ${told} is spoken once, and not again when the form of its channel is opened and cancelled, saved by ${by}`, async () => {
        const look = () => [inWindow().startsWith('#one '), isSpoken('group-manage-error')]
        await openOne()
        slow = /^PUT /
        await pick()
        await save()
        await press('channel-cancel')
        if (told !== 'with no form open') await press('channel-open-two')
        lost = [/^PUT /, () => says(403, { error: 'not allowed' })]
        await answeredInOrder()
        await pass(1000)
        assert.deepEqual(look(), [true, true])
        if (told !== 'with no form open') await press('channel-cancel')
        await press('channel-open-one')
        assert.deepEqual(look(), [false, false])
        await press('channel-cancel')
        assert.deepEqual(look(), [true, false])
        await press('channel-open-two')
        slow = /^PUT /
        await press('channel-cooldown-60')
        await save()
        if (has('channel-name')) await press('channel-cancel')
        await answeredInOrder()
        await pass(1000)
        assert.deepEqual(look(), [true, true])
      })

for (const [by, save] of [['the keys', saveKey], ['the button', () => submit('channel-name')]] as const)
  for (const [moment, isLeft] of [['the cooldown saved after it is still out', null], ['a third save is sent at once behind a cooldown that got no answer, as its connection breaks', false], ['a third save is sent at once behind a cooldown that got no answer, as the page is left', true]] as const)
    for (const then of ['adds blue', 'types a name'] as const)
      test(`settings: a role refused for sure is dark in a form opened while ${moment}, and is not sent again when she ${then}, saved by ${by}`, async () => {
        storing = true
        await openOne()
        slow = /^PUT /
        for (const id of ['channel-role-red', 'channel-cooldown-15']) {
          await press(id)
          await save()
          await press('channel-cancel')
          await press('channel-open-one')
        }
        breaksOnce()
        waits.splice(0, 1)[0]!.go()
        await pass(300)
        if (isLeft !== null) {
          type('channel-name', 'news')
          await save()
        }
        if (has('channel-name')) await press('channel-cancel')
        lost = [ROLES_PUT, () => says(403, { error: 'not allowed' })]
        await goAll(waits.splice(0, 1), 300)
        if (isLeft !== null) {
          breaksOnce()
          await goAll(waits.splice(0), 300)
          if (isLeft) globalThis.dispatchEvent(new Event('pagehide'))
          else {
            breaksOnce()
            waits.splice(0, 1)[0]!.go()
          }
          await pass(300)
        }
        lost = null
        await press('channel-open-one')
        assert.deepEqual(lit('seers-everyone', 'role-red', 'cooldown-15'), [true, false, true])
        if (then === 'adds blue') await press('channel-role-blue')
        else type('channel-name', 'third')
        await save()
        const n = parts.length
        await answeredInOrder()
        await pass(1500)
        assert.deepEqual([parts.slice(n), keptNow(), inWindow().replace(/^#\w+ /, 'channel ')], then === 'adds blue' ? [[{ add: ['blue'], remove: [] }], ['blue'], ''] : [[], [], 'channel visibility not saved: not allowed'])
      })

for (const [by, save] of [['the keys', saveKey], ['the button', () => submit('channel-name')]] as const)
  for (const mirror of [false, true])
    for (const mode of ['goes next', 'is sent at once with it', 'is sent at once with it as the page is left'] as const)
      test(`settings: the form opened again learns that a list saved before cancel is stored while its own name, which ${mode}, is still out, and its next save does not ${mirror ? 'take off the blue' : 'give back the red'} another owner changed since, saved by ${by}`, async () => {
        storing = true
        withThree(mirror ? { roles: ['red', 'blue'] } : {})
        await openOne()
        slow = /^PUT /
        await press(mirror ? 'channel-role-blue' : 'channel-role-red')
        await save()
        await press('channel-cancel')
        await press('channel-open-one')
        type('channel-name', 'news')
        await save()
        if (mode === 'is sent at once with it') {
          breaksOnce()
          waits.splice(0, 1)[0]!.go()
        } else if (mode !== 'goes next') {
          globalThis.dispatchEvent(new Event('pagehide'))
          waits.splice(0, 1)
        }
        await pass(300)
        await goAll(waits.splice(0, 1), 300)
        assert.deepEqual(waits.map(({ ask }) => ask.split('/').at(-1)), ['one'])
        await press('channel-role-green')
        await save()
        await elsewhere({ roles: mirror ? ['red', 'blue'] : ['blue'] })
        const n = parts.length
        await answeredInOrder()
        await pass(1500)
        assert.deepEqual([parts.slice(n), inWindow()], [[{ add: ['green'], remove: [] }], ''])
      })

for (const [by, save] of [['the keys', saveKey], ['the button', () => submit('channel-name')]] as const)
  for (const then of ['adds blue', 'types a name'] as const)
    test(`settings: a role refused for sure is dark in the form opened again while the cooldown of that same save is still out, and is not sent again when she ${then}, saved by ${by}`, async () => {
      storing = true
      await openOne()
      slow = /^PUT /
      await press('channel-role-red')
      await press('channel-cooldown-15')
      await save()
      lost = [ROLES_PUT, () => says(403, { error: 'not allowed' })]
      await goAll(waits.splice(0, 1), 300)
      lost = null
      assert.deepEqual(waits.map(({ ask }) => ask.split('/').at(-1)), ['cooldown'])
      await press('channel-cancel')
      await press('channel-open-one')
      assert.deepEqual(lit('seers-everyone', 'role-red', 'cooldown-15'), [true, false, true])
      if (then === 'adds blue') await press('channel-role-blue')
      else type('channel-name', 'news')
      await save()
      const n = parts.length
      await answeredInOrder()
      await pass(1500)
      assert.deepEqual([parts.slice(n), keptNow(), has('channel-name')], [then === 'adds blue' ? [{ add: ['blue'], remove: [] }] : [], then === 'adds blue' ? ['blue'] : [], by === 'the keys'])
      if (then === 'types a name') assert.match(inWindow(), /^(#news|channel) visibility not saved: not allowed$/)
    })

for (const [by, save] of [['the keys', saveKey], ['the button', () => submit('channel-name')]] as const)
  for (const first of ['was stored', 'never landed'] as const)
    for (const theirs of ['stays', 'was taken off again'] as const)
      for (const beside of ['a name', 'nothing'] as const)
        test(`settings: the last role taken off and lit again is added by the second try beside a role of another owner that ${theirs}, when the take-off ${first}, with ${beside}, saved by ${by}`, async () => {
          storing = true
          withThree({ roles: ['red'] })
          await openOne()
          await press('channel-role-red')
          await elsewhere({ roles: ['red', 'green'] })
          slow = /^PUT /
          await save()
          await press('channel-role-red')
          if (beside === 'a name') type('channel-name', 'news')
          await save()
          if (theirs !== 'stays') byOther({ roles: ['red'] })
          breaksOnce()
          if (first === 'was stored') byOther({ roles: theirs === 'stays' ? ['green'] : [], hidden: theirs !== 'stays' })
          waits.splice(0)[0]!.go()
          await pass(300)
          await answeredInOrder()
          await pass(1000)
          assert.deepEqual([parts, keptNow(), isHiddenNow(), inWindow()], [[{ add: ['red'], remove: [] }], theirs === 'stays' ? ['green', 'red'] : ['red'], false, ''])
          assert.equal(has('channel-name') && keys.save!.dirty, false)
        })

for (const [by, save] of [['the keys', saveKey], ['the button', () => submit('channel-name')]] as const)
  for (const mirror of [false, true])
    for (const mode of ['goes next', 'is sent at once with it', 'is sent at once with it as the page is left'] as const)
      test(`settings: the form opened again learns that a list saved before cancel is stored, also when she ticked a role before the answer and her own name, which ${mode}, is still out, and its next save does not ${mirror ? 'take off the blue' : 'give back the red'} another owner changed since, saved by ${by}`, async () => {
        storing = true
        withThree(mirror ? { roles: ['red', 'blue'] } : {})
        await openOne()
        slow = /^PUT /
        await press(mirror ? 'channel-role-blue' : 'channel-role-red')
        await save()
        await press('channel-cancel')
        await press('channel-open-one')
        type('channel-name', 'news')
        await save()
        if (mode === 'is sent at once with it') {
          breaksOnce()
          waits.splice(0, 1)[0]!.go()
        } else if (mode !== 'goes next') {
          globalThis.dispatchEvent(new Event('pagehide'))
          waits.splice(0, 1)
        }
        await pass(300)
        await press('channel-role-green')
        await goAll(waits.splice(0, 1), 300)
        assert.deepEqual(waits.map(({ ask }) => ask.split('/').at(-1)), ['one'])
        await save()
        await elsewhere({ roles: mirror ? ['red', 'blue'] : ['blue'] })
        const n = parts.length
        await answeredInOrder()
        await pass(1500)
        assert.deepEqual([parts.slice(n), inWindow()], [[{ add: ['green'], remove: [] }], ''])
      })

const OUT_OF_RANGE = 'cooldown: 0 to 120 seconds'
for (const [by, save] of [['the keys', saveKey], ['the button', () => submit('channel-name')]] as const)
  for (const [where, isCarried] of [['the name of that same save is still out', false], ['the name saved after it is sent at once with it', true]] as const)
    for (const then of ['saves it again', 'picks another one'] as const)
      test(`settings: a cooldown refused as out of range stays lit with its reason in the form opened again while ${where}, and she ${then}, saved by ${by}`, async () => {
        await openOne()
        slow = /^PUT /
        await press('channel-cooldown-300')
        if (isCarried) {
          await save()
          await press('channel-cancel')
          await press('channel-open-one')
        }
        type('channel-name', 'news')
        await save()
        if (isCarried) {
          breaksOnce()
          waits.splice(0, 1)[0]!.go()
          await pass(300)
        }
        assert.match(waits[0]!.ask, /cooldown$/)
        lost = [/cooldown$/, () => says(400, { error: OUT_OF_RANGE })]
        await goAll(waits.splice(0, 1), 300)
        lost = null
        assert.deepEqual(waits.map(({ ask }) => ask.split('/').at(-1)), ['one'])
        await press('channel-cancel')
        await press('channel-open-one')
        assert.deepEqual(lit('cooldown-0', 'cooldown-300'), [false, true])
        await answeredInOrder()
        await pass(1500)
        assert.deepEqual([lit('cooldown-0', 'cooldown-300'), keys.save!.dirty, inWindow()], [[false, true], true, `channel cooldown not saved: ${OUT_OF_RANGE}`])
        const n = puts.length
        if (then === 'picks another one') await press('channel-cooldown-60')
        await save()
        await pass(1000)
        assert.deepEqual([puts.slice(n), inWindow(), has('channel-name')], [[`news/cooldown ${then === 'picks another one' ? 60 : 300}`], '', by === 'the keys'])
      })

for (const [by, save] of [['the keys', saveKey], ['the button', () => submit('channel-name')]] as const)
  for (const mode of ['in turn', 'at once'] as const)
    for (const then of ['does nothing more', 'adds blue', 'types a name'] as const)
      test(`settings: a role saved before cancel that is refused for sure goes dark in the form that is already open, and is not sent again when she ${then}, both saves ${mode}, saved by ${by}`, async () => {
        storing = true
        await openOne()
        slow = /^PUT /
        await press('channel-role-red')
        await save()
        await press('channel-cancel')
        await press('channel-open-one')
        await press('channel-cooldown-15')
        await saveKey()
        if (mode === 'at once') {
          breaksOnce()
          waits.splice(0, 1)[0]!.go()
          await pass(300)
        }
        assert.deepEqual(lit('seers-everyone', 'role-red', 'cooldown-15'), [false, true, true])
        lost = [ROLES_PUT, () => says(403, { error: 'not allowed' })]
        await goAll(waits.splice(0, 1), 300)
        lost = null
        assert.deepEqual(lit('seers-everyone', 'role-red', 'cooldown-15'), [true, false, true])
        if (then === 'adds blue') await press('channel-role-blue')
        if (then === 'types a name') type('channel-name', 'news')
        if (then !== 'does nothing more') await save()
        const n = parts.length
        await answeredInOrder()
        await pass(1500)
        const closes = by === 'the button' && then !== 'does nothing more'
        assert.deepEqual([parts.slice(n), keptNow(), has('channel-name')], then === 'adds blue' ? [[{ add: ['blue'], remove: [] }], ['blue'], !closes] : [[], [], !closes])
        if (!closes) assert.equal(keys.save!.dirty, false)
        if (then !== 'adds blue') assert.equal(inWindow(), `${closes ? '#news' : 'channel'} visibility not saved: not allowed`)
      })

const LEFT_BETWEEN: [string, () => Promise<void>][] = [
  ['the roles tab was open in between', async () => {
    await press('manage-tab-roles')
    await press('manage-tab-channels')
  }],
  ['settings were closed in between', async () => {
    await shut()
    await pass(300)
    await press('group-manage-open')
    await press('manage-tab-channels')
  }]
]
for (const [how, away] of LEFT_BETWEEN) {
  test(`settings: everyone and then the role again, picked while a name is saved, stays lit once everyone from before is stored, and a save sends it: ${how}`, async () => {
    byOther({ roles: ['red'] })
    await openOne()
    slow = /^PUT /
    await pickAndSave('channel-seers-everyone')
    await away()
    await press('channel-open-one')
    await nameAndSave('news')
    await press('channel-seers-everyone')
    await press('channel-role-red')
    byOther({ roles: [] })
    await answeredInOrder()
    keptAs('news')
    await pass(300)
    assert.deepEqual([has('channel-name'), has('channel-name') && lit('seers-everyone', 'role-red'), inWindow()], [true, [false, true], ''])
    parts.length = 0
    await submit('channel-name')
    await pass(500)
    assert.deepEqual([parts, has('channel-name'), inWindow()], [[{ add: ['red'], remove: [] }], false, ''])
  })

  test(`settings: everyone and then the role again, saved while everyone from before is still out, keeps the channel to that role: ${how}`, async () => {
    byOther({ roles: ['red'] })
    await openOne()
    slow = /^PUT /
    await pickAndSave('channel-seers-everyone')
    await away()
    await press('channel-open-one')
    await press('channel-seers-everyone')
    await press('channel-role-red')
    await submit('channel-name')
    byOther({ roles: [] })
    await answeredInOrder()
    await pass(500)
    assert.deepEqual([rolePuts(), parts.at(-1), has('channel-name'), inWindow()], [['one/roles []', 'one/roles ["red"]'], { add: ['red'], remove: [] }, false, ''])
  })
}

test('settings: everyone and then the role again stays lit once the page hears that everyone from before cancel was stored without an answer, and a save sends it', async () => {
  await openedBehind({ roles: ['red'] }, ['channel-seers-everyone'])
  await nameAndSave('news')
  await press('channel-seers-everyone')
  await press('channel-role-red')
  lost = [ROLES_PUT, () => (lost = null, byOther({ roles: [] }), says(502, { error: 'no answer here' }))]
  waits.splice(0, 1)[0]!.go()
  await pass(300)
  await elsewhere({ roles: [] })
  await answeredInOrder()
  keptAs('news')
  await pass(300)
  assert.deepEqual([has('channel-name'), has('channel-name') && lit('seers-everyone', 'role-red'), inWindow()], [true, [false, true], ''])
  parts.length = 0
  await submit('channel-name')
  await pass(500)
  assert.deepEqual([parts, has('channel-name')], [[{ add: ['red'], remove: [] }], false])
})

test('settings: a role stored after everyone follows another owner who opens the channel before its answer came, and a name goes alone', async () => {
  byOther({ roles: ['red'] })
  await openOne()
  await press('channel-seers-everyone')
  await saveKey()
  await pass(300)
  await elsewhere({ roles: [] })
  await press('channel-role-red')
  slow = ROLES_PUT
  await saveKey()
  lost = [ROLES_PUT, () => (lost = null, says(200, { channel: 'one', roles: ['red'], seq: 8 }))]
  room = { ...counted({ save_seq: 9 }), save_seq: 9 } as typeof room
  await elsewhere({ roles: [] })
  await answeredInOrder()
  await pass(300)
  assert.deepEqual(lit('seers-everyone', 'role-red'), [true, false])
  puts.length = 0
  await nameAndSave('news')
  await pass(500)
  assert.deepEqual([puts, has('channel-name'), inWindow()], [['one "news"'], false, ''])
})

for (const own of [false, true])
  test(`settings: everyone and then the role again, picked while a name is saved, is her pick and is sent next once another owner opens the channel${own ? ', also when her own everyone was stored before he kept it to the role' : ''}`, async () => {
    byOther({ roles: ['red'] })
    await openOne()
    if (own) {
      await press('channel-seers-everyone')
      await saveKey()
      await pass(300)
      await elsewhere({ roles: [] })
      await elsewhere({ roles: ['red'] })
      assert.deepEqual(lit('seers-everyone', 'role-red'), [false, true])
    }
    slow = /^PUT /
    type('channel-name', 'news')
    await saveKey()
    await press('channel-seers-everyone')
    await press('channel-role-red')
    await elsewhere({ roles: [] })
    await answeredInOrder()
    keptAs('news')
    await pass(300)
    assert.deepEqual(lit('seers-everyone', 'role-red'), [false, true])
    puts.length = 0
    await nameAndSave('second')
    await pass(500)
    assert.deepEqual([puts, inWindow()], [['news/roles ["red"]', 'news "second"'], ''])
  })

for (const own of [false, true])
  for (const by of ['the save keys', 'the button'])
    test(`settings: everyone and then the role again is her pick and is sent when another owner opens the channel, saved with ${by}${own ? ', also after an everyone of hers that got no answer' : ''}`, async () => {
      byOther({ roles: [own ? 'red' : 'blue'] })
      await openOne()
      if (own) {
        lost = [ROLES_PUT, () => (lost = null, says(502, { error: 'no answer here' }))]
        await pickAndSave('channel-seers-everyone')
        await pass(500)
        await press('channel-cancel')
        await elsewhere({ roles: ['blue'] })
        await press('channel-open-one')
      }
      await press('channel-seers-everyone')
      await press('channel-role-blue')
      assert.deepEqual([lit('seers-everyone', 'role-blue'), keys.save!.dirty], [[false, true], false])
      await elsewhere({ roles: [] })
      assert.deepEqual([lit('seers-everyone', 'role-blue'), keys.save!.dirty], [[false, true], true])
      puts.length = 0
      await (by === 'the button' ? submit('channel-name') : saveKey())
      byOther({ roles: ['blue'] })
      await pass(500)
      assert.deepEqual([rolePuts(), parts.at(-1), has('channel-name') ? lit('seers-everyone', 'role-blue') : null, inWindow()], [['one/roles ["blue"]'], { add: ['blue'], remove: [] }, by === 'the button' ? null : [false, true], ''])
    })

for (const now of [[], ['red'], ['blue', 'red']])
  test(`settings: a role pressed off and on with no everyone between follows the page when another owner ${now.length === 0 ? 'opens the channel' : now.length === 1 ? 'keeps it to another role' : 'adds a role'}`, async () => {
    byOther({ roles: ['blue'] })
    await openOne()
    for (let i = 0; i < 2; i += 1) await press('channel-role-blue')
    await elsewhere({ roles: now })
    assert.deepEqual([lit('seers-everyone', 'role-blue', 'role-red'), keys.save!.dirty], [[now.length === 0, now.includes('blue'), now.includes('red')], false])
    puts.length = 0
    await submit('channel-name')
    await pass(500)
    assert.deepEqual([puts, has('channel-name'), inWindow()], [[], false, ''])
  })

for (const part of ['name', 'cooldown'] as const)
  for (const by of ['the save keys', 'the button'])
    test(`settings: everyone and then the role again is sent with a ${part} saved with ${by} after her own everyone is stored`, async () => {
      await openedBehind({ roles: ['red'] }, ['channel-seers-everyone'])
      await press('channel-seers-everyone')
      await press('channel-role-red')
      if (part === 'name') type('channel-name', 'news')
      else await press('channel-cooldown-15')
      byOther({ roles: [] })
      await answeredInOrder()
      assert.deepEqual(lit('seers-everyone', 'role-red'), [false, true])
      puts.length = 0
      await (by === 'the button' ? submit('channel-name') : saveKey())
      if (part === 'name') keptAs('news', 'red')
      else byOther({ roles: ['red'], cooldown: 15 })
      await pass(500)
      assert.deepEqual([puts, parts.at(-1), has('channel-name') ? lit('seers-everyone', 'role-red') : null, inWindow()], [['one/roles ["red"]', part === 'name' ? 'one "news"' : 'one/cooldown 15'], { add: ['red'], remove: [] }, by === 'the button' ? null : [false, true], ''])
    })

for (const part of ['name', 'cooldown'] as const)
  for (const by of ['the save keys', 'the button'])
    test(`settings: everyone and then the role again stays lit and is sent next when a ${part} saved with ${by} is out as her own everyone is heard`, async () => {
      byOther({ roles: ['red'] })
      await openOne()
      lost = [ROLES_PUT, () => (lost = null, says(502, { error: 'no answer here' }))]
      await pickAndSave('channel-seers-everyone')
      await pass(500)
      await press('channel-cancel')
      await press('channel-open-one')
      await press('channel-seers-everyone')
      await press('channel-role-red')
      if (part === 'name') type('channel-name', 'news')
      else await press('channel-cooldown-15')
      slow = /^PUT /
      puts.length = 0
      await (by === 'the button' ? submit('channel-name') : saveKey())
      await elsewhere({ roles: [] })
      await answeredInOrder()
      if (part === 'name') keptAs('news')
      else await elsewhere({ cooldown: 15 })
      await pass(500)
      assert.deepEqual([puts, has('channel-name'), has('channel-name') && lit('seers-everyone', 'role-red')], [[part === 'name' ? 'one "news"' : 'one/cooldown 15'], true, [false, true]])
      await submit('channel-name')
      await pass(500)
      assert.deepEqual([rolePuts().length, parts.at(-1), has('channel-name')], [1, { add: ['red'], remove: [] }, false])
    })

test('settings: everyone and then the role again keeps the form open when her own everyone is heard while a name is sent at once, and the next save sends the role', async () => {
  byOther({ roles: ['red'] })
  await openOne()
  lost = [ROLES_PUT, () => (lost = null, says(502, { error: 'no answer here' }))]
  await pickAndSave('channel-seers-everyone')
  await pass(500)
  await press('channel-cancel')
  await press('channel-open-one')
  slow = /^PUT /
  await nameAndSave('news')
  await press('channel-seers-everyone')
  await press('channel-role-red')
  breaksOnce()
  waits.splice(0)[0]!.go()
  await pass(500)
  await elsewhere({ roles: [] })
  await answeredInOrder()
  keptAs('news')
  await pass(500)
  assert.deepEqual([has('channel-name'), has('channel-name') && lit('seers-everyone', 'role-red')], [true, [false, true]])
  await submit('channel-name')
  await pass(500)
  assert.deepEqual([rolePuts().at(-1)!.split(' ')[1], parts.at(-1), has('channel-name')], ['["red"]', { add: ['red'], remove: [] }, false])
})

test('settings: everyone and then the role again, saved while everyone from before cancel is out, keeps the channel to that role when both are sent at once', async () => {
  byOther({ roles: ['red'] })
  const held = await carriedAtOnce(() => pickAndSave('channel-seers-everyone'), () => pickAndSave('channel-seers-everyone', 'channel-role-red'))
  byOther({ roles: [] })
  await goAll(held)
  await answeredInOrder()
  await pass(500)
  assert.deepEqual([rolePuts(), parts, has('channel-name'), inWindow()], [['one/roles ["red"]'], [undefined], false, ''])
})

for (const [how, answer, told] of [['stored', null, ''], ['refused', () => says(403, { error: 'not your channel' }), 'channel name not saved: not your channel']] as const)
  test(`settings: everyone and then the role again, saved with a name that is ${how}, keeps the channel to that role when everyone from before cancel is sent at once with it`, async () => {
    byOther({ roles: ['red'] })
    const held = await carriedAtOnce(() => pickAndSave('channel-seers-everyone'), async () => {
      type('channel-name', 'news')
      await pickAndSave('channel-seers-everyone', 'channel-role-red')
    })
    byOther({ roles: [] })
    if (answer) lost = [PUT_ONE, answer]
    await goAll(held)
    await answeredInOrder()
    await pass(500)
    assert.deepEqual([rolePuts().map((put) => put.split(' ')[1]), parts, has('channel-name'), inWindow()], [['["red"]'], [undefined], told !== '', told])
  })

for (const by of ['the save keys', 'the button'])
  test(`settings: everyone and then the role again stays lit when everyone from before cancel, saved with ${by}, is stored before she saves, and the save keeps the channel to that role`, async () => {
    byOther({ roles: ['red'] })
    await openOne()
    slow = /^PUT /
    await press('channel-seers-everyone')
    await (by === 'the button' ? submit('channel-name') : saveKey())
    await press('channel-cancel')
    await press('channel-open-one')
    await press('channel-seers-everyone')
    await press('channel-role-red')
    byOther({ roles: [] })
    await answeredInOrder()
    await pass(500)
    assert.deepEqual([has('channel-name'), has('channel-name') && lit('seers-everyone', 'role-red'), inWindow()], [true, [false, true], ''])
    await submit('channel-name')
    await pass(500)
    assert.deepEqual([rolePuts(), parts.at(-1), has('channel-name'), inWindow()], [['one/roles []', 'one/roles ["red"]'], { add: ['red'], remove: [] }, false, ''])
  })

for (const [how, answer, line] of [
  ['stored', null, 'channel name not saved: name taken'],
  ['refused', () => says(403, { error: 'not your channel' }), 'channel visibility and name not saved: not your channel, name taken'],
  ['left without an answer', () => says(502, { error: 'no answer here' }), 'channel visibility and name not saved: no answer here, name taken']
] as const)
  test(`settings: a name refused at once beside everyone from before cancel keeps its own reason when the role sent in its place is ${how}`, async () => {
    byOther({ roles: ['red'] })
    const held = await carriedAtOnce(() => pickAndSave('channel-seers-everyone'), async () => {
      type('channel-name', 'news')
      await pickAndSave('channel-seers-everyone', 'channel-role-red')
    })
    await elsewhere({ roles: [] })
    if (how === 'stored') byOther({ roles: ['red'] })
    lost = answer && [ROLES_PUT, answer]
    await goAll(held.slice(0, 1), 300)
    lost = [PUT_ONE, () => says(403, { error: 'name taken' })]
    await goAll(held.slice(1), 1500)
    assert.deepEqual([rolePuts().map((put) => put.split(' ')[1]), lit('seers-everyone', 'role-red'), stage.shown, inWindow()], [['["red"]'], [false, true], [], line])
  })

test('settings: a role sent at once in place of everyone from before cancel carries a later number than the save she cancelled', async () => {
  byOther({ roles: ['red'] })
  turns.length = 0
  const held = await carriedAtOnce(() => pickAndSave('channel-seers-everyone'), () => pickAndSave('channel-seers-everyone', 'channel-role-red'))
  byOther({ roles: [] })
  await goAll(held)
  await answeredInOrder()
  await pass(500)
  const sent = turns.map((turn) => (turn as { n: number }).n)
  const [cancelled, later] = [...new Set(sent)]
  assert.deepEqual([rolePuts().length, [...sent].sort((a, b) => a - b), new Set(sent).size, later! > cancelled!], [1, sent, 2, true])
})

for (const atOnce of [false, true])
  for (const [how, id, lights] of [['the form is closed', 'channel-cancel', null], ['the role is taken off again', 'channel-role-red', [true, false]], ['everyone is pressed', 'channel-seers-everyone', [true, false]]] as const)
    test(`settings: a role saved while everyone from before cancel is out is sent ${atOnce ? 'in its place' : 'after it'} although ${how} meanwhile, ${atOnce ? 'both at once' : 'in turn'}`, async () => {
      byOther({ roles: ['red'] })
      const save = () => pickAndSave('channel-seers-everyone', 'channel-role-red')
      if (atOnce) await carriedAtOnce(() => pickAndSave('channel-seers-everyone'), save).then((held) => waits.push(...(held as typeof waits)))
      else {
        await openedBehind({ roles: ['red'] }, ['channel-seers-everyone'])
        await save()
      }
      byOther({ roles: [] })
      await press(id)
      await answeredInOrder()
      await pass(500)
      assert.deepEqual([rolePuts(), parts.at(-1), has('channel-name') ? lit('seers-everyone', 'role-red') : null, stage.shown, inWindow()], [[...(atOnce ? [] : ['one/roles []']), 'one/roles ["red"]'], atOnce ? undefined : { add: ['red'], remove: [] }, lights, [], ''])
    })

for (const [how, roles, told] of [
  ['is there beside the blue another owner gave', ['red', 'blue'], false],
  ['was swapped for blue by another owner', ['blue'], true]
] as const)
  for (const atOnce of [false, true])
    test(`settings: a red that got no answer is ${told ? 'still told' : 'no longer told'} once it ${how}, and who sees it is answered with what is stored${atOnce ? ', sent at once with a cooldown' : ''}`, async () => {
      await openOne()
      lost = [ROLES_PUT, () => (lost = null, says(502, { error: 'no answer here' }))]
      await pickAndSave('channel-role-red')
      await pass(500)
      await press('channel-cancel')
      await press('channel-open-one')
      slow = /^PUT /
      await press('channel-cooldown-15')
      await saveKey()
      for (let i = 0; i < 2; i += 1) await press('channel-role-red')
      await elsewhere({ roles: [], hidden: true })
      await saveKey()
      await press('channel-cancel')
      await press('channel-open-one')
      await press('channel-cooldown-60')
      await saveKey()
      waits.splice(0, 1)[0]!.go()
      await pass(300)
      await elsewhere({ roles: [...roles], hidden: false })
      await press('channel-cancel')
      await press('channel-open-one')
      for (let i = 0; i < 2; i += 1) await press('channel-role-blue')
      await nameAndSave('news')
      if (atOnce) breaksOnce()
      byOther({ cooldown: 60 })
      await answerAll()
      await pass(1000)
      assert.deepEqual([inWindow(), has('channel-name')], [told ? here('channel visibility not saved: no answer here') : '', false])
    })

test('settings: a red that got no answer is not told any more once her later save of blue without it is stored, also when it was sent again at once with a later cooldown', async () => {
  const next = async (ms = 300) => {
    waits.splice(0, 1)[0]!.go()
    await pass(ms)
  }
  const again = async () => {
    await press('channel-cancel')
    await press('channel-open-one')
  }
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-role-blue')
  breaksOnce()
  await next()
  await again()
  await pickAndSave('channel-role-red')
  breaksOnce()
  await next()
  await again()
  await press('channel-cooldown-15')
  await saveKey()
  lost = [ROLES_PUT, () => (lost = null, says(502, { error: 'no answer here' }))]
  await next()
  breaksOnce()
  await next()
  await again()
  for (let i = 0; i < 2; i += 1) await press('channel-role-red')
  await elsewhere({ roles: [], hidden: true })
  await saveKey()
  await again()
  await press('channel-cooldown-60')
  await saveKey()
  await next(0)
  await next()
  await elsewhere({ roles: ['blue'], hidden: false })
  await again()
  for (let i = 0; i < 2; i += 1) await press('channel-role-blue')
  await nameAndSave('news')
  byOther({ cooldown: 60 })
  await answerAll()
  await pass(1000)
  assert.deepEqual([rolePuts().at(-1), inWindow(), has('channel-name')], ['one/roles ["blue"]', '', false])
})

const REMOVAL_LOST: [string, string[], (() => Promise<void>)?][] = [
  ['while the role is still on the channel', ['blue', 'green']],
  ['when another owner gives back the one they had taken off', ['green', 'red'], async () => {
    await elsewhere({ roles: ['green'] })
    await press('channel-role-green')
  }]
]
for (const atOnce of [false, true])
  for (const [how, roles, meanwhile] of REMOVAL_LOST)
    test(`settings: a role taken off that got no answer on the second try is still told ${how}, and who sees it is answered with what is stored${atOnce ? ', sent at once with a cooldown' : ''}`, async () => {
      await waitsAfterRepeat({ roles: ['blue', 'red'] }, 2, saveKey, meanwhile)
      slow = /^PUT /
      await press('channel-cancel')
      await press('channel-open-one')
      await press('channel-cooldown-15')
      await saveKey()
      for (const id of ['red', 'blue', 'green']) if (lit(`role-${id}`)[0]) await press(`channel-role-${id}`)
      await elsewhere({ roles: [], hidden: true })
      await saveKey()
      await press('channel-cancel')
      await press('channel-open-one')
      await press('channel-cooldown-60')
      await saveKey()
      waits.splice(0, 1)[0]!.go()
      await pass(300)
      await elsewhere({ roles: [...roles], hidden: false })
      await press('channel-cancel')
      await press('channel-open-one')
      for (let i = 0; i < 2; i += 1) await press('channel-role-green')
      await nameAndSave('news')
      if (atOnce) breaksOnce()
      byOther({ cooldown: 60 })
      await answerAll()
      await pass(1000)
      assert.deepEqual([inWindow(), has('channel-name')], [here('channel visibility not saved: could not reach the server'), false])
    })


test('settings: a red that got no answer is no longer told once a blue saved after it, and sent at once after a broken connection, is stored', async () => {
  const again = async () => {
    await press('channel-cancel')
    await press('channel-open-one')
  }
  const next = async () => {
    waits.splice(0, 1)[0]!.go()
    await pass(300)
  }
  await openOne()
  lost = [ROLES_PUT, () => (lost = null, says(502, { error: 'no answer here' }))]
  await pickAndSave('channel-role-red')
  await pass(500)
  await again()
  breaksOnce()
  await press('channel-role-blue')
  await saveKey()
  await pass(500)
  assert.deepEqual([rolePuts(), parts], [['one/roles ["red"]', 'one/roles ["blue"]', 'one/roles ["blue"]'], [{ add: ['blue'], remove: [] }]])
  await elsewhere({ roles: [] })
  await again()
  slow = /^PUT /
  await press('channel-cooldown-15')
  await saveKey()
  for (let i = 0; i < 2; i += 1) await press('channel-role-red')
  await elsewhere({ roles: [], hidden: true })
  await saveKey()
  await again()
  await press('channel-cooldown-60')
  await saveKey()
  await next()
  await elsewhere({ roles: ['blue'], hidden: false })
  await again()
  for (let i = 0; i < 2; i += 1) await press('channel-role-blue')
  await nameAndSave('news')
  byOther({ cooldown: 60 })
  await answerAll()
  await pass(1000)
  assert.deepEqual([inWindow(), has('channel-name')], ['', false])
})

for (const at of ['is still out as she saves', 'is stored before she saves', 'is sent at once with it'] as const)
  for (const named of [false, true])
    for (const by of ['the button', 'the keys'] as const)
      test(`settings: the last role taken off${named ? ', with a name,' : ''} in the form opened again ends hidden and asks who sees it when the save from before cancel ${at}, saved by ${by}`, async () => {
        const firstStored = () => (lost = [ROLES_PUT, () => (lost = null, byOther({ roles: ['red'] }), says(200, { channel: 'one', roles: ['red'] }))])
        const save = async () => {
          if (named) type('channel-name', 'news')
          await (by === 'the keys' ? saveKey() : submit('channel-name'))
        }
        const seen = () => lit('seers-everyone', 'role-red', 'role-blue')
        await openedBehind({ roles: ['red', 'blue'] }, ['channel-role-blue'])
        assert.deepEqual(seen(), [false, true, false])
        await press('channel-role-red')
        assert.deepEqual(seen(), [false, false, false])
        const isOut = at !== 'is stored before she saves'
        if (isOut) await save()
        if (at === 'is sent at once with it') breaksOnce()
        else firstStored()
        waits.splice(0, 1)[0]!.go()
        await pass(300)
        if (!isOut) {
          await elsewhere({ roles: ['red'] })
          assert.deepEqual(seen(), [false, false, false])
          await save()
        }
        lost = [ROLES_PUT, () => (lost = null, byOther({ roles: [], hidden: true }), says(200, { channel: 'one', roles: [], hidden: true }))]
        await answeredInOrder()
        await pass(500)
        assert.deepEqual([stage.shown, inWindow(), has('channel-name')], [[], 'channel visibility not saved: pick everyone or a role', true])
        assert.deepEqual(seen(), [false, false, false])
        assert.deepEqual(puts.filter((put) => put.includes('"news"')), named ? ['one "news"'] : [])
      })

const toldNow = () => JSON.stringify([stage.shown, store.get(waitingAtom)])
const noAnswer = (path: RegExp): [RegExp, () => Response] => [path, () => says(502, { error: 'no answer here' })]

test('channel window: a rename left unwritten is not told when nobody can say how a newer one of the window ended', async () => {
  await nameLate()
  await pressAgain('name', 'newer')
  await shutOne(SHUT.edit)
  const [older, newer] = waits.splice(0)
  slow = null
  lost = noAnswer(new RegExp(`${PUT_ONE.source}|${GROUP_READ.source}`))
  newer!.go()
  await pass(12_000)
  assert.match(toldNow(), /save #one.*no answer here/)
  lost = leftBehind()
  older!.go()
  await pass(12_000)
  lost = null
  assert.match(toldNow(), /save #one.*no answer here/)
  assert.doesNotMatch(toldNow(), /changed somewhere else/)
})

test('channel window: a rename the server failed on is told too when nobody can say how a newer one of the window ended', async () => {
  await nameLate()
  await pressAgain('name', 'newer')
  await shutOne(SHUT.edit)
  const [older, newer] = waits.splice(0)
  slow = null
  lost = noAnswer(new RegExp(`${PUT_ONE.source}|${GROUP_READ.source}`))
  newer!.go()
  await pass(12_000)
  lost = [PUT_ONE, () => says(500, { error: 'broke' })]
  older!.go()
  await pass(12_000)
  lost = null
  assert.match(toldNow(), /save #one.*no answer here/)
  assert.match(toldNow(), /broke/)
})

test('settings: a rename left unwritten is not told when nobody can say how a newer one of the channel window ended', async () => {
  const { older, newer } = await settingsThenWindow(false)
  await shutOne(SHUT.edit)
  lost = noAnswer(new RegExp(`${PUT_ONE.source}|${GROUP_READ.source}`))
  newer.go()
  await pass(12_000)
  assert.match(toldNow(), /save #one.*no answer here/)
  lost = leftBehind()
  older.go()
  await pass(12_000)
  lost = null
  assert.match(toldNow(), /save #one.*no answer here/)
  assert.doesNotMatch(toldNow(), /changed somewhere else/)
})

const settingsRenames = async (...names: string[]) => {
  await press('group-manage-open')
  await pass(300)
  await press('manage-tab-channels')
  await press('channel-open-one')
  for (const name of names) {
    type('channel-name', name)
    await submit('channel-name')
  }
}

for (const [what, answer, next, tells] of [
  ['gets no answer and the next one there is refused', () => says(502, { error: 'no answer here' }), ['third'], /name taken$/],
  ['breaks off and the next one there is refused', () => {
    throw new TypeError('Load failed')
  }, ['third'], /name taken$/],
  ['gets no answer, but not when that is told', () => says(502, { error: 'no answer here' }), ['third', 'newer'], /no answer here$/]
] as const)
  test(`channel window: a rename left unwritten is told when one in settings ${what}`, async () => {
    await nameLate()
    await shutOne(SHUT.edit)
    const [first] = waits.splice(0)
    await settingsRenames('newer', ...next)
    const [second] = waits.splice(0)
    slow = null
    lost = [PUT_ONE, () => {
      lost = [PUT_ONE, () => says(409, { error: 'name taken' })]
      return answer()
    }]
    second!.go()
    await pass(12_000)
    assert.match(inWindow(), tells)
    await shut()
    lost = leftBehind()
    first!.go()
    await pass(500)
    lost = null
    assert.equal(/changed somewhere else/.test(toldNow()), !what.endsWith('told'))
  })

test('channel window: a rename left unwritten is not told when one in settings gets no answer and the old name is typed back and stored there', async () => {
  await nameLate()
  await shutOne(SHUT.edit)
  const [first] = waits.splice(0)
  await settingsRenames('newer', 'one')
  const [second] = waits.splice(0)
  slow = null
  lost = refusesOnce(502)
  windowSent()
  second!.go()
  await pass(12_000)
  assert.deepEqual([windowSent().map(({ name }) => name), inWindow()], [['one'], ''])
  await shut()
  lost = leftBehind()
  first!.go()
  await pass(500)
  lost = null
  assert.equal(toldNow(), '[[],[]]')
})

const BROKE = () => {
  throw new TypeError('Load failed')
}
const PUT_WORDS = /^PUT .*\/channels\/\w+$/
const NO_REPLY = () => says(502, { error: 'no answer here' })
const heardAs = async (name: string) => {
  heard({ what: 'channel_renamed', channel: 'one', name, uid: 'one' })
  await settle()
}
const cooldownToo = async () => {
  await press('channel-cooldown-30')
  await submit('channel-name')
}

for (const [what, answer, next] of [
  ['breaks off', BROKE, undefined],
  ['gets no answer', NO_REPLY, undefined],
  ['breaks off and the next one there is refused', BROKE, 'third'],
  ['gets no answer and the next one there is refused', NO_REPLY, 'third'],
  ['breaks off and a cooldown is saved behind it', BROKE, cooldownToo],
  ['gets no answer and a cooldown is saved behind it', NO_REPLY, cooldownToo]
] as const)
  for (const [when, then, told] of [
    ['is heard as stored', ['newer'], false],
    ['is heard as stored only after that', [null, 'newer'], false],
    ['is heard as stored and somebody else renames it since', ['newer', 'theirs'], false],
    ['is not heard as stored, and somebody else renames it', ['theirs'], answer === BROKE || next !== undefined]
  ] as const)
    test(`channel window: a rename left unwritten is ${told ? '' : 'not '}told when a newer one in settings ${what}, and ${when}`, async () => {
      await nameLate()
      await shutOne(SHUT.edit)
      const [first] = waits.splice(0)
      await settingsRenames('newer', ...(typeof next === 'string' ? [next] : []))
      if (typeof next === 'function') await next()
      const [second] = waits.splice(0)
      slow = null
      const [before, after] = then
      if (before) await heardAs(before)
      lost = [PUT_ONE, () => {
        lost = [PUT_WORDS, () => says(409, { error: 'name taken' })]
        return answer()
      }]
      second!.go()
      await pass(12_000)
      if (next === 'third') assert.match(inWindow(), /name taken$/)
      if (after) await heardAs(after)
      await shut()
      lost = leftBehind()
      first!.go()
      await pass(500)
      lost = null
      assert.equal(/changed somewhere else/.test(toldNow()), told)
    })

test('channel window: a rename left unwritten is not told when the newer one in settings was heard as stored and the page is left before the older one is answered', async () => {
  await nameLate()
  await shutOne(SHUT.edit)
  const [first] = waits.splice(0)
  await settingsRenames('newer')
  const [second] = waits.splice(0)
  slow = null
  await heardAs('newer')
  lost = [PUT_ONE, BROKE]
  second!.go()
  await pass(500)
  await shut()
  await move('/home')
  lost = leftBehind()
  first!.go()
  await pass(500)
  lost = null
  assert.doesNotMatch(toldNow(), /changed somewhere else/)
})

test('channel window: a rename without an answer is not told when a newer one in settings got none either and is heard as stored after that', async () => {
  await nameLate()
  await shutOne(SHUT.edit)
  const [first] = waits.splice(0)
  await settingsRenames('newer')
  const [second] = waits.splice(0)
  slow = null
  lost = [PUT_ONE, NO_REPLY]
  second!.go()
  await pass(1000)
  room = ofOne({ name: 'newer' })
  await heardAs('newer')
  await shut()
  first!.go()
  await pass(12_000)
  lost = null
  assert.doesNotMatch(toldNow(), /save #one/)
})

test('channel window: a rename left unwritten is told when the newer one is refused, though the page showed its words before the press', async () => {
  await nameLate()
  await shutOne(SHUT.edit)
  const [first] = waits.splice(0)
  await press('channel-edit-one')
  type('channel-edit-name', 'newer')
  await heardAs('newer')
  slow = PUT_WORDS
  await submit('channel-edit-name')
  const [second] = waits.splice(0)
  slow = null
  let breaks = true
  lost = [new RegExp(`${PUT_WORDS.source}|${GROUP_READ.source}`), () => {
    if (!breaks) return says(403, { error: 'not your channel' })
    breaks = false
    throw new TypeError('Load failed')
  }]
  second!.go()
  await pass(12_000)
  await shutOne(SHUT.edit)
  lost = leftBehind()
  first!.go()
  await pass(500)
  lost = null
  assert.match(toldNow(), /changed somewhere else/)
})

test('channel window: a press of both closes it once the page heard of the two, although its second try gets no answer and the group cannot be read', async () => {
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-name', 'news')
  type('channel-edit-about', 'words')
  slow = PUT_WORDS
  await submit('channel-edit-about')
  const [first] = waits.splice(0)
  await heardAs('news')
  lost = [new RegExp(`${PUT_WORDS.source}|${GROUP_READ.source}`), BROKE]
  first!.go()
  await pass(500)
  const [second] = waits.splice(0)
  slow = null
  heard({ what: 'channel_about', channel: 'news', about: 'words', uid: 'one' })
  await settle()
  lost = noAnswer(new RegExp(`${PUT_WORDS.source}|${GROUP_READ.source}`))
  second!.go()
  await pass(12_000)
  lost = null
  assert.deepEqual([has(SHUT.edit), stage.shown], [false, []])
})

test('channel window: a rename the page already showed before the save closes it once the group shows it', async () => {
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-name', 'news')
  await heardAs('news')
  room = ofOne({ name: 'news' })
  lost = [PUT_WORDS, NO_REPLY]
  await submit('channel-edit-name')
  await pass(12_000)
  lost = null
  assert.deepEqual([windowSent().length, has(SHUT.edit), stage.shown], [1, false, []])
})

test('channel window: a press of both does not count as stored when the page showed one of the two before the save', async () => {
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-name', 'news')
  type('channel-edit-about', 'words')
  await heardAs('news')
  slow = PUT_WORDS
  await submit('channel-edit-about')
  const [first] = waits.splice(0)
  heard({ what: 'channel_about', channel: 'news', about: 'words', uid: 'one' })
  await settle()
  slow = null
  room = ofOne({ name: 'theirs', about: 'words' })
  lost = [PUT_WORDS, NO_REPLY]
  first!.go()
  await pass(12_000)
  lost = null
  assert.deepEqual([has(SHUT.edit), stage.shown], [true, ['channel-edit-status: save #news: no answer here']])
  await shutOne(SHUT.edit)
})

test('channel window: a rename left unwritten is told when a doubt in settings gave way to a rename pressed while another opening saved a cooldown', async () => {
  await nameLate()
  await shutOne(SHUT.edit)
  const [first] = waits.splice(0)
  await settingsRenames('newer')
  await press('channel-cancel')
  await press('channel-open-one')
  await cooldownToo()
  const [second] = waits.splice(0)
  lost = [PUT_ONE, NO_REPLY]
  second!.go()
  await pass(1000)
  const [cooldown] = waits.splice(0)
  type('channel-name', 'third')
  await submit('channel-name')
  slow = null
  lost = [PUT_ONE, () => says(409, { error: 'name taken' })]
  cooldown!.go()
  await pass(1000)
  assert.match(inWindow(), /name taken$/)
  await shut()
  lost = leftBehind()
  first!.go()
  await pass(500)
  lost = null
  assert.match(toldNow(), /changed somewhere else/)
})

test('channel window: a rename left unwritten is told when two later ones in settings, from two openings of the channel, are not', async () => {
  await nameLate()
  await shutOne(SHUT.edit)
  const [first] = waits.splice(0)
  await settingsRenames('newer', 'third')
  await press('channel-cancel')
  await press('channel-open-one')
  type('channel-name', 'fourth')
  await submit('channel-name')
  const [second] = waits.splice(0)
  slow = null
  let tries = 0
  lost = [PUT_ONE, () => (++tries === 1 ? NO_REPLY() : says(409, { error: 'name taken' }))]
  second!.go()
  await pass(12_000)
  assert.equal(tries, 3)
  assert.match(inWindow(), /name taken$/)
  await shut()
  lost = leftBehind()
  first!.go()
  await pass(500)
  lost = null
  assert.match(toldNow(), /changed somewhere else/)
})

test('channel window: a rename left unwritten is not told behind a doubt that was told while settings saved a newer one', async () => {
  await nameLate()
  await pressAgain('name', 'newer')
  await shutOne(SHUT.edit)
  await settingsRenames('third')
  await shut()
  const [first, second, third] = waits.splice(0)
  slow = null
  lost = noAnswer(new RegExp(`${PUT_ONE.source}|${GROUP_READ.source}`))
  second!.go()
  await pass(1500)
  lost = [PUT_ONE, () => says(409, { error: 'name taken' })]
  third!.go()
  await pass(1500)
  assert.deepEqual(store.get(waitingAtom).map((one) => 'unsaved' in one && refusalWords(one.unsaved, true).text).at(-1), 'save #one: no answer here')
  lost = leftBehind()
  first!.go()
  await pass(1500)
  lost = null
  assert.doesNotMatch(toldNow(), /changed somewhere else/)
})

test('channel window: a rename left unwritten is not told when a newer press of both got no answer and somebody else changed its about', async () => {
  await nameLate()
  await shutOne(SHUT.edit)
  await press('channel-edit-one')
  type('channel-edit-name', 'newer')
  type('channel-edit-about', 'words')
  await submit('channel-edit-about')
  await shutOne(SHUT.edit)
  const [older] = waits.splice(0)
  slow = null
  room = ofOne({ name: 'newer', about: 'theirs' })
  lost = leftBehind()
  older!.go()
  await pass(500)
  assert.doesNotMatch(toldNow(), /changed somewhere else/)
  await pass(32_000)
  lost = null
  assert.match(toldNow(), /save #one.*no answer/)
  assert.doesNotMatch(toldNow(), /changed somewhere else/)
})

test('channel window: a rename left unwritten is not told when a newer one in settings got no answer', async () => {
  const first = await settingsRename(() => says(502, { error: 'no answer here' }), /no answer here/)
  const before = toldNow()
  lost = leftBehind()
  first.go()
  await pass(500)
  lost = null
  assert.equal(toldNow(), before)
})

for (const field of ['about', 'name'] as const)
  for (const byKey of [false, true])
    test(`channel window: ${field === 'about' ? 'an about' : 'a name'} with letters taken away again after another owner's change was heard follows that change and is not sent${byKey ? ', saved by key' : ''}`, async () => {
      room = counted({ about: 'old' })
      await arrive('/groups/slop')
      await press('channel-edit-one')
      const [old, his, what] = field === 'about' ? ['old', { about: 'theirs' }, 'channel_about'] : ['one', { name: 'garden' }, 'channel_renamed']
      type(`channel-edit-${field}`, `${old}s`)
      room = counted({ about: 'old', ...his, save_seq: 12 } as never)
      heard({ what, channel: 'one', ...his, uid: 'one', seq: 12 } as never)
      await settle()
      assert.equal(propsAt(`channel-edit-${field}`).value, `${old}s`)
      type(`channel-edit-${field}`, old)
      await settle()
      assert.deepEqual([propsAt(`channel-edit-${field}`).value, propsAt('channel-edit-submit').disabled], [Object.values(his)[0], true])
      const [other, words] = field === 'about' ? ['name', 'second'] : ['about', 'words']
      type(`channel-edit-${other}`, words)
      windowSent()
      await (byKey ? saveKey() : submit(`channel-edit-${other}`))
      await pass(1000)
      assert.deepEqual(windowSent().map(({ name, about }) => ({ name, about })), [{ name: undefined, about: undefined, [other]: words }])
    })

test("channel window: an about typed back to the old words is sent over another owner's while an about of hers has no answer", async () => {
  room = counted({ about: 'old' })
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-about', 'words')
  lost = [PUT_ONE, () => says(502, { error: 'no answer here' })]
  await submit('channel-edit-about')
  await pass(12_000)
  lost = null
  type('channel-edit-about', 'word')
  room = counted({ about: 'theirs', save_seq: 12 })
  heard({ what: 'channel_about', channel: 'one', about: 'theirs', uid: 'one', seq: 12 })
  await settle()
  type('channel-edit-about', 'old')
  await settle()
  assert.deepEqual([propsAt('channel-edit-about').value, propsAt('channel-edit-submit').disabled], ['old', false])
  windowSent()
  await submit('channel-edit-about')
  await pass(1000)
  assert.deepEqual(windowSent().map(({ about }) => about), ['old'])
})

for (const [then, told] of [['left unwritten', /changed somewhere else/], ["without an answer under another owner's rename to the name between", /not saved: no answer here/]] as const)
  for (const byKey of [false, true])
    test(`channel window: a rename ${then} is told when one in settings got no answer and a third there was left unwritten${byKey ? ' by key' : ''}`, async () => {
      const isLeft = then === 'left unwritten'
      const first = await settingsRename(() => says(502, { error: 'no answer here' }), /no answer here/)
      await press('group-manage-open')
      await pass(300)
      await press('manage-tab-channels')
      await press('channel-open-one')
      type('channel-name', 'third')
      lost = leftBehind()
      await (byKey ? saveKey() : submit('channel-name'))
      await pass(1000)
      assert.match(inWindow(), /changed somewhere else$/)
      await shut()
      lost = null
      if (!isLeft) await heardAs('newer')
      assert.equal(toldNow(), '[[],[]]')
      lost = isLeft ? leftBehind() : [PUT_ONE, () => says(502, { error: 'no answer here' })]
      first.go()
      await pass(12_000)
      lost = null
      assert.match(toldNow(), told)
    })

test('channel window: a rename left unwritten is told when the newer one broke off and its second try is refused', async () => {
  await nameLate()
  await pressAgain('name', 'newer')
  await shutOne(SHUT.edit)
  const [older, newer] = waits.splice(0)
  slow = null
  let breaks = true
  lost = [new RegExp(`${PUT_ONE.source}|${GROUP_READ.source}`), () => {
    if (!breaks) return says(403, { error: 'not your channel' })
    breaks = false
    throw new TypeError('Load failed')
  }]
  newer!.go()
  await pass(12_000)
  lost = leftBehind()
  older!.go()
  await pass(500)
  lost = null
  assert.match(toldNow(), /not your channel/)
  assert.match(toldNow(), /changed somewhere else/)
})

for (const [what, answer] of [
  ['left because somebody else renamed it since', () => leftBehind()[1]()],
  ['refused', () => says(403, { error: 'not your channel' })]
] as const)
  for (const closed of [false, true])
    test(`channel window: the group shows the first try stored, so the second one that is ${what} is not told${closed ? ', the window closed' : ''}`, async () => {
      await nameLate()
      if (closed) await shutOne(SHUT.edit)
      const [first] = waits.splice(0)
      slow = PUT_ONE
      room = ofOne({ name: 'news' })
      lost = [PUT_ONE, () => {
        throw new TypeError('Load failed')
      }]
      first!.go()
      await pass(500)
      const [second] = waits.splice(0)
      slow = null
      room = ofOne({ name: 'theirs' })
      lost = [PUT_ONE, answer]
      assert.equal(has(SHUT.edit), false)
      second?.go()
      await pass(12_000)
      lost = null
      assert.deepEqual([second !== undefined, has(SHUT.edit), stage.shown], [true, false, []])
    })

for (const [closed, found] of [[false, true], [true, true], [false, false], [true, false]] as const)
  test(`channel window: a second try refused before the group ${found ? 'shows the first one stored is not told' : 'is read is told once the group does not show the first one'}${closed ? ', the window closed' : ''}`, async () => {
    await nameLate()
    if (closed) await shutOne(SHUT.edit)
    const [first] = waits.splice(0)
    slow = GROUP_READ
    let breaks = true
    lost = [PUT_ONE, () => {
      if (!breaks) return says(403, { error: 'not your channel' })
      breaks = false
      throw new TypeError('Load failed')
    }]
    if (found) room = ofOne({ name: 'news' })
    first!.go()
    await pass(500)
    assert.deepEqual([windowSent().length, waits.length, stage.shown, linesEnded() !== undefined], [2, 1, [], true])
    slow = null
    lost = null
    await restLands()
    const told = `${closed ? 'group-action-error: not saved' : 'channel-edit-status'}: not your channel`
    assert.deepEqual([has(SHUT.edit), stage.shown, linesEnded()], [!found && !closed, found ? [] : [told], undefined])
    if (has(SHUT.edit)) await shutOne(SHUT.edit)
  })

test('channel window: a rename the page heard of while it was out counts as stored though the group cannot be read', async () => {
  await nameLate()
  const [first] = waits.splice(0)
  slow = null
  heard({ what: 'channel_renamed', channel: 'one', name: 'news', uid: 'one' })
  await settle()
  let breaks = true
  lost = [new RegExp(`${PUT_ONE.source}|${GROUP_READ.source}`), () => {
    if (!breaks) return says(403, { error: 'not your channel' })
    breaks = false
    throw new TypeError('Load failed')
  }]
  first!.go()
  await pass(500)
  lost = null
  assert.deepEqual([has(SHUT.edit), stage.shown], [false, []])
})

test('channel window: words the page had heard of before the save do not show that a broken request stored them', async () => {
  room = counted({ about: 'old' })
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-about', 'words')
  heard({ what: 'channel_about', channel: 'one', about: 'words', uid: 'one', seq: 9 })
  await settle()
  room = counted({ about: 'theirs', save_seq: 11 })
  lost = [PUT_ONE, () => {
    lost = leftBehind()
    throw new TypeError('Load failed')
  }]
  await submit('channel-edit-about')
  await pass(12_000)
  lost = null
  assert.deepEqual([windowSent().length, has(SHUT.edit), stage.shown], [2, true, ['channel-edit-status: changed somewhere else']])
  await shutOne(SHUT.edit)
})

for (const byKey of [false, true])
  test(`channel window: the old name typed back after a refused rename stays while an older rename can still land${byKey ? ', saved by key' : ''}`, async () => {
    await arrive('/groups/slop')
    await press('channel-edit-one')
    type('channel-edit-name', 'second')
    lost = [PUT_ONE, () => says(502, { error: 'no answer here' })]
    await submit('channel-edit-name')
    await pass(12_000)
    type('channel-edit-name', 'news')
    lost = refusesOnce(409)
    await submit('channel-edit-name')
    await pass(1000)
    lost = null
    type('channel-edit-name', 'one')
    const shown = () => [propsAt('channel-edit-name').value, propsAt('channel-edit-submit').disabled]
    assert.deepEqual(shown(), ['one', false])
    await heardRenamed('one', 'second')
    assert.deepEqual(shown(), ['one', false])
    wholePuts.length = 0
    await (byKey ? saveKey() : submit('channel-edit-name'))
    await pass(1000)
    assert.deepEqual(wholePuts.map(({ body }) => body.name), ['one'])
  })

test('channel window: a second try that is refused is told at once, though a newer rename is still out', async () => {
  await nameLate()
  await pressAgain('name', 'newer')
  await shutOne(SHUT.edit)
  const [first, newer] = waits.splice(0)
  slow = null
  lost = [PUT_ONE, () => {
    lost = [PUT_ONE, () => says(403, { error: 'not your channel' })]
    throw new TypeError('Load failed')
  }]
  first!.go()
  await pass(500)
  lost = null
  assert.deepEqual(stage.shown, ['group-action-error: not saved: not your channel'])
  newer!.go()
  await pass(500)
})

test('channel window: a refused second try waits 10 seconds for a group read that hangs, and is told then', async () => {
  await nameLate()
  const [first] = waits.splice(0)
  slow = GROUP_READ
  lost = [PUT_ONE, () => {
    lost = [PUT_ONE, () => says(403, { error: 'not your channel' })]
    throw new TypeError('Load failed')
  }]
  first!.go()
  await pass(9_000)
  assert.deepEqual([windowSent().length, stage.shown, propsAt('channel-edit-submit').disabled], [2, [], true])
  await pass(2_000)
  slow = null
  lost = null
  assert.deepEqual([stage.shown, propsAt('channel-edit-submit').disabled], [['channel-edit-status: not your channel'], false])
  await shutOne(SHUT.edit)
})

test('channel window: when the group cannot say how the first try ended, the refusal of the second one is told', async () => {
  await nameLate()
  const [first] = waits.splice(0)
  let breaks = true
  slow = null
  lost = [new RegExp(`${PUT_ONE.source}|${GROUP_READ.source}`), () => {
    if (!breaks) return says(403, { error: 'not your channel' })
    breaks = false
    throw new TypeError('Load failed')
  }]
  first!.go()
  await pass(12_000)
  lost = null
  assert.deepEqual([has(SHUT.edit), stage.shown], [true, ['channel-edit-status: not your channel']])
  await shutOne(SHUT.edit)
})

const bothThenName = async (next: string, { about = 'words', after = 0 } = {}) => {
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-name', 'news')
  type('channel-edit-about', 'words')
  slow = /^PUT /
  await submit('channel-edit-about')
  await shutOne(SHUT.edit)
  room = ofOne({ name: 'news', about })
  heard({ what: 'channel_renamed', channel: 'one', name: 'news', uid: 'one' })
  if (about) heard({ what: 'channel_about', channel: 'news', about, uid: 'one' })
  await pass(after)
  await press('channel-edit-news')
  type('channel-edit-name', next)
  await submit('channel-edit-name')
  const [, newer] = waits
  return newer!
}
const named = (name: string, about: string) => ({ ...room, channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, name, about } : one)) })

for (const [next, what] of [['one', 'put back'], ['newer', 'changed again']] as const)
  for (const late of [false, true])
    test(`channel window: a press of both that is stored without an answer is not told once the name is ${what}${late ? ' by a press that is still out' : ''}`, async () => {
      const newer = await bothThenName(next, { after: late ? 5_000 : 0 })
      room = named(next, 'words')
      if (late) heard({ what: 'channel_renamed', channel: 'news', name: next, uid: 'one' })
      else newer.go()
      await pass(late ? 16_000 : 32_000)
      slow = null
      if (late) {
        assert.equal(toldNow(), '[[],[]]')
        newer.go()
        await pass(12_000)
      }
      assert.equal(toldNow(), '[[],[]]')
    })

test('channel window: an about left unwritten is not told when a newer press of both stored its own about and its name was put back since', async () => {
  await editLate()
  await shutOne(SHUT.edit)
  await press('channel-edit-one')
  type('channel-edit-name', 'news')
  type('channel-edit-about', 'newer')
  await submit('channel-edit-about')
  await shutOne(SHUT.edit)
  room = ofOne({ name: 'news', about: 'newer' })
  heard({ what: 'channel_renamed', channel: 'one', name: 'news', uid: 'one' })
  heard({ what: 'channel_about', channel: 'news', about: 'newer', uid: 'one' })
  await pass(5_000)
  await press('channel-edit-news')
  type('channel-edit-name', 'one')
  await submit('channel-edit-name')
  room = named('one', 'newer')
  heard({ what: 'channel_renamed', channel: 'news', name: 'one', uid: 'one' })
  const [oldest, , newest] = waits.splice(0)
  slow = null
  lost = leftBehind()
  oldest!.go()
  await pass(16_000)
  lost = null
  assert.equal(toldNow(), '[[],[]]')
  newest!.go()
  await pass(12_000)
  assert.equal(toldNow(), '[[],[]]')
})

test('channel window: a press of both whose about is not stored is told, also once the name is put back', async () => {
  const newer = await bothThenName('one', { about: '' })
  room = named('one', '')
  newer.go()
  await pass(32_000)
  slow = null
  assert.deepEqual(stage.shown, ['group-action-error: not saved: no answer'])
})

test('channel window: when another manager changed the about of a press of both without an answer, the doubt is told once the name is put back', async () => {
  const newer = await bothThenName('one', { about: '' })
  room = named('one', 'theirs')
  newer.go()
  await pass(32_000)
  slow = null
  assert.match(toldNow(), /save #one/)
})

test('channel window: an older press of both that nobody overtook in the name is told at once, though a newer about is still out', async () => {
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-name', 'news')
  type('channel-edit-about', 'words')
  slow = /^PUT /
  await submit('channel-edit-about')
  await pressAgain('about', 'newer')
  await shutOne(SHUT.edit)
  const [older] = waits.splice(0, 1)
  slow = null
  lost = leftBehind()
  older!.go()
  await pass(500)
  lost = null
  assert.deepEqual(stage.shown, ['group-action-error: not saved: changed somewhere else'])
})

const TAKEN = () => says(409, { error: 'name taken' })
const NOTHING_WRITTEN = () => says(409, { error: 'changed somewhere else', code: 'save_left' })
const allBut = (left: string, name: string) => () => says(200, channelOf(name, { uid: 'one', about: 'theirs', save_seq: 9, left: [left] }))
const theyRename = async () => {
  room = ofOne({ name: 'songs' })
  heard({ what: 'channel_renamed', channel: 'one', name: 'songs', uid: 'one' })
  await settle()
}
for (const [what, edit, meanwhile, answer, title, why] of [
  ['the about, the name is stored', { name: 'news', about: 'words' }, null, allBut('about', 'news'), '#news about', 'changed somewhere else'],
  ['the name, the about is stored', { name: 'news', about: 'words' }, null, allBut('name', 'other'), '#other name', 'changed somewhere else'],
  ['the only part, the about', { about: 'words' }, null, NOTHING_WRITTEN, '#one about', 'changed somewhere else'],
  ['the only part, the name somebody else changed', { name: 'news' }, theyRename, NOTHING_WRITTEN, '#songs name', 'changed somewhere else'],
  ['both', { name: 'news', about: 'words' }, null, NOTHING_WRITTEN, '#one', 'changed somewhere else'],
  ['both, after somebody else changed the name', { name: 'news', about: 'words' }, theyRename, NOTHING_WRITTEN, '#songs', 'changed somewhere else'],
  ['a name that is taken', { name: 'news' }, null, TAKEN, '#one', 'name taken'],
  ['both, the name is taken', { name: 'news', about: 'words' }, null, TAKEN, '#one', 'name taken']
] as const)
  for (const away of [false, true])
    test(`channel window: closed, not saved: ${what}: the title names the channel${away ? ' behind its group on another page' : ''}`, async () => {
      await arrive('/groups/slop')
      await press('channel-edit-one')
      for (const [field, words] of Object.entries(edit)) type(`channel-edit-${field}`, words)
      slow = PUT_ONE
      await submit('channel-edit-name')
      await shutOne(SHUT.edit)
      await meanwhile?.()
      if (away) await move('/home')
      const [late] = waits.splice(0)
      slow = null
      lost = [PUT_ONE, answer]
      late!.go()
      await pass(500)
      lost = null
      assert.deepEqual([stage.shown, notice.group, notice.lead], [[`group-action-error: not saved: ${why}`], away ? 'slop' : undefined, `${title} not saved`])
    })

for (const where of ['in its window', 'on the page once it is closed', 'on another page'])
  test(`channel window: a save nobody knows the end of names the channel as somebody else called it meanwhile, ${where}`, async () => {
    await arrive('/groups/slop')
    await press('channel-edit-one')
    type('channel-edit-about', 'words')
    slow = PUT_ONE
    await submit('channel-edit-about')
    if (where !== 'in its window') await shutOne(SHUT.edit)
    await theyRename()
    if (where === 'on another page') await move('/home')
    const [late] = waits.splice(0)
    slow = null
    lost = noAnswer(new RegExp(`${PUT_ONE.source}|${GROUP_READ.source}`))
    late!.go()
    await pass(12_000)
    lost = null
    const open = where === 'in its window'
    assert.deepEqual(stage.shown, [`${open ? 'channel-edit-status' : 'group-action-error'}: save #songs: no answer here`])
    if (!open) assert.deepEqual([notice.group, notice.lead], where === 'on another page' ? ['slop', 'save #songs'] : [undefined, undefined])
  })

for (const [kind, lead] of [['text', '#one not deleted'], ['voice', 'one not deleted']] as const)
  for (const away of [false, true])
    test(`a ${kind} channel not deleted, settings closed: the title names it${away ? ' behind its group on another page' : ''}`, async () => {
      room = { ...room, channels: room.channels.map((one) => (one.name === 'general' ? one : { ...one, kind })) }
      await inChannels()
      await press('channel-open-one')
      await press('channel-delete')
      slow = /^DELETE /
      say('manage-channel-delete-one')
      await settle()
      await shut()
      if (away) await move('/home')
      await fails()
      assert.deepEqual([stage.shown, notice.group, notice.lead], [['group-action-error: not deleted: broke'], away ? 'slop' : undefined, lead])
    })

test('channel window: closed, a voice channel that is not saved is named as its window names it', async () => {
  room = ofOne({ kind: 'voice' })
  await arrive('/groups/slop')
  await press('voice-edit-one')
  type('channel-edit-name', 'news')
  slow = PUT_ONE
  await submit('channel-edit-name')
  await shutOne(SHUT.edit)
  const [late] = waits.splice(0)
  slow = null
  lost = leftBehind()
  late!.go()
  await pass(500)
  lost = null
  assert.deepEqual([stage.shown, notice.lead], [['group-action-error: not saved: changed somewhere else'], 'one name not saved'])
})

const NOT_ALLOWED = (): [RegExp, () => Response] => [/^PUT /, () => says(403, { error: 'not allowed' })]
const NOT_ALLOWED_DELETE = () => says(403, { error: 'not allowed' })
const savedLate = async (...fills: (() => unknown)[]) => {
  slow = /^PUT /
  for (const fill of fills) await fill()
  await submit('channel-name')
}
const refusedNow = async (answer = NOT_ALLOWED()) => {
  lost = answer
  await answerAll()
  lost = null
}
const inNotice = () => [stage.shown, notice.group, whats.at(-1)]
const PARTS_OF_ONE = [
  ['cooldown', picksCooldown(30), 'not allowed', NOT_ALLOWED],
  ['visibility', picksRole, 'not allowed', NOT_ALLOWED],
  ['name', () => type('channel-name', 'news'), 'name taken', (): [RegExp, () => Response] => [PUT_ONE, TAKEN]]
] as const
for (const [part, fill, why, answer] of PARTS_OF_ONE) {
  for (const away of [false, true])
    test(`settings closed, a channel's ${part} refused: the title names the channel${away ? ' behind its group on another page' : ''}`, async () => {
      await openOne()
      await savedLate(fill)
      await shut()
      if (away) await move('/home')
      await refusedNow(answer())
      assert.deepEqual(inNotice(), [[`group-action-error: not saved: ${why}`], away ? 'slop' : undefined, `#one ${part}`])
    })

  test(`settings open, a channel's ${part} refused: the line and its notice say channel ${part}`, async () => {
    await openOne()
    await savedLate(fill)
    scrolled = true
    await refusedNow(answer())
    assert.deepEqual([...inNotice(), inWindow()], [[`group-manage-notice: not saved: ${why}`], undefined, `channel ${part}`, `channel ${part} not saved: ${why}`])
  })
}

for (const [part, fill, why, answer] of PARTS_OF_ONE.slice(1))
  for (const away of [false, true])
    test(`settings closed, a voice channel's ${part} refused: it has no # in the title${away ? ', behind its group on another page' : ''}`, async () => {
      room = ofOne({ kind: 'voice' })
      await openOne()
      await savedLate(fill)
      await shut()
      if (away) await move('/home')
      await refusedNow(answer())
      assert.deepEqual(inNotice(), [[`group-action-error: not saved: ${why}`], away ? 'slop' : undefined, `one ${part}`])
    })

for (const closes of [false, true])
  test(`settings ${closes ? 'closed' : 'open'}, two parts of one channel not saved: ${closes ? 'the channel is named once with both' : 'the line says channel'}, over both reasons`, async () => {
    await openOne()
    await savedLate(picksRole, picksCooldown(30))
    await nameAndSave('news')
    if (closes) await shut()
    await refusedNow([/^PUT .*\/(roles|cooldown)$/, () => says(403, { error: puts.at(-1)!.includes('/roles') ? "you can't say who sees a channel" : 'not allowed' })])
    const whys = "you can't say who sees a channel, not allowed"
    if (closes) assert.deepEqual(inNotice(), [[`group-action-error: not saved: ${whys}`], undefined, '#news visibility and cooldown'])
    else assert.equal(inWindow(), `channel visibility and cooldown not saved: ${whys}`)
  })

for (const away of [false, true])
  test(`settings closed, two channels not saved in one notice: both are named${away ? ', behind their group on another page' : ''}`, async () => {
    await openOne()
    await savedLate(picksCooldown(30))
    await press('channel-cancel')
    await press('channel-open-two')
    await savedLate(() => type('channel-name', 'news'))
    await shut()
    if (away) await move('/home')
    await refusedNow()
    assert.deepEqual(inNotice(), [['group-action-error: not saved: not allowed'], away ? 'slop' : undefined, '#one cooldown not saved and #two name'])
  })

for (const away of [false, true])
  test(`settings closed, a channel somebody else renames meanwhile is named as it is called now${away ? ', also once the page is left' : ''}`, async () => {
    await openOne()
    await savedLate(picksCooldown(30))
    await shut()
    await theyRename()
    if (away) await move('/home')
    await refusedNow()
    assert.deepEqual(inNotice(), [['group-action-error: not saved: not allowed'], away ? 'slop' : undefined, '#songs cooldown'])
  })

test('settings closed and the page left, a waiting cooldown that finds the channel under another name and is refused: the title has that name', async () => {
  await openOne()
  await savedLate(picksCooldown(15))
  await picksCooldown(30)()
  await submit('channel-name')
  await shut()
  await move('/home')
  room = ofOne({ name: 'songs' })
  await refusedNow([COOLDOWN_PUT, () => says(403, { error: 'not allowed' })])
  assert.deepEqual(inNotice(), [['group-action-error: not saved: not allowed'], 'slop', '#songs cooldown'])
})

for (const seq of [undefined, 9] as const)
  test(`settings closed and the page left, a waiting cooldown reads a group where the channel has another name ${seq ? 'and a number' : 'and no number, for somebody who may no longer manage channels'}: the title has the name it read`, async () => {
    room = counted()
    await openOne()
    await savedLate(picksCooldown(15))
    await picksCooldown(30)()
    await submit('channel-name')
    await shut()
    await move('/home')
    room = ofOne({ name: 'songs', save_seq: seq })
    await refusedNow([COOLDOWN_PUT, () => says(403, { error: 'not allowed' })])
    assert.deepEqual(inNotice(), [['group-action-error: not saved: not allowed'], 'slop', '#songs cooldown'])
  })

const oneIs = (name: string, save_seq?: number) => ({ ...room, channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, name, save_seq } : one)) })
const waitingRead = async () => {
  room = counted()
  await openOne()
  await savedLate(picksCooldown(15))
  await picksCooldown(30)()
  await submit('channel-name')
  await shut()
  await move('/home')
  slow = GROUP_READ
  for (const { go: answer } of waits.splice(0)) answer()
  await pass(500)
  assert.deepEqual(waits.map(({ ask }) => ask.replace(/\?.*/, '')), ['GET /api/groups/slop'])
  slow = null
  return waits.splice(0)
}
const readAnswers = async (reads: typeof waits, name: string, seq?: number) => {
  const now = room
  room = oneIs(name, seq)
  slow = COOLDOWN_PUT
  for (const { go: answer } of reads) answer()
  await pass(500)
  slow = null
  room = now
}
const comesBackAndLeaves = async (name: string) => {
  room = oneIs('songs', 8)
  await move('/groups/slop')
  await pass(500)
  room = oneIs(name, 9)
  heard({ what: 'channel_renamed', channel: 'songs', name, uid: 'one', seq: 9 })
  await pass(500)
  await move('/home')
}
for (const when of ['after that read', 'while that read is out'] as const)
  test(`settings closed, a rename lands as news ${when} without a number, and the page is left again: the waiting cooldown that is refused names the channel as it is called now`, async () => {
    const reads = await waitingRead()
    if (when === 'while that read is out') await comesBackAndLeaves('tunes')
    await readAnswers(reads, 'songs')
    if (when === 'after that read') await comesBackAndLeaves('tunes')
    await refusedNow([COOLDOWN_PUT, () => says(403, { error: 'not allowed' })])
    assert.deepEqual(inNotice(), [['group-action-error: not saved: not allowed'], 'slop', '#tunes cooldown'])
  })

test('settings closed, the read before a waiting cooldown has an older number, and the page heard the newer name without one meanwhile: the refused cooldown names the channel as it is called now', async () => {
  const reads = await waitingRead()
  room = oneIs('tunes')
  await move('/groups/slop')
  await pass(500)
  await move('/home')
  await readAnswers(reads, 'songs', 7)
  await refusedNow([COOLDOWN_PUT, () => says(403, { error: 'not allowed' })])
  assert.deepEqual(inNotice(), [['group-action-error: not saved: not allowed'], 'slop', '#tunes cooldown'])
})

for (const seq of [undefined, 9] as const)
  test(`settings closed, a channel is renamed and renamed back while the read before a waiting cooldown is out, and the page was open after both${seq ? ', with numbers' : ''}: the refused cooldown has the name the page heard, not the one of that read`, async () => {
    const reads = await waitingRead()
    room = oneIs('one', seq)
    await move('/groups/slop')
    await pass(500)
    await move('/home')
    await readAnswers(reads, 'songs', seq && 8)
    await refusedNow([COOLDOWN_PUT, () => says(403, { error: 'not allowed' })])
    assert.deepEqual(inNotice(), [['group-action-error: not saved: not allowed'], 'slop', '#one cooldown'])
  })

const ABOUT_NEWS = { what: 'channel_about', channel: 'one', about: 'other words', uid: 'one' }
const deleteReads = async () => {
  await inChannels()
  await press('channel-open-one')
  await press('channel-delete')
  slow = /^DELETE /
  say('manage-channel-delete-one')
  await settle()
  await shut()
  lost = [/^DELETE /, () => says(502, { error: 'no answer here' })]
  const [late] = waits.splice(0)
  slow = GROUP_READ
  late!.go()
  await pass(2_000)
  const reads = waits.splice(0)
  assert.deepEqual(reads.map(({ ask }) => ask.replace(/\?.*/, '')), ['GET /api/groups/slop'])
  return reads
}
const readSays = async (reads: typeof waits, name: string) => {
  room = oneIs(name)
  for (const { go: answer } of reads) answer()
  slow = null
  await pass(12_000)
  lost = null
}
for (const [news, change, title] of [
  ['only the about of the channel is changed', ABOUT_NEWS, '#songs not deleted'],
  ['news names it otherwise', { what: 'channel_renamed', channel: 'one', name: 'tunes', uid: 'one' }, '#tunes not deleted'],
  ['news names it as before', { what: 'channel_renamed', channel: 'one', name: 'one', uid: 'one' }, '#one not deleted']
] as const)
  test(`settings closed, a delete broken off reads the group, and ${news} before the page is left and the read answers: the notice says ${title}`, async () => {
    const reads = await deleteReads()
    heard(change as never)
    await pass(100)
    await move('/home')
    await readSays(reads, 'songs')
    assert.deepEqual([stage.shown, notice.group, notice.lead], [['group-action-error: not deleted: no answer here'], 'slop', title])
  })

test('settings closed, a delete broken off reads the group, and news gives its channel the name another one still has on the page: the notice has that name', async () => {
  const reads = await deleteReads()
  heard({ what: 'channel_renamed', channel: 'one', name: 'two', uid: 'one' })
  await pass(100)
  await move('/home')
  await readSays(reads, 'two')
  assert.deepEqual([stage.shown, notice.group, notice.lead], [['group-action-error: not deleted: no answer here'], 'slop', '#two not deleted'])
})

test('settings closed, the read before a waiting cooldown is out, and news names the channel on a page that has no group yet: the refused cooldown has the name of the news', async () => {
  const reads = await waitingRead()
  slow = GROUP_READ
  await move('/groups/slop')
  heard({ what: 'channel_renamed', channel: 'one', name: 'tunes', uid: 'one', seq: 9 })
  await pass(100)
  await move('/home')
  waits.length = 0
  await readAnswers(reads, 'one')
  await refusedNow([COOLDOWN_PUT, () => says(403, { error: 'not allowed' })])
  assert.deepEqual(inNotice(), [['group-action-error: not saved: not allowed'], 'slop', '#tunes cooldown'])
})

test('settings closed, a delete broken off reads the group, the page hears a new name, and an early rename without a number comes on a page that has no group yet: the notice keeps the name the page heard', async () => {
  const reads = await deleteReads()
  heard({ what: 'channel_renamed', channel: 'one', name: 'songs', uid: 'one' })
  await pass(100)
  await move('/home')
  await move('/groups/slop')
  heard({ what: 'channel_renamed', channel: 'one', name: 'tunes', uid: 'one' })
  await pass(100)
  await move('/home')
  waits.length = 0
  await readSays(reads, 'one')
  assert.deepEqual([stage.shown, notice.group, notice.lead], [['group-action-error: not deleted: no answer here'], 'slop', '#songs not deleted'])
})

for (const [change, later, title] of [
  ['the same name with a new number', { save_seq: 9 }, 'one'],
  ['the same name with a lower number', { save_seq: 3 }, 'one'],
  ['a new about', { about: 'other words' }, 'songs']
] as const)
  test(`the page shows ${change} while a read is out that says songs without a number: the channel is called ${title}`, async () => {
    room = oneIs('one', 5)
    await arrive('/groups/slop')
    const called = followChannelName('slop', 'one', 'one')
    const timesHeard = timesNameHeard('slop', 'one')
    const now = store.get(roomAtom)!
    store.set(roomAtom, { ...now, channels: now.channels!.map((one) => (one.uid === 'one' ? { ...one, ...later } : one)) })
    await move('/home')
    hearChannelName('slop', 'one', 'songs', undefined, timesHeard)
    const last = called.last()
    called.stop()
    assert.equal(last, title)
  })

test('the page shows another name with a lower number: the channel keeps the name heard with the higher one, and a read without a number does not rename it', async () => {
  room = oneIs('one', 5)
  await arrive('/groups/slop')
  const called = followChannelName('slop', 'one', 'one')
  const timesHeard = timesNameHeard('slop', 'one')
  const now = store.get(roomAtom)!
  store.set(roomAtom, { ...now, channels: now.channels!.map((one) => (one.uid === 'one' ? { ...one, name: 'news', save_seq: 3 } : one)) })
  const names = [called.last()]
  await move('/home')
  hearChannelName('slop', 'one', 'songs', undefined, timesHeard)
  assert.deepEqual([...names, called.last()], ['one', 'one'])
  called.stop()
})

const showsOne = (words: object) => {
  const now = store.get(roomAtom)!
  store.set(roomAtom, { ...now, channels: now.channels!.map((one) => (one.uid === 'one' ? { ...one, ...words } : one)) })
}
const newsOfName = async (channel: string, name: string, seq?: number) => {
  heard({ what: 'channel_renamed', channel, name, uid: 'one', ...(seq && { seq }) })
  await pass(100)
}
const backWith = async (name: string, seq: number) => {
  room = oneIs(name, seq)
  await move('/groups/slop')
  await pass(500)
}
const readOf = (name: string, seq?: number) => {
  const timesHeard = timesNameHeard('slop', 'one')
  return () => hearChannelName('slop', 'one', name, seq, timesHeard)
}
const away = () => move('/home')
const withoutOneLoading = async (isMissing = true) => {
  const was = store.get(roomAtom)!
  await away()
  slow = /^GET .*\/slop$/
  await move('/groups/slop')
  store.set(roomAtom, { ...was, channels: was.channels!.filter((one) => !isMissing || one.uid !== 'one') })
}
const savesAbout = async (name: string) => {
  lost = [/^PUT .*\/channels\/[\w-]+$/, () => says(200, { name, about: 'other words', uid: 'one' })]
  await editChannel('slop', name, { about: 'other words' }, 'one')
  await pass(100)
  lost = null
}
const namedAs = (name: string) => () => hearChannelName('slop', 'one', name, 9)

for (const name of ['one', 'news'])
  for (const [then, steps] of [
    ['a read that begins afterwards', async () => (await away(), readOf('songs')())],
    ['a read that begins after the last name was heard again', async () => (hearChannelName('slop', 'one', 'one', 5), await away(), readOf('songs')())],
    ['a read that is out while the about changes', async () => {
      const lands = readOf('songs')
      showsOne({ about: 'other words' })
      await away()
      lands()
    }],
    ['a rename without a number', async () => (await newsOfName(name, 'songs'), await away())]
  ] as [string, () => Promise<void>][])
    test(`the page shows ${name} with a lower number: ${then} still names the channel`, async () => {
      room = oneIs('one', 5)
      await arrive('/groups/slop')
      const called = followChannelName('slop', 'one', 'one')
      showsOne({ name, save_seq: 3 })
      await steps()
      const last = called.last()
      called.stop()
      assert.equal(last, 'songs')
    })

for (const [what, steps, title] of [
  ['the page shows one with 3 and news of another name has 4', async () => (showsOne({ save_seq: 3 }), await newsOfName('one', 'tunes', 4), await away()), 'one'],
  ['the page shows one with 3, is left, and comes back with another name and 3', async () => (showsOne({ save_seq: 3 }), await away(), await backWith('news', 3), await away()), 'one'],
  ['an answer with 9 comes while the page is left, the page comes back with 5 and news has 7', async () => (await away(), namedAs('songs')(), await backWith('one', 5), await newsOfName('one', 'tunes', 7), await away()), 'songs'],
  ['an answer with 9 comes while the page is left, and the page comes back with 5 while a read without a number is out', async () => {
    await away()
    namedAs('songs')()
    const lands = readOf('tunes')
    await backWith('one', 5)
    await away()
    lands()
  }, 'songs'],
  ['the page shows another name with 3, and a rename back without a number comes while a read without one is out', async () => {
    showsOne({ name: 'news', save_seq: 3 })
    const lands = readOf('songs')
    await newsOfName('news', 'one')
    await away()
    lands()
  }, 'one'],
  ['a read without a number names it, and the page comes back with 3 while a read with 9 is out', async () => {
    await away()
    readOf('songs')()
    const lands = readOf('tunes', 9)
    await backWith('one', 3)
    await away()
    lands()
  }, 'tunes'],
  ['the page shows one with 3, and a rename without a number or an id comes', async () => {
    showsOne({ save_seq: 3 })
    heard({ what: 'channel_renamed', channel: 'one', name: 'tunes' })
    await pass(100)
    await away()
  }, 'tunes'],
  ['the page has no number, and a rename without one comes while a read with 7 is out', async () => {
    showsOne({ save_seq: undefined })
    const lands = readOf('songs', 7)
    await newsOfName('one', 'tunes')
    await away()
    lands()
  }, 'tunes'],
  ['an answer with 9 comes while the page is left, the page comes back as tunes with 5 and the old rename is heard again without a number', async () => {
    await away()
    namedAs('songs')()
    await backWith('tunes', 5)
    await newsOfName('one', 'tunes')
    await away()
  }, 'songs'],
  ['the about is saved and answered without a number while a read without one is out', async () => {
    const lands = readOf('songs')
    await savesAbout('one')
    await away()
    lands()
  }, 'songs'],
  ['the page shows news with 3, and the about is saved and answered without a number', async () => {
    showsOne({ name: 'news', save_seq: 3 })
    await savesAbout('news')
    await away()
  }, 'one'],
  ['the page shows one with 3 while a read with 4 is out', async () => {
    const lands = readOf('songs', 4)
    showsOne({ save_seq: 3 })
    await away()
    lands()
  }, 'one'],
  ['a read that is out ends with 4 and nothing else is heard', async () => {
    const lands = readOf('songs', 4)
    await away()
    lands()
  }, 'one'],
  ['a read without a number names it, and a read that began after that ends with 4', async () => {
    await away()
    readOf('songs')()
    readOf('tunes', 4)()
  }, 'songs'],
  ['a read that is out ends with 5', async () => {
    const lands = readOf('songs', 5)
    await away()
    lands()
  }, 'songs'],
  ['the channel leaves her page and news of its rename has 9', async () => {
    store.set(roomAtom, { ...store.get(roomAtom)!, channels: store.get(roomAtom)!.channels!.filter((one) => one.uid !== 'one') })
    await newsOfName('one', 'tunes', 9)
    await away()
  }, 'one'],
  ['the page is opened again without the channel, and news of its rename has 9 while the group is still loading', async () => {
    await withoutOneLoading()
    await newsOfName('one', 'tunes', 9)
    await away()
  }, 'tunes'],
  ['the page is opened again without the channel, and news of its rename has 4 while the group is still loading', async () => {
    await withoutOneLoading()
    await newsOfName('one', 'tunes', 4)
    await away()
  }, 'one'],
  ['the page is opened again without the channel, and news of a rename without a number comes while the group is still loading', async () => {
    await withoutOneLoading()
    await newsOfName('one', 'tunes')
    await away()
  }, 'one'],
  ['it is deleted, and news of its rename has 9 while the group is still loading', async () => {
    await withoutOneLoading(false)
    heard({ what: 'unchannel', channel: 'one', uid: 'one', seq: 8 })
    await newsOfName('one', 'tunes', 9)
    await away()
  }, 'one'],
  ['the group was read without the channel, and news of its rename has 9', async () => {
    room = { ...room, channels: room.channels.filter((one) => one.uid !== 'one') }
    await reloadRoom()
    await pass(500)
    await newsOfName('one', 'tunes', 9)
    await away()
  }, 'one'],
  ['the page stays open and a new copy of the group says news with 3', async () => {
    room = oneIs('news', 3)
    await reloadRoom()
    await pass(500)
    await away()
  }, 'one']
] as [string, () => Promise<void>, string][])
  test(`a channel heard as one with 5, ${what}: it is called ${title}`, async () => {
    room = oneIs('one', 5)
    await arrive('/groups/slop')
    const called = followChannelName('slop', 'one', 'one')
    await steps()
    const last = called.last()
    called.stop()
    assert.equal(last, title)
  })

for (const [what, before, change, title] of [
  ['has no id and already shows the new name', { name: 'tunes', uid: undefined }, {}, 'tunes'],
  ['no longer has an id, and the news has one', { uid: undefined }, { uid: 'u1', seq: 9 }, 'tunes'],
  ['has an id, and the news has none', {}, { seq: 9 }, 'tunes'],
  ['has another id', { uid: 'u2' }, { uid: 'u1', seq: 9 }, 'one']
] as [string, object, { uid?: string; seq?: number }, string][])
  test(`news of a rename for a channel that ${what}: a follower ${change.uid ? 'by id' : 'by name'} calls it ${title}`, async () => {
    room = oneIs('one', 5)
    await arrive('/groups/slop')
    const was = store.get(roomAtom)!
    const shows = (words: object) => store.set(roomAtom, { ...was, channels: was.channels!.map((one) => (one.uid === 'one' ? { ...one, uid: 'u1', ...words } : one)) })
    shows(change.uid ? {} : before)
    const called = followChannelName('slop', 'one', change.uid)
    shows(before)
    heard({ what: 'channel_renamed', channel: 'one', name: 'tunes', ...change })
    await pass(100)
    await away()
    const last = called.last()
    called.stop()
    assert.equal(last, title)
  })

test('the page shows the same name with a lower number: a read with a number between the two does not name the channel', async () => {
  room = oneIs('one', 5)
  await arrive('/groups/slop')
  const called = followChannelName('slop', 'one', 'one')
  const timesHeard = timesNameHeard('slop', 'one') - 1
  const now = store.get(roomAtom)!
  store.set(roomAtom, { ...now, channels: now.channels!.map((one) => (one.uid === 'one' ? { ...one, save_seq: 3 } : one)) })
  await move('/home')
  hearChannelName('slop', 'one', 'songs', 4, timesHeard)
  const last = called.last()
  called.stop()
  assert.equal(last, 'one')
})

test('a read that began while a channel was followed before does not name it once it is followed again', async () => {
  await arrive('/groups/slop')
  const before = followChannelName('slop', 'one', 'one')
  const timesHeard = timesNameHeard('slop', 'one')
  before.stop()
  const called = followChannelName('slop', 'one', 'one')
  await move('/home')
  hearChannelName('slop', 'one', 'songs', undefined, timesHeard)
  assert.equal(called.last(), 'one')
  called.stop()
})

test('a name from a read without a number gives way to news with a number and to the next read, with a number or without', async () => {
  await arrive('/groups/slop')
  for (const [seq, isRead] of [[9, false], [9, true], [undefined, true]] as const) {
    await move('/groups/slop')
    const called = followChannelName('slop', 'one', 'one')
    await move('/home')
    hearChannelName('slop', 'one', 'news', 7)
    hearChannelName('slop', 'one', 'songs', undefined, timesNameHeard('slop', 'one'))
    hearChannelName('slop', 'one', 'tunes', seq, isRead ? timesNameHeard('slop', 'one') : undefined)
    assert.equal(called.last(), 'tunes')
    called.stop()
  }
})

test('a name with a space is no name of a channel, so a title is always one word', () => {
  for (const name of ['my songs', ' ', '#songs']) assert.equal(isValidName(name), false)
  assert.equal(isValidName('my-songs_2'), true)
})

test('channel window: closed and the page left, an older answer that comes late does not bring the old name back', async () => {
  await arrive('/groups/slop')
  const called = followChannelName('slop', 'one', 'one')
  await move('/home')
  for (const [name, seq] of [['news', 5], ['one', 4]] as const) hearChannelName('slop', 'one', name, seq)
  assert.equal(called.last(), 'news')
  called.stop()
})

test('channel window: closed and the page left, an answer without a number does not replace a name heard with one', async () => {
  await arrive('/groups/slop')
  const called = followChannelName('slop', 'one', 'one')
  await move('/home')
  const names = [['songs', undefined], ['news', 5], ['one', undefined]] as const
  assert.deepEqual(names.map(([name, seq]) => (hearChannelName('slop', 'one', name, seq), called.last())), ['songs', 'news', 'news'])
  called.stop()
})

test('settings closed and the page left, a cooldown refused behind a rename that is stored, the group cannot be read: the title has the new name', async () => {
  await openOne()
  await savedLate(() => type('channel-name', 'news'))
  await picksCooldown(30)()
  await submit('channel-name')
  await shut()
  await move('/home')
  await refusedNow([new RegExp(`${COOLDOWN_PUT.source}|${GROUP_READ.source}`), () => says(403, { error: 'not allowed' })])
  assert.deepEqual(inNotice(), [['group-action-error: not saved: not allowed'], 'slop', '#news cooldown'])
})

for (const away of [false, true])
  test(`channel window: closed, its about and its name not saved by two saves in one notice: the channel is named once${away ? ', behind its group on another page' : ''}`, async () => {
    await editLate()
    await pressAgain('name', 'news')
    await shutOne(SHUT.edit)
    if (away) await move('/home')
    await refusedNow(leftBehind())
    assert.deepEqual([stage.shown, notice.group, notice.lead], [['group-action-error: not saved: changed somewhere else'], away ? 'slop' : undefined, '#one about and name not saved'])
  })

for (const away of [false, true])
  test(`channel window: closed, the channel renamed by somebody else between two saves that are not stored: it is named once, as it is called now${away ? ', behind its group on another page' : ''}`, async () => {
    await editLate()
    await pressAgain('name', 'news')
    await shutOne(SHUT.edit)
    const [first, second] = waits.splice(0)
    slow = null
    lost = leftBehind()
    first!.go()
    await settle()
    await theyRename()
    if (away) flushSync(() => go('/home'))
    second!.go()
    await pass(500)
    lost = null
    assert.deepEqual([stage.shown, notice.group, notice.lead], [['group-action-error: not saved: changed somewhere else'], away ? 'slop' : undefined, '#songs about and name not saved'])
  })

test('settings closed, the channel renamed by somebody else between two saves refused behind an open notice: the next notice names it once, as it is called now', async () => {
  const again = async () => {
    await press('group-manage-open')
    await pass(300)
    await press('manage-tab-channels')
  }
  await openField('group-about')
  type('group-about', 'words')
  slow = /^PUT /
  await submit('group-about')
  await shut()
  await refusedNow()
  await again()
  await press('channel-open-one')
  await savedLate(picksCooldown(30))
  await shut()
  await refusedNow()
  await theyRename()
  await again()
  await press('channel-open-songs')
  await savedLate(picksRole)
  await shut()
  await refusedNow()
  assert.equal(whats.at(-1), 'about')
  closeNotice()
  await settle()
  assert.deepEqual(inNotice(), [['group-action-error: not saved: not allowed'], undefined, '#songs visibility and cooldown'])
})

for (const away of [false, true])
  for (const [how, whys, title] of [
    ['each for its own reason', ['not allowed', 'too long', 'name taken'], '#one visibility, cooldown and name'],
    ['for one reason', ['not allowed', 'not allowed', 'not allowed'], '#one changes']
  ] as const)
    test(`settings closed, a channel's visibility, cooldown and name are refused ${how}: the title is ${title}${away ? ', behind its group on another page' : ''}`, async () => {
      await openOne()
      await savedLate(picksRole, picksCooldown(30), () => type('channel-name', 'news'))
      await shut()
      if (away) await move('/home')
      let n = 0
      await refusedNow([/^PUT /, () => says(403, { error: whys[n++] })])
      assert.deepEqual(inNotice(), [[`group-action-error: not saved: ${[...new Set(whys)].join(', ')}`], away ? 'slop' : undefined, title])
    })

for (const closes of [false, true])
  test(`settings ${closes ? 'closed' : 'open'}, a channel's name saved first and its cooldown after it, neither stored: the cooldown stands before the name`, async () => {
    await openOne()
    await savedLate(() => type('channel-name', 'news'))
    await press('channel-cancel')
    await press('channel-open-one')
    await picksCooldown(30)()
    await submit('channel-name')
    if (closes) await shut()
    await refusedNow([new RegExp(`^PUT |${GROUP_READ.source}`), () => says(502, { error: 'no answer here' })])
    await pass(40_000)
    if (closes) assert.equal(inNotice().at(-1), '#one cooldown and name')
    else assert.equal(inWindow(), 'channel cooldown and name not saved: no answer here')
  })

for (const away of [false, true])
  for (const [how, answer, text, lead] of [
    ['refused', NOT_ALLOWED_DELETE, 'not deleted: not allowed', '#songs not deleted'],
    ['left without an answer', () => says(502, { error: 'no answer here' }), 'delete #songs: no answer here', away ? 'delete #songs' : undefined]
  ] as const)
    test(`settings closed, the channel renamed by somebody else before its delete is ${how}: the notice has the name it has now${away ? ', behind its group on another page' : ''}`, async () => {
      await inChannels()
      await press('channel-open-one')
      await press('channel-delete')
      slow = /^DELETE /
      say('manage-channel-delete-one')
      await settle()
      await shut()
      await theyRename()
      if (away) await move('/home')
      lost = [new RegExp(how === 'refused' ? '^DELETE ' : `^DELETE |${GROUP_READ.source}`), answer]
      const [late] = waits.splice(0)
      slow = null
      late!.go()
      await pass(12_000)
      lost = null
      assert.deepEqual([stage.shown, notice.group, notice.lead], [[`group-action-error: ${text}`], away ? 'slop' : undefined, lead])
    })

for (const renamed of [false, true])
  test(`settings open, a channel ${renamed ? 'renamed by somebody else ' : ''}whose delete gets no answer: the line names it as it is called now`, async () => {
    await inChannels()
    await press('channel-open-one')
    await press('channel-delete')
    slow = /^DELETE /
    say('manage-channel-delete-one')
    await settle()
    if (renamed) await theyRename()
    lost = [new RegExp(`^DELETE |${GROUP_READ.source}`), () => says(502, { error: 'no answer here' })]
    const [late] = waits.splice(0)
    slow = null
    late!.go()
    await pass(12_000)
    lost = null
    assert.equal(inWindow(), `delete ${renamed ? '#songs' : '#one'}: no answer here`)
  })

for (const seq of [undefined, 9] as const)
  test(`settings closed and the page left, the channel renamed where nobody tells the page, its delete broken off ${seq ? 'and read with a number' : 'and read without one'}: the notice has the name its own look read`, async () => {
    room = counted()
    await inChannels()
    await press('channel-open-one')
    await press('channel-delete')
    slow = /^DELETE /
    say('manage-channel-delete-one')
    await settle()
    await shut()
    await move('/home')
    room = oneIs('songs', seq)
    lost = [/^DELETE /, () => says(502, { error: 'no answer here' })]
    const [late] = waits.splice(0)
    slow = null
    late!.go()
    await pass(12_000)
    lost = null
    assert.deepEqual([stage.shown, notice.group, notice.lead], [['group-action-error: not deleted: no answer here'], 'slop', '#songs not deleted'])
  })

for (const away of [false, true])
  test(`settings closed, a channel's cooldown and the group's about refused in one notice: the channel is named and the about stands apart${away ? ', behind the group on another page' : ''}`, async () => {
    await openOne()
    await savedLate(picksCooldown(30))
    await press('manage-tab-about')
    type('group-about', 'words')
    await submit('group-about')
    await shut()
    if (away) await move('/home')
    await refusedNow()
    assert.deepEqual(inNotice(), [['group-action-error: not saved: not allowed'], away ? 'slop' : undefined, 'about not saved and #one cooldown'])
  })

test('channel window: an older rename the api leaves unwritten behind a newer one is not told', async () => {
  await nameLate()
  await pressAgain('name', 'newer')
  const [older, newer] = waits.splice(0)
  slow = null
  newer!.go()
  await pass(500)
  lost = [PUT_ONE, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
  older!.go()
  await pass(500)
  lost = null
  assert.deepEqual([windowSent().length, has(SHUT.edit), stage.shown], [2, false, []])
})

for (const [what, words] of [['the next one', 'news'], ['the old name', 'one']] as const)
  test(`channel: ${what} is sent by uid at once when the browser broke off a rename that was stored`, async () => {
    await openOne()
    type('channel-name', 'first')
    slow = /\/channels\/one$/
    await submit('channel-name')
    type('channel-name', words)
    await submit('channel-name')
    puts.length = 0
    lost = [
      /\/channels\/one$/,
      () => {
        lost = null
        throw new TypeError('Load failed')
      }
    ]
    await land()
    assert.deepEqual([puts, meantFor], [['one "first"', `one "${words}"`], 'one'])
    await pageEnds()
    assert.deepEqual([puts, stage.shown.join()], [[], ''])
  })

test('about: the page stays until what it sent at its end is handed over, and only when it sent something', async () => {
  const handedOver: string[][] = []
  Object.defineProperty(document, 'cookie', {
    configurable: true,
    get: () => {
      handedOver.push([...fieldSaves])
      return ''
    }
  })
  try {
    await openField('group-about')
    await pageEnds()
    assert.deepEqual(handedOver, [])
    type('group-about', 'beats')
    slow = /\/slop\/about$/
    await submit('group-about')
    await pageEnds()
    await pageEnds()
    assert.deepEqual(handedOver, [['about: beats']])
  } finally {
    Reflect.deleteProperty(document, 'cookie')
  }
})

test('channel: all parts of a press go at once, by uid, when the page goes away during the first of them', async () => {
  await openOne()
  await press('channel-role-red')
  await press('channel-cooldown-30')
  type('channel-name', 'news')
  slow = /\/one\/roles$/
  await submit('channel-name')
  assert.deepEqual([waits.length, puts], [1, []])
  await pageEnds()
  assert.deepEqual([puts, parts, meantFor], [['one/roles ["red"]', 'one/cooldown 30', 'one "news"'], [{ add: ['red'], remove: [] }], 'one'])
})

for (const [what, tab, id, path, notice] of [['filter word', 'automod', 'automod-word', /\/words$/, 'automod-error-dialog'], ['ban', 'bans', 'ban-name', /\/ban$/, 'bans-error-dialog']] as const)
  for (const breaks of [1, 2])
    test(`${what}: one that broke off ${breaks === 1 ? 'is stored by the one sent in its place' : 'twice is told'}, and not sent when the page goes away`, async () => {
      await manage('/groups/slop', tab)
      let asked = 0
      lost = [
        new RegExp(`^POST .*${path.source}`),
        () => {
          asked += 1
          if (asked <= breaks) throw new TypeError('Load failed')
          return says(what === 'ban' ? 200 : 409, { error: 'that word is already on the list' })
        }
      ]
      type(id, 'pal1')
      await submit(id)
      await pass(300)
      lost = null
      assert.deepEqual([asked, stage.shown.some((one) => one?.startsWith(`${notice}: `)), has('automod-already-dialog')], [2, breaks === 2, false])
      await pageEnds()
      assert.deepEqual(fieldSaves, [])
    })

test('group-name: words saved before an empty field was saved are sent when the page goes away', async () => {
  await inAbout()
  type('group-name', 'moss')
  slow = /\/slop\/name$/
  await submit('group-name')
  type('group-name', '')
  await submit('group-name')
  await pageEnds()
  assert.deepEqual(fieldSaves, ['name: moss'])
})

test('channel: when the page comes back only the part that was refused is told, and the stored cooldown can be put back', async () => {
  await openOne()
  await press('channel-cooldown-30')
  type('channel-name', 'news')
  slow = /\/one\/cooldown$/
  await submit('channel-name')
  type('channel-name', 'later')
  lost = [/\/channels\/one$/, () => says(409, { error: 'name taken' })]
  slow = null
  await pageEnds()
  await pass(300)
  lost = null
  assert.equal(inWindow(), 'channel name not saved: name taken')
  puts.length = 0
  await press('channel-cooldown-0')
  await submit('channel-name')
  await pass(300)
  assert.equal(puts.includes('one/cooldown 0'), true)
})

test('channel: roles picked in a form opened again are added to the ones that wait when the page goes away', async () => {
  await openOne()
  type('channel-name', 'news')
  slow = /\/one$/
  await submit('channel-name')
  await press('channel-role-red')
  await submit('channel-name')
  await press('channel-cancel')
  await press('channel-open-one')
  await press('channel-role-blue')
  await submit('channel-name')
  await pageEnds()
  assert.deepEqual([puts, parts], [['one/roles ["red","blue"]', 'one "news"'], [{ add: ['red', 'blue'], remove: [] }]])
})

test('role: every press of a form that was opened again goes in one save when the page goes away', async () => {
  await openRole()
  type('role-name', 'crew')
  slow = /\/roles\/red$/
  await submit('role-name')
  await press('role-cooldown-15')
  await press('role-perm-ban')
  await submit('role-name')
  await press('role-cancel')
  await press('role-row-red')
  type('role-name', 'team')
  await press('role-perm-kick')
  await submit('role-name')
  await pageEnds()
  assert.deepEqual(roleSaves.map(([, part]) => part), [{ name: 'team', cooldown: 15, perms: { ban: false, kick: false } }])
})

for (const [what, tab, id, path, sent] of [['filter word', 'automod', 'automod-word', /\/words$/, 'words'], ['ban', 'bans', 'ban-name', /\/ban$/, 'ban']] as const)
  test(`${what}: all that wait are sent when the page goes away`, async () => {
    await manage('/groups/slop', tab)
    slow = path
    for (const name of ['pal1', 'fo3', 'kit']) {
      type(id, name)
      await submit(id)
    }
    await pageEnds()
    assert.deepEqual(fieldSaves, ['pal1', 'fo3', 'kit'].map((name) => `${sent}: ${name}`))
  })

for (const who of ['bob', null]) {
  for (const waiting of [false, true])
    for (const [what, open, id, path, stored] of PRESSED)
      test(`${what}: what one account pressed is not sent as ${who ?? 'nobody'} when the page goes away, ${waiting ? 'one out and one waiting' : 'one out'}`, async () => {
        const [first, second] = what === 'channel' ? ['one1', 'two2'] : ['one', 'two']
        await open()
        type(id, first)
        slow = path
        await submit(id)
        if (waiting) {
          type(id, second)
          await submit(id)
        }
        await become(who)
        await pageEnds()
        assert.deepEqual(stored(), [])
      })

  for (const [what, tab, id, path] of [['filter word', 'automod', 'automod-word', /\/words$/], ['ban', 'bans', 'ban-name', /\/ban$/]] as const)
    test(`${what}: what one account pressed is neither broken off nor sent as ${who ?? 'nobody'} when the page goes away`, async () => {
      await manage('/groups/slop', tab)
      slow = path
      for (const name of ['pal1', 'fo3']) {
        type(id, name)
        await submit(id)
      }
      await become(who)
      broken.length = 0
      await pageEnds()
      assert.deepEqual([fieldSaves, broken], [[], []])
    })
}

const LOG_OUT = 'POST /api/logout'
const SAVING: [string, () => Promise<unknown>, string, RegExp, () => string[], string[], string[]][] = [
  ...PRESSED.map(([what, open, id, path, stored, [one, , three]]): (typeof SAVING)[number] => [what, open, id, path, stored, what === 'channel' ? ['one1', 'two2', 'three3'] : ['one', 'two', 'three'], [one, three]]),
  ['filter word', () => manage('/groups/slop', 'automod'), 'automod-word', /\/words$/, () => fieldSaves, ['pal1', 'fo3', 'kit'], ['words: pal1', 'words: fo3', 'words: kit']],
  ['ban', () => manage('/groups/slop', 'bans'), 'ban-name', /\/ban$/, () => fieldSaves, ['pal1', 'fo3', 'kit'], ['ban: pal1', 'ban: fo3', 'ban: kit']]
]
const pressAll = async (id: string, words: string[]) => {
  for (const word of words) {
    type(id, word)
    await submit(id)
  }
}
const logOut = async (leave: 'logout' | 'logoutAll' = 'logout') => {
  const end = { done: undefined as boolean | undefined }
  void auth[leave]().then((done) => (end.done = done))
  await settle()
  return end
}
const outs = () => said.filter((ask) => ask === LOG_OUT).length
const letAllGo = async () => {
  slow = null
  for (const { go } of waits.splice(0)) go()
  await pass(500)
}

for (const [what, open, id, path, stored, words, all] of SAVING) {
  test(`${what}: a log out waits for the save on its way and the ones behind it`, async () => {
    await open()
    slow = path
    await pressAll(id, words)
    const end = await logOut()
    assert.deepEqual([waits.length, outs()], [1, 0])
    await land()
    assert.deepEqual([stored(), said.filter((ask) => !ask.startsWith('GET ')).at(-1), outs(), end.done], [all, LOG_OUT, 1, true])
  })

  for (const who of ['bob', 'ann'])
    test(`${what}: a log out waits 5 seconds for a save that hangs, and nothing of it is sent or told once ${who} is in`, async () => {
      await open()
      slow = path
      await pressAll(id, words)
      const end = await logOut()
      await pass(4_900)
      assert.deepEqual([outs(), end.done], [0, undefined])
      await pass(150)
      assert.deepEqual([outs(), end.done, store.get(auth.meAtom)], [1, true, null])
      await become(who)
      await letAllGo()
      await pass(30_000)
      assert.deepEqual([stored(), stage.shown], [all.slice(0, 1), []])
    })

  test(`${what}: a page that is hidden while the log out waits sends the last press first`, async () => {
    await open()
    slow = path
    await pressAll(id, words)
    await logOut()
    slow = null
    said.length = 0
    puts.length = fieldSaves.length = roleSaves.length = 0
    await see('hidden')
    await see('visible')
    assert.deepEqual([stored().at(-1), said.indexOf(LOG_OUT) >= stored().length, outs()], [all.at(-1), true, 1])
  })
}

for (const [what, late] of [['about', editLate], ['name', nameLate]] as const)
  test(`channel window, ${what}: a log out waits 5 seconds for a save that hangs, and nothing of it is sent or told once bob is in`, async () => {
    await late()
    await shutOne(SHUT.edit)
    windowSent()
    const end = await logOut()
    await pass(4_900)
    assert.deepEqual([outs(), end.done], [0, undefined])
    await pass(150)
    assert.deepEqual([outs(), end.done, store.get(auth.meAtom)], [1, true, null])
    await become('bob')
    await letAllGo()
    await pass(30_000)
    assert.deepEqual([windowSent(), stage.shown], [[], []])
  })

test('a log out with nothing to save goes at once, also after a save that is done', async () => {
  await inAbout()
  await pressAll('group-about', ['one'])
  void auth.logout()
  assert.equal(outs(), 1)
})

test('log out everywhere waits for no save', async () => {
  await inAbout()
  slow = /\/about$/
  await pressAll('group-about', ['one', 'two'])
  void auth.logoutAll()
  assert.equal(said.at(-1), 'POST /api/logout-all')
})

test('a save that hangs from the account before holds no log out of the next one', async () => {
  await inAbout()
  slow = /\/about$/
  await pressAll('group-about', ['one', 'two'])
  await become('bob')
  void auth.logout()
  assert.equal(outs(), 1)
})

test('a save that is refused holds the log out no longer than its answer', async () => {
  await inAbout()
  slow = refused = /\/about$/
  await pressAll('group-about', ['one', 'two'])
  const end = await logOut()
  await land()
  assert.deepEqual([outs(), end.done, fieldSaves], [1, true, []])
})

test('another account that comes while a log out waits stays logged in, and gets none of the saves', async () => {
  await inAbout()
  slow = /\/about$/
  await pressAll('group-about', ['one', 'two'])
  const end = await logOut()
  localStorage.setItem('login-mark', `${Date.now() + 1}.other 0`)
  await become('bob')
  await letAllGo()
  await pass(6_000)
  assert.deepEqual([outs(), end.done, store.get(auth.meAtom), fieldSaves, stage.shown], [0, false, 'bob', ['about: one'], []])
})

test('a save a log out waits for keeps the number and the sight of its press', async () => {
  room = { ...room, save_seq: 7 } as typeof room
  await inAbout()
  slow = /\/about$/
  turns.length = 0
  await pressAll('group-about', ['one', 'two', 'three'])
  await logOut()
  await land()
  const [first, last] = turns as { page: string; n: number; seen?: number }[]
  assert.deepEqual([turns.length, last!.page === first!.page, last!.n - first!.n, first!.seen, last!.seen], [2, true, 2, undefined, 7])
})

test('log out pressed again while it waits asks once', async () => {
  await inAbout()
  slow = /\/about$/
  await pressAll('group-about', ['one', 'two'])
  const ends = [await logOut(), await logOut()]
  await land()
  assert.deepEqual([outs(), ends.map(({ done }) => done), fieldSaves], [1, [true, true], ['about: one', 'about: two']])
})

test('a field saved while a log out waits for another one is waited for too', async () => {
  await inAbout()
  slow = /\/about$/
  await pressAll('group-about', ['one'])
  await logOut()
  slow = /\/tab-title$/
  await pressAll('group-tab-title', ['title'])
  waits.splice(0, 1)[0]!.go()
  await pass(500)
  assert.deepEqual([waits.length, outs()], [1, 0])
  await land()
  assert.deepEqual([fieldSaves, outs()], [['about: one', 'tab-title: title'], 1])
})

for (const id of ['group-name', 'group-badge'])
  test(`${id}: the last press is sent when the page goes away while the one before is out`, async () => {
    await inAbout()
    type(id, 'A')
    slow = /\/slop\/(name|badge)$/
    await submit(id)
    type(id, 'B')
    await submit(id)
    await pageEnds()
    assert.deepEqual(fieldSaves, [`${id.slice(6)}: B`])
  })

for (const [what, open, id, path, stored, [, two]] of PRESSED) {
  const [first, second] = what === 'channel' ? ['one1', 'two2'] : ['one', 'two']
  test(`${what}: the last press is sent at once when the page goes away after the group was left`, async () => {
    await open()
    type(id, first)
    slow = path
    await submit(id)
    type(id, second)
    await submit(id)
    await AWAY()
    said.length = 0
    await pageEnds()
    assert.deepEqual(stored(), [two])
    assert.equal(said.some((ask) => /^GET .*\/slop$/.test(ask)), false)
  })
}

test('role: a save that waited sends only what the press before it did not store', async () => {
  await openRole()
  await press('role-cooldown-15')
  slow = /\/roles\/red$/
  await submit('role-name')
  type('role-name', 'crew')
  await submit('role-name')
  await press('role-cooldown-30')
  await land()
  assert.deepEqual(roleSaves.map(([, part]) => part), [{ cooldown: 15 }, { name: 'crew' }])
  assert.equal(propsAt('role-cooldown-30')['aria-pressed'], true)
})

const LINE = { id: '1700000000000-0', channel: 'general' }
const FROM_CHAT = [
  ['kick', /^POST .*\/kick$/, 'not kicked', 'pal1 not kicked'],
  ['ban', /^POST .*\/ban$/, 'not banned', 'pal1 not banned'],
  ['timeout', /^POST .*\/timeout$/, 'not saved', 'timeout of pal1 not saved'],
  ['mute', /^POST .*\/voice-mute$/, 'not muted', 'pal1 not muted'],
  ['disconnect', /^POST .*\/voice-disconnect$/, 'not disconnected', 'pal1 not disconnected'],
  ['delete', /^DELETE .*\/messages\/[\d-]+$/, 'delete message', 'delete message']
] as const
const sentTo = (ask: RegExp) => said.filter((one) => ask.test(one)).length

for (const [kind, ask, words, lead] of FROM_CHAT) {
  const pressed = async () => {
    Object.assign(room, { voice: { talk: [{ name: 'pal1', uid: 'u1', since: 1 }] } })
    await arrive('/groups/slop')
    slow = ask
    await again()
  }
  const again = async () => {
    flushSync(() => askMod({ kind, name: 'pal1', ...(kind === 'delete' && { line: LINE }) }))
    await settle()
    say(`mod-${kind}`)
    await settle()
  }

  test(`${kind} from the chat: given up after 20 seconds and told on the page of the group`, async () => {
    await pressed()
    await pass(19_000)
    assert.deepEqual([waits.length, stage.shown], [1, []])
    await pass(2_000)
    assert.deepEqual([sentTo(ask), stage.shown], [1, [`group-action-error: ${words}: no answer`]])
  })

  test(`${kind} from the chat: pressed again before the answer it is sent once and told once`, async () => {
    await pressed()
    await again()
    assert.equal(sentTo(ask), 1)
    await givesUp(ask)
    assert.deepEqual(stage.shown, [`group-action-error: ${words}: no answer`])
  })

  test(`${kind} from the chat: a refusal stays until it is closed`, async () => {
    await pressed()
    await fails()
    await pass(10_000)
    assert.deepEqual(stage.shown, [`group-action-error: ${kind === 'delete' ? 'not deleted' : words}: broke`])
    flushSync(() => notice.close!())
    await settle()
    assert.deepEqual(stage.shown, [])
  })

  test(`${kind} from the chat: done says nothing`, async () => {
    await pressed()
    await land()
    assert.deepEqual([sentTo(ask), stage.shown], [1, []])
  })

  test(`${kind} from the chat: no answer after the group is left is told by name, and never to the next account`, async () => {
    for (const next of ['ann', 'eve']) {
      store.set(auth.meAtom, 'ann')
      await pressed()
      await move('/home')
      store.set(auth.meAtom, next)
      await givesUp(ask)
      assert.deepEqual(stage.shown, next === 'ann' ? [`group-action-error: ${words}: no answer`] : [])
      if (next === 'ann') assert.deepEqual([notice.group, notice.lead], ['slop', lead])
      leave()
    }
  })
}

const oneFailed = () => (store.get(waitingAtom) as { unsaved?: { undone?: unknown[] } }[]).map((one) => one.unsaved?.undone)

for (const [kind, ask, inSettings, words] of [
  ['kick', /^POST .*\/kick$/, () => pressWith('aria-label', 'kick pal1'), 'not kicked: no answer'],
  ['ban', /^POST .*\/ban$/, () => pressWith('aria-label', 'ban pal1'), 'not banned: no answer']
] as const)
  for (const last of ['settings', 'chat'])
    test(`${kind} pressed in the chat and in settings, settings open at the end: told once, where ${last} pressed last`, async () => {
      Object.assign(room, { roster: [{ name: 'pal1', owner: false, avatar: null, joined: 1, roles: [], timeout: null }] })
      const fromChat = async () => {
        flushSync(() => askMod({ kind, name: 'pal1' }))
        await settle()
        say(`mod-${kind}`)
        await settle()
      }
      const inMembers = async () => {
        await press('group-manage-open')
        await pass(300)
        await press('manage-tab-members')
      }
      await arrive('/groups/slop')
      slow = ask
      if (last === 'settings') await fromChat()
      await inMembers()
      await inSettings()
      if (last === 'chat') {
        await shut()
        await fromChat()
        await inMembers()
      }
      assert.equal(sentTo(ask), 1)
      await givesUp(ask)
      const inside = String(inManage())
      if (last === 'settings') assert.deepEqual([inside, stage.shown, oneFailed()], [words, [], []])
      else assert.deepEqual([inside.includes('no answer'), stage.shown, oneFailed()], [false, [`group-action-error: ${words}`], [[{ doing: words.split(/[ :]/)[1], what: 'pal1' }]]])
    })

test('a role given again in the window of a person outlasts the press before it', async () => {
  const pal = { name: 'pal1', owner: false, avatar: null, joined: 1, roles: [{ id: 'red', name: 'red', color: '#5865f2' }], timeout: null }
  Object.assign(room, { roster: [pal], holders: { red: ['pal1'] } })
  await arrive('/groups/slop')
  flushSync(() => openMemberInfo('pal1'))
  await settle()
  slow = /\/roles\/red\/members/
  await pressWith('aria-label', 'take red from pal1')
  const chip = () => propsWith('aria-label', 'take red from pal1').disabled
  await pass(5_000)
  flushSync(() => menus['member-info-add-role']!.find(({ key }) => key === 'red')!.onPick())
  await settle()
  assert.deepEqual([sentTo(slow), chip()], [2, true])
  await pass(16_000)
  assert.deepEqual([chip(), stage.shown], [true, []])
  await pass(5_000)
  assert.deepEqual([chip(), stage.shown], [false, []])
})

test('a kick from the chat and one from settings are one press', async () => {
  Object.assign(room, { roster: [{ name: 'pal1', owner: false, avatar: null, joined: 1, roles: [], timeout: null }] })
  await manage('/groups/slop', 'members')
  slow = /^POST .*\/kick$/
  await pressWith('aria-label', 'kick pal1')
  await shut()
  flushSync(() => askMod({ kind: 'kick', name: 'pal1' }))
  await settle()
  say('mod-kick')
  await settle()
  assert.equal(sentTo(/\/kick$/), 1)
  await givesUp(slow)
  assert.deepEqual(stage.shown, ['group-action-error: not kicked: no answer'])
})

for (const [then, shown] of [
  ['open', 'member-info-roles-error: not saved: no answer'],
  ['closed', 'group-action-error: not saved: no answer']
] as const)
  test(`a role from the window of a person: no answer is told, the window ${then}`, async () => {
    const pal = { name: 'pal1', owner: false, avatar: null, joined: 1, roles: [{ id: 'red', name: 'red', color: '#5865f2' }], timeout: null }
    Object.assign(room, { roster: [pal], holders: { red: ['pal1'] } })
    await arrive('/groups/slop')
    flushSync(() => openMemberInfo('pal1'))
    await settle()
    slow = /^DELETE .*\/roles\/red\/members\/pal1$/
    await pressWith('aria-label', 'take red from pal1')
    if (then === 'closed') await shutOne('member-info')
    await givesUp(slow)
    assert.deepEqual(stage.shown, [shown])
  })

test('a channel added from the room is given up after 20 seconds, in its window or on the page you are on', async () => {
  for (const [then, shown] of [
    [async () => undefined, 'channel-make-status: not added: no answer'],
    [() => shutOne(SHUT.channel), 'group-action-error: not added: no answer'],
    [async () => {
      await shutOne(SHUT.channel)
      await move('/home')
    }, 'group-action-error: not added: no answer']
  ] as const) {
    await addLate()
    await then()
    await pass(19_000)
    assert.deepEqual(stage.shown, [])
    await pass(2_000)
    assert.deepEqual([stage.shown, sentTo(/^POST .*\/channels$/)], [[shown], 1])
    waits = []
    slow = null
    said.length = 0
    leave()
  }
})

const ofOne = (more: object) => ({ ...room, channels: room.channels.map((one) => (one.name === 'one' ? { ...one, ...more } : one)) })

test('a channel saved from the room is given up after 20 seconds and told in its window, and can be saved again', async () => {
  await editLate()
  await pass(19_000)
  assert.deepEqual([waits.length, stage.shown, has(SHUT.edit), propsAt('channel-edit-submit').disabled], [1, [], true, true])
  await pass(2_000)
  assert.deepEqual([sentTo(PUT_ONE), stage.shown, propsAt('channel-edit-submit').disabled], [1, ['channel-edit-status: not saved: no answer'], false])
  slow = null
  await submit('channel-edit-about')
  await pass(500)
  assert.deepEqual([sentTo(PUT_ONE), has(SHUT.edit), stage.shown], [2, false, []])
})

for (const [what, more, words] of [
  ['stored', { about: 'words' }, null],
  ['stored, and another manager made the channel slow meanwhile', { about: 'words', cooldown: 30 }, null],
  ['not stored', {}, 'not saved: no answer'],
  ['another manager wrote other words since', { about: 'theirs' }, 'save #one: no answer']
] as const)
  test(`a channel saved from the room without an answer: ${what}`, async () => {
    await editLate()
    room = ofOne(more)
    await givesUp(PUT_ONE)
    assert.deepEqual([sentTo(PUT_ONE), has(SHUT.edit), stage.shown], [1, words !== null, words ? [`channel-edit-status: ${words}`] : []])
    if (words) return
    const shown = store.get(roomAtom)!.channels!.find((one) => one.uid === 'one')!
    assert.deepEqual([shown.about, shown.cooldown], ['words', (more as { cooldown?: number }).cooldown ?? 0])
  })

test('a channel renamed from the room without an answer: stored, the page goes along as after an answer', async () => {
  for (const answers of [true, false]) {
    await arrive('/groups/slop/one')
    await press('channel-edit-one')
    type('channel-edit-name', 'news')
    slow = PUT_ONE
    await submit('channel-edit-name')
    room = ofOne({ name: 'news' })
    if (answers) await land()
    else await givesUp(PUT_ONE)
    assert.deepEqual([at, has(SHUT.edit), has('channel-edit-news'), has('channel-edit-one'), stage.shown], ['/groups/slop/news', false, true, false, []])
    leave()
    room = roomOf('slop')
    renamed.clear()
  }
})

test('a rename given up that lands later: the same window saves again under the new name', async () => {
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-name', 'news')
  slow = PUT_ONE
  await submit('channel-edit-name')
  await givesUp(PUT_ONE)
  assert.deepEqual(stage.shown, ['channel-edit-status: not saved: no answer'])
  room = ofOne({ name: 'news' })
  heard({ what: 'channel_renamed', channel: 'one', name: 'news', uid: 'one' })
  await settle()
  await submit('channel-edit-name')
  await pass(500)
  assert.deepEqual([sentTo(/^PUT .*\/channels\/news$/), has(SHUT.edit), stage.shown], [1, false, []])
})

test('a channel saved from the room, the window shut and the page left: no answer is told by name, never to the next account', async () => {
  for (const next of ['ann', 'eve']) {
    store.set(auth.meAtom, 'ann')
    await editLate()
    await shutOne(SHUT.edit)
    await move('/home')
    store.set(auth.meAtom, next)
    await givesUp(PUT_ONE)
    assert.deepEqual(stage.shown, next === 'ann' ? ['group-action-error: not saved: no answer'] : [])
    if (next === 'ann') assert.deepEqual([notice.group, notice.lead], ['slop', '#one not saved'])
    leave()
  }
})

for (const [what, start, told] of [
  ['ban', async () => {
    await manage('/groups/slop', 'bans')
    type('ban-name', 'pal1')
    slow = /\/ban$/
    await submit('ban-name')
  }, () => stage.shown.join()],
  ['channel', async () => {
    await openTwo()
    type('channel-name', 'news')
    slow = /\/channels\/two$/
    await submit('channel-name')
  }, () => String(inManage())]
] as const)
  test(`${what}: a save in settings is given up after 20 seconds`, async () => {
    await start()
    await pass(19_000)
    assert.doesNotMatch(told(), /no answer/)
    await pass(2_000)
    assert.match(told(), /no answer/)
  })

const failsOnce = (path: RegExp, answer: () => Response = () => says(403, { error: 'not allowed' })) => {
  lost = [path, () => ((lost = null), answer())]
}
const ends = async () => {
  await land()
  await pass(500)
}
const nameNow = () => puts.findLast((put) => /^\w+ "\w+"$/.test(put))?.split('"')[1] ?? 'one'
const here = (words: string, name = nameNow()) => (has('channel-name') ? words : words.replace(/^channel /, `#${name} `))
const inWindow = () => String([inManage()].flat().join(''))

for (const [what, open, id, path, , [first, second]] of PRESSED)
  for (const closes of [false, true]) {
    const how = closes ? ', settings closed' : ''
    const words = what === 'channel' ? ['one1', 'two2'] : [first, second].map((one) => /(\w+)"?\}?$/.exec(one)![1]!)
    const named = { color: 'color', channel: 'channel name', role: 'role name' }[what] ?? what

    test(`${what}: a refused save says nothing when the next press is stored${how}`, async () => {
      await open()
      type(id, words[0]!)
      slow = path
      await submit(id)
      type(id, words[1]!)
      await submit(id)
      if (closes) await shut()
      failsOnce(path)
      await ends()
      assert.deepEqual([stage.shown, closes ? '' : inWindow()], [[], ''])
    })

    test(`${what}: the last press refused is told by name${how}`, async () => {
      await open()
      type(id, words[0]!)
      slow = path
      await submit(id)
      type(id, words[1]!)
      await submit(id)
      if (closes) await shut()
      let answers = 0
      lost = [path, () => ((answers += 1), says(403, { error: 'not allowed' }))]
      whats.length = 0
      await ends()
      assert.equal(answers, 2)
      if (closes) assert.deepEqual([stage.shown, whats], [['group-action-error: not saved: not allowed'], [what === 'channel' ? '#two name' : named]])
      else assert.equal(inWindow(), `${named} not saved: not allowed`)
    })
    if (!closes)
      test(`${what}: the last press refused is told by the same name in a notice when the line is out of sight`, async () => {
        await open()
        type(id, words[0]!)
        slow = path
        await submit(id)
        type(id, words[1]!)
        await submit(id)
        scrolled = true
        lost = [path, () => says(403, { error: 'not allowed' })]
        whats.length = 0
        await ends()
        assert.deepEqual([stage.shown, whats.at(-1), inWindow()], [['group-manage-notice: not saved: not allowed'], named, `${named} not saved: not allowed`])
      })
  }

for (const [what, open, id, path, , [first]] of PRESSED)
  test(`${what}: one press refused is named in the notice ${what === 'channel' ? 'and in the line' : 'and not in the line'}`, async () => {
    const named = { color: 'color', channel: 'channel name', role: 'role name' }[what] ?? what
    await open()
    type(id, what === 'channel' ? 'one1' : /(\w+)"?\}?$/.exec(first!)![1]!)
    slow = path
    await submit(id)
    scrolled = true
    lost = [path, () => says(403, { error: 'not allowed' })]
    whats.length = 0
    await ends()
    assert.deepEqual([stage.shown, whats.at(-1), inWindow()], [['group-manage-notice: not saved: not allowed'], named, what === 'channel' ? 'channel name not saved: not allowed' : 'not allowed'])
  })

const inOpenForm = () => (has('group-manage-form-error') ? wordsIn(propsAt('group-manage-form-error').children) : '')
const TWO_REFUSED: [RegExp, () => Response] = [/^PUT .*two/, () => says(409, { error: 'name taken' })]
for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
  for (const first of ['the open channel', 'the other channel'])
    for (const [where, formAt, pageAway, notice] of [
      ['both places are in sight', 200, false, null],
      ['the form is scrolled away', 900, false, 'the open channel'],
      ['the top of the page is scrolled away', 200, true, 'the other channel']
    ] as const)
      test(`settings: a refusal of another channel stands over the page with its name, and the one of the open channel in its form: ${first} first, ${where}, saved by ${by}`, async () => {
        await openOne()
        await savedLate(picksCooldown(30))
        await press('channel-cancel')
        await press('channel-open-two')
        type('channel-name', 'news')
        scrolled = pageAway
        formLineAt = formAt
        const two = async () => {
          slow = null
          lost = TWO_REFUSED
          await save()
          lost = null
        }
        const seen: unknown[][] = []
        const tells = async (who: string) => {
          whats.length = 0
          await (who === 'the open channel' ? two() : refusedNow())
          seen.push([who, stage.shown.length > 0])
        }
        await tells(first)
        if (first === 'the other channel') assert.deepEqual([inWindow(), inOpenForm()], ['#one cooldown not saved: not allowed', ''])
        await tells(first === 'the open channel' ? 'the other channel' : 'the open channel')
        assert.deepEqual([inWindow(), inOpenForm()], ['#one cooldown not saved: not allowed', 'channel name not saved: name taken'])
        assert.deepEqual(seen.find(([who]) => who === (notice ?? first))?.[1], notice !== null)
      })

const isSpoken = (id: string) => propsAt(id)['aria-live'] !== 'off'
for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
  for (const [where, formAt, pageAway, spoken] of [
    ['the form is scrolled away and its notice covers the top line', 900, false, [false, false]],
    ['the top of the page is scrolled away', 200, true, [false, true]]
  ] as const)
    test(`settings: of two refused channels the one whose line is in sight is spoken there, also while the other one has a notice: ${where}, saved by ${by}`, async (t) => {
      const { elementFromPoint } = document
      t.after(() => void Object.assign(document, { elementFromPoint }))
      document.elementFromPoint = (() => (stage.shown.length > 0 ? { closest: () => ({ contains: () => false }) } : null)) as never
      await openOne()
      await savedLate(picksCooldown(30))
      await press('channel-cancel')
      await press('channel-open-two')
      type('channel-name', 'news')
      scrolled = pageAway
      formLineAt = formAt
      slow = null
      lost = TWO_REFUSED
      await save()
      await refusedNow()
      assert.deepEqual([inWindow(), inOpenForm()], ['#one cooldown not saved: not allowed', 'channel name not saved: name taken'])
      assert.deepEqual([isSpoken('group-manage-error'), isSpoken('group-manage-form-error')], spoken)
    })

for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
  test(`settings: words read in a channel's form do not come back in the notice of another channel after that form was cancelled, saved by ${by}`, async () => {
    await openOne()
    await savedLate(picksCooldown(30))
    await press('channel-cancel')
    await press('channel-open-two')
    type('channel-name', 'news')
    formLineAt = 200
    slow = null
    lost = TWO_REFUSED
    await save()
    lost = null
    assert.deepEqual([stage.shown, inWindow()], [[], 'channel name not saved: name taken'])
    await press('channel-cancel')
    scrolled = true
    whats.length = 0
    await refusedNow()
    assert.deepEqual([stage.shown, whats.at(-1), inWindow()], [['group-manage-notice: not saved: not allowed'], '#one cooldown', '#two name not saved: name taken; #one cooldown not saved: not allowed'])
  })

for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
  for (const how of ['in turn', 'at once'])
    for (const pageAway of [true, false])
      test(`settings: a refused role of the form before cancel is not told once the save that took it off is stored ${how} and closes the form, the line over the page ${pageAway ? 'out of sight' : 'in sight'}, saved by ${by}`, async () => {
        await openOne()
        await savedLate(picksRole)
        await press('channel-cancel')
        await press('channel-open-one')
        await press('channel-role-red')
        type('channel-name', 'news')
        await save()
        scrolled = pageAway
        formLineAt = 200
        whats.length = 0
        await letsGo(NOT_ALLOWED())
        if (how === 'at once') await letsGo(BREAKS)
        await answerAll()
        assert.deepEqual([stage.shown, inWindow(), inOpenForm()], [[], '', ''])
        if (by === 'the button') assert.equal(has('channel-name'), false)
        assert.ok(puts.some((put) => put.includes('"news"')))
      })

for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
  for (const how of ['in turn', 'at once'])
    for (const named of [true, false])
      test(`settings: in a channel kept to another role, a role of the save before cancel that was refused is not told once the form opened again stored the list without it${named ? ', with a name' : ''}, ${how}, saved by ${by}`, async () => {
        byOther({ roles: ['blue'] })
        await openOne()
        await savedLate(picksRole)
        await press('channel-cancel')
        await press('channel-open-one')
        await picksRole()
        if (named) type('channel-name', 'news')
        await save()
        await letsGo(NOT_ALLOWED())
        if (how === 'at once') await letsGo(BREAKS)
        await answerAll()
        assert.equal(puts[1], 'one/roles ["blue"]')
        assert.deepEqual([inWindow(), stage.shown, has('channel-name')], ['', [], by === 'the keys'])
        if (by === 'the keys') assert.deepEqual(lit('role-red', 'role-blue'), [false, true])
      })

for (const [what, open, path, cooldown] of [
  ['channel', openTwo, /\/channels\/two$/, /\/channels\/two\/cooldown$/],
  ['role', openRole, /\/roles\/red$/, /\/roles\/red$/]
] as const)
  for (const closes of [false, true])
    test(`${what}: a refused name is told when the form opened again stores only its cooldown${closes ? ', settings closed' : ''}`, async () => {
      await open()
      type(`${what}-name`, 'first')
      slow = path
      await submit(`${what}-name`)
      await press(`${what}-cancel`)
      await press(what === 'channel' ? 'channel-open-two' : 'role-row-red')
      await press(`${what}-cooldown-30`)
      await submit(`${what}-name`)
      if (closes) await shut()
      failsOnce(path)
      said.length = 0
      whats.length = 0
      await ends()
      assert.equal(said.some((ask) => cooldown.test(ask)), true)
      if (closes) assert.deepEqual([stage.shown, whats], [['group-action-error: not saved: not allowed'], [`${what === 'channel' ? '#two' : what} name`]])
      else assert.equal(inWindow(), `${what} name not saved: not allowed`)
    })

test('about: a save without an answer says nothing when the next press is stored, settings closed', async () => {
  await openField('group-about')
  type('group-about', 'one')
  slow = /\/slop\/about$/
  await submit('group-about')
  type('group-about', 'two')
  await submit('group-about')
  await shut()
  slow = null
  await pass(21_000)
  waits = []
  assert.deepEqual([fieldSaves, stage.shown], [['about: two'], []])
})

const heardOf = () => ({ shown: stage.shown, group: notice.group, what: whats.at(-1) })
const refusedAt = (group: string | undefined, what: string, why = 'not allowed') => ({ shown: [`group-action-error: not saved: ${why}`], group, what })
const closeNotice = () => flushSync(() => notice.close!())
const NAMES: Record<string, string> = { color: 'color', channel: '#two name', role: 'role name' }
const REFUSES = says(403, { error: 'not allowed' })
const pressedThenLeft = async ([, open, id, path, , [first]]: (typeof PRESSED)[number], to = '/home') => {
  await open()
  type(id, id === 'channel-name' ? 'one1' : /(\w+)"?\}?$/.exec(first!)![1]!)
  slow = path
  await submit(id)
  await shut()
  await move(to)
}

for (const one of PRESSED) {
  const [what, , , path] = one
  const named = NAMES[what] ?? what

  test(`${what}: refused after the group is left: told once, with the group's name, on the page you are on`, async () => {
    await pressedThenLeft(one)
    failsOnce(path, () => REFUSES.clone())
    await ends()
    assert.deepEqual(heardOf(), refusedAt('slop', named))
    closeNotice()
    assert.deepEqual(stage.shown, [])
    await move('/groups/slop')
    await move('/home')
    assert.deepEqual(stage.shown, [])
  })

  test(`${what}: stored after the group is left: nothing is told`, async () => {
    await pressedThenLeft(one)
    await ends()
    assert.deepEqual(stage.shown, [])
  })

  test(`${what}: refused after the group is left and opened again: told once, on its page, without its name`, async () => {
    await pressedThenLeft(one)
    await move('/groups/slop')
    failsOnce(path, () => REFUSES.clone())
    await ends()
    assert.deepEqual(heardOf(), refusedAt(undefined, named))
    closeNotice()
    await move('/home')
    assert.deepEqual(stage.shown, [])
  })

  test(`${what}: refused after the group is left: nothing is told to the next account`, async () => {
    await pressedThenLeft(one)
    store.set(auth.meAtom, 'bob')
    failsOnce(path, () => REFUSES.clone())
    await ends()
    assert.deepEqual(stage.shown, [])
  })
}

test('a refusal that is told is taken away when the account is left', async () => {
  await pressedThenLeft(PRESSED[0]!)
  failsOnce(PRESSED[0]![3], () => REFUSES.clone())
  await ends()
  assert.equal(stage.shown.length, 1)
  store.set(auth.meAtom, 'bob')
  await settle()
  assert.deepEqual(stage.shown, [])
})

test('channel: deleted while the group is left: the waiting save is told in plain words', async () => {
  await openOne()
  await press('channel-cooldown-30')
  slow = /\/cooldown$/
  await submit('channel-name')
  await press('channel-cooldown-0')
  await submit('channel-name')
  await shut()
  await move('/home')
  room = { ...room, channels: room.channels.filter((one) => one.uid !== 'one') }
  await ends()
  assert.deepEqual(heardOf(), refusedAt('slop', '#one cooldown', 'the channel is gone'))
})

const roomSeen = () => store.get(roomAtom) as unknown as Record<string, unknown> & typeof room
const roleSeen = () => roomSeen().roles.find((one) => one.id === 'red')!
let kept: RegExp | null = null
let letGo: (() => void)[] = []
const unkept = globalThis.fetch
globalThis.fetch = (async (path: string, init?: RequestInit) => {
  const done = await unkept(path, init)
  if (kept?.test(`${init?.method ?? 'GET'} ${path}`)) await new Promise<void>((next) => letGo.push(next))
  return done
}) as typeof fetch
afterEach(() => {
  kept = null
  for (const go of letGo.splice(0)) go()
})
const answered = async () => {
  kept = null
  assert.equal(letGo.length, 1)
  letGo.splice(0)[0]!()
  await pass(500)
}
const theySay = async (what: string, change: object) => {
  room = { ...room, ...change } as never
  heard({ what, ...(what === 'owner_role' ? { name: (change as { owner_role: string }).owner_role } : change) })
  await settle()
}
const readAgain = async () => {
  heard({ what: 'seers' })
  await pass(500)
}

const PLAIN: [string, () => Promise<unknown>, string, string, object, object, object][] = [
  ['about', () => openField('group-about'), 'group-about', 'mine', { about: 'mine' }, { about: 'theirs' }, { about: '' }],
  ['tab_title', () => openField('group-tab-title'), 'group-tab-title', 'mine', { tab_title: 'mine' }, { tab_title: 'theirs' }, { tab_title: null }],
  ['color', inAbout, 'group-color', '#abcdef', { color: '#abcdef', text_color: null }, { color: '#abcdef', text_color: '#ffffff' }, { color: '#112233', text_color: null }],
  ['owner_role', () => openField('owner-role-name'), 'owner-role-name', 'mine', { owner_role: 'mine' }, { owner_role: 'theirs' }, { owner_role: 'owner' }]
]
for (const [what, open, id, words, mine, theirs, before] of PLAIN) {
  const seen = () => Object.fromEntries(Object.keys(mine).map((part) => [part, roomSeen()[part]]))
  const out = async () => {
    await open()
    room = { ...room, ...before } as never
    await theySay(what, before)
    type(id, words)
    kept = /^PUT /
    await submit(id)
  }
  for (const [how, last] of [['something new', theirs], ['the old value again', before]] as const)
    test(`${what}: another manager saves ${how} before my answer arrives: theirs stays`, async () => {
      await out()
      await theySay(what, mine)
      await theySay(what, last)
      await answered()
      assert.deepEqual(seen(), last)
    })
  test(`${what}: my save that came after theirs is shown, also when mine is not heard yet`, async () => {
    await out()
    await theySay(what, theirs)
    room = { ...room, ...mine } as never
    await answered()
    assert.deepEqual(seen(), mine)
  })
  test(`${what}: a save nobody told about is shown by its answer`, async () => {
    await out()
    room = { ...room, ...mine } as never
    await answered()
    assert.deepEqual(seen(), mine)
  })
  test(`${what}: the group read again while the save is out is newer than its answer`, async () => {
    await out()
    room = { ...room, ...theirs } as never
    await readAgain()
    await answered()
    assert.deepEqual(seen(), theirs)
  })
}

const ROLE_FIELDS: [string, () => unknown, RoleBy, RoleBy, RoleBy][] = [
  ['name', () => type('role-name', 'mine'), { name: 'mine' }, { name: 'theirs' }, { name: 'red' }],
  ['color', () => type('role-color', '#123456'), { color: '#123456' }, { color: '#abcdef' }, { color: '#5865f2' }],
  ['cooldown', () => press('role-cooldown-15'), { cooldown: 15 }, { cooldown: 60 }, { cooldown: 0 }],
  ['kick', () => press('role-perm-kick'), { perms: { kick: false } }, { perms: { ban: false } }, { perms: { kick: true } }]
]
const partsOf = ({ name, color, cooldown, perms }: typeof room.roles[number]) => ({ name, color, cooldown, kick: perms.kick, ban: perms.ban })
const formOf = () => ({ name: shows('role-name'), color: shows('role-color'), cooldown: [0, 15, 60].find((one) => litRole(`cooldown-${one}`)[0]), kick: litRole('perm-kick')[0], ban: litRole('perm-ban')[0] })
for (const [stays, save] of [[false, () => submit('role-name')], [true, saveKey]] as const)
  for (const [mine, change, own] of ROLE_FIELDS) {
    for (const [other, , theirs, back] of ROLE_FIELDS)
      for (const by of mine === other ? [theirs, back] : [theirs])
        test(`a role: I save the ${mine}${stays ? ' with the keys' : ''}, another manager ${by === back ? 'puts back' : 'changes'} the ${other} before my answer: both are shown`, async () => {
          await openRole()
          await change()
          kept = /^PATCH /
          await save()
          await roleBy(own)
          await roleBy(by)
          await answered()
          const truth = partsOf(room.roles[0]!)
          assert.deepEqual(partsOf(roleSeen()), truth)
          assert.equal(has('role-name'), stays)
          if (!stays) await press('role-row-red')
          assert.deepEqual(formOf(), truth)
          assert.equal(keys.save!.dirty, false)
        })
    test(`a role: the answer to the ${mine}${stays ? ' saved with the keys' : ''} changes nothing else`, async () => {
      await openRole()
      await change()
      const others = Object.assign({}, ...ROLE_FIELDS.filter(([field]) => field !== mine).map(([, , , by]) => by)) as RoleBy
      kept = /^PATCH /
      await save()
      await roleBy(others)
      await answered()
      assert.deepEqual(partsOf(roleSeen()), partsOf({ ...room.roles[0]!, ...own, perms: { ...room.roles[0]!.perms, ...own.perms } }))
    })
  }

const seersSeen = () => roomSeen().roles.filter((one) => (one.channels as string[]).includes('one')).map((one) => one.id)
for (const [stays, save] of [[false, () => submit('channel-name')], [true, saveKey]] as const) {
  for (const last of [['blue'], []])
    test(`who sees a channel${stays ? ', saved with the keys' : ''}: another manager picks ${last[0] ?? 'everyone'} before my answer arrives: theirs stays`, async () => {
      await openOne()
      await press('channel-role-red')
      kept = /\/roles$/
      await save()
      await elsewhere({ roles: ['red'] })
      await elsewhere({ roles: last })
      await answered()
      assert.deepEqual(seersSeen(), last)
      assert.equal(has('channel-name'), stays)
      if (!stays) await press('channel-open-one')
      assert.deepEqual(lit('role-red', 'role-blue'), [false, last.length > 0])
      assert.equal(keys.save!.dirty, false)
    })
  test(`a channel's cooldown${stays ? ', saved with the keys' : ''}: another manager changes it before my answer arrives: theirs stays`, async () => {
    await openOne()
    await press('channel-cooldown-15')
    kept = /\/cooldown$/
    await save()
    for (const cooldown of [15, 60]) {
      byOther({ cooldown })
      heard({ what: 'channel_cooldown', channel: 'one', cooldown })
      await settle()
    }
    await answered()
    assert.equal(roomSeen().channels.find((one) => one.name === 'one')!.cooldown, 60)
    if (!stays) await press('channel-open-one')
    assert.deepEqual([lit('cooldown-60', 'cooldown-15'), keys.save!.dirty], [[true, false], false])
  })
  test(`a channel's name${stays ? ', saved with the keys' : ''}: what another manager changed before my answer arrives is shown`, async () => {
    await openOne()
    type('channel-name', 'solo')
    kept = /\/channels\/one$/
    await save()
    room = { ...room, channels: room.channels.map((one) => (one.name === 'one' ? { ...one, name: 'solo' } : one)) }
    heard({ what: 'channel_renamed', channel: 'one', name: 'solo', uid: 'one' })
    room = { ...room, channels: room.channels.map((one) => (one.name === 'solo' ? { ...one, cooldown: 60 } : one)), roles: room.roles.map((one) => ({ ...one, channels: one.id === 'blue' ? ['solo'] : [] })) as never }
    heard({ what: 'channel_cooldown', channel: 'solo', cooldown: 60 })
    heard({ what: 'seers' })
    await pass(300)
    await answered()
    if (!stays) await press('channel-open-solo')
    assert.deepEqual([shows('channel-name'), lit('cooldown-60', 'role-red', 'role-blue'), keys.save!.dirty], ['solo', [true, false, true], false])
  })
}

for (const [what, open, id, words, mine, , before] of PLAIN.filter(([name]) => name !== 'color'))
  test(`${what}: a waiting press for the old words is sent when the group was read again before the first save arrived`, async () => {
    await open()
    room = { ...room, ...before } as never
    await theySay(what, before)
    const old = shows(id)
    fieldSaves.length = 0
    type(id, words)
    kept = /^PUT /
    await submit(id)
    await readAgain()
    type(id, old)
    await submit(id)
    room = { ...room, ...mine } as never
    await answered()
    assert.deepEqual(fieldSaves.map((one) => one.split(': ')[1]), [words, old])
  })

test('who sees a channel, saved with the keys: what another manager picked is read after my answer: the open form shows it', async () => {
  await openOne()
  await press('channel-role-red')
  kept = /\/roles$/
  await saveKey()
  await elsewhere({ roles: ['red'] })
  await answered()
  await elsewhere({ roles: ['blue'], cooldown: 60 })
  assert.deepEqual([lit('role-red', 'role-blue', 'cooldown-60'), keys.save!.dirty], [[false, true, true], false])
  await press('channel-role-red')
  await elsewhere({ roles: [], cooldown: 15 })
  assert.deepEqual([lit('role-red', 'role-blue', 'cooldown-15'), keys.save!.dirty], [[true, true, true], true])
})

test('what I choose in a channel while its save is out stays over what another manager changed', async () => {
  await openOne()
  await press('channel-cooldown-15')
  kept = /\/cooldown$/
  await saveKey()
  await press('channel-cooldown-30')
  await press('channel-role-red')
  await elsewhere({ roles: ['blue'], cooldown: 60 })
  await answered()
  assert.deepEqual([lit('cooldown-30', 'role-red'), keys.save!.dirty], [[true, true], true])
  await saveKey()
  assert.deepEqual([puts.slice(1), parts], [['one/roles ["red"]', 'one/cooldown 30'], [{ add: ['red'], remove: [] }]])
})

test('an answer that comes to another account or another group writes nothing', async () => {
  for (const goes of [() => become('bob'), () => move('/elsewhere')]) {
    await arrive('/groups/slop')
    let answer: (about: string) => void = () => undefined
    let wrote = 0
    const saving = savedInRoom('slop', new Promise<string>((done) => (answer = done)), () => false, (about) => ((wrote += 1), { what: 'about', about }))
    await goes()
    answer('mine')
    await saving
    assert.equal(wrote, 0)
    leave()
    store.set(auth.meAtom, 'ann')
  }
})

test('a rename the look finds is known before the group is read again: the next save goes to the new name', async () => {
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-name', 'news')
  slow = PUT_ONE
  await saveKey()
  room = ofOne({ name: 'news' })
  kept = /^GET .*\/groups\/slop\?roster=(?!1$)/
  lost = [PUT_ONE, () => { throw new DOMException('The operation timed out.', 'TimeoutError') }]
  await land()
  lost = null
  assert.deepEqual([letGo.length > 0, has(SHUT.edit), has('channel-edit-news'), stage.shown], [true, true, true, []])
  type('channel-edit-about', 'words')
  await saveKey()
  await pass(500)
  assert.deepEqual([sentTo(/^PUT .*\/channels\/one$/), sentTo(/^PUT .*\/channels\/news$/), stage.shown], [1, 1, []])
})

test('a channel deleted and made again under its name is not the one the open window saves', async () => {
  await arrive('/groups/slop')
  await press('channel-edit-one')
  type('channel-edit-about', 'words')
  room = ofOne({ uid: 'another' })
  await (await import('../src/infra/atoms/room-atoms.ts')).reloadRoom()
  await settle()
  await submit('channel-edit-about')
  await pass(500)
  assert.deepEqual([sentTo(/^PUT /), has(SHUT.edit), stage.shown], [0, true, ['channel-edit-status: not saved: no such channel']])
})

const letsGo = async (answer: [RegExp, () => Response] | null, ms = 500) => {
  lost = answer
  waits.splice(0).forEach(({ go }) => go())
  await pass(ms)
  lost = null
}
const COOLDOWN_REFUSED: [RegExp, () => Response] = [/\/cooldown$/, () => says(403, { error: 'not allowed' })]
for (const [part, older, newer, refusal, sent, line, litAfter] of [
  ['role', picksRole, async () => {
    await picksRole()
    await press('channel-role-blue')
    await picksCooldown(30)()
  }, SEERS_REFUSED, ['one/roles ["blue"]', 'one/cooldown 30', 'one/cooldown 30'], `channel visibility not saved: ${SEERS_NO}`, [false, true, true]],
  ['cooldown', picksCooldown(15), async () => {
    await picksCooldown(30)()
    type('channel-name', 'news')
  }, COOLDOWN_REFUSED, ['one/cooldown 30', 'one "news"', 'one "news"'], 'channel cooldown not saved: not allowed', [false, false, true]]
] as [string, () => Promise<void>, () => Promise<void>, [RegExp, () => Response], string[], string, boolean[]][])
  for (const [how, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
    test(`settings: a ${part} replaced by one that was refused is not sent in its place when the connection breaks, saved with ${how}`, async () => {
      await openOne()
      await older()
      slow = /^PUT /
      await submit('channel-name')
      await letsGo(BREAKS)
      await newer()
      await save()
      await letsGo(BREAKS)
      puts.length = 0
      await letsGo(refusal)
      await letsGo(BREAKS)
      await answerAll()
      assert.deepEqual([puts, inWindow(), lit('role-red', 'role-blue', 'cooldown-30')], [sent, line, litAfter])
    })

for (const [how, save, open] of [['the button', () => submit('channel-name'), false], ['the keys', saveKey, true]] as const) {
  for (const [why, no] of [['not allowed', () => says(403, { error: 'not allowed' })], ['too many tries', () => says(429, { error: 'too many requests' })]] as const)
    for (const [then, ends] of [['the connection breaks', breaksNow], ['the page is left', async () => {
      globalThis.dispatchEvent(new Event('pagehide'))
      await answerAll()
    }]] as const)
      test(`settings: the same save pressed again after all of it was refused is sent whole when ${then}, refused for ${why}, saved with ${how}`, async () => {
        await openOne()
        await picksRole()
        await picksCooldown(30)()
        type('channel-name', 'news')
        lost = [/^PUT /, no]
        await save()
        await pass(500)
        lost = null
        puts.length = 0
        slow = /^PUT /
        await save()
        await letsGo(null)
        await ends()
        assert.deepEqual([...new Set(puts)], ['one/roles ["red"]', 'one/cooldown 30', 'one "news"'])
        if (then === 'the connection breaks') assert.deepEqual([has('channel-name'), inWindow()], [open, ''])
      })

  test(`settings: a name refused while the power was gone is not dropped by the same save once the power is back and the connection breaks, saved with ${how}`, async () => {
    await openOne()
    await picksRole()
    await picksCooldown(30)()
    await mayOrder(false)
    lost = [/\/one$/, () => says(403, { error: 'not allowed' })]
    await nameKeyed('news')
    await pass(500)
    lost = null
    await mayOrder(true)
    await pass(300)
    puts.length = 0
    slow = /^PUT /
    await save()
    await letsGo(null)
    await breaksNow()
    assert.deepEqual([puts, has('channel-name'), inWindow()], [['one/roles ["red"]', 'one/cooldown 30', 'one/cooldown 30', 'one "news"'], open, ''])
  })

  test(`settings: everyone that was refused stays her pick when the connection breaks at the cooldown, and the next save sends it again, saved with ${how}`, async () => {
    await openOne()
    await picksRole()
    await saveLost('roles', NO_ANSWER[1]![1])
    await press('channel-seers-everyone')
    await picksCooldown(30)()
    puts.length = 0
    slow = /^PUT /
    await save()
    await letsGo(SEERS_REFUSED)
    await breaksNow()
    assert.deepEqual([puts.splice(0), has('channel-name'), inWindow(), lit('seers-everyone', 'role-red')], [['one/roles []', 'one/cooldown 30', 'one/cooldown 30'], true, `channel visibility not saved: ${SEERS_NO}`, [true, false]])
    await submit('channel-name')
    await pass(500)
    assert.deepEqual([puts, has('channel-name'), inWindow()], [['one/roles []'], false, ''])
  })
}

for (const how of ['in turn', 'at once'])
  for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
    test(`settings: a role deleted after another owner had kept the channel to it is told, although the page still shows it there: ${how}, saved by ${by}`, async () => {
      await openOne()
      await picksRole()
      slow = /^PUT /
      await save()
      await elsewhere({ roles: ['red'] })
      deletes('red')
      byOther({ hidden: true })
      if (how === 'at once') await letsGo(BREAKS)
      await letsGo(ROLE_GONE)
      await answerAll()
      assert.deepEqual([[...new Set(puts)], has('channel-name'), inWindow(), lit('seers-everyone')], [['one/roles ["red"]'], true, 'channel visibility not saved: no such role', [false]])
    })

for (const [what, refusal] of [['refused while the page held it', SEERS_REFUSED], ['stored', null]] as [string, [RegExp, () => Response] | null][])
  test(`settings: a role saved by the keys and ${what} follows the other owner who takes it off, when the connection breaks at the cooldown behind it`, async () => {
    await openOne()
    await picksRole()
    await picksCooldown(30)()
    slow = /^PUT /
    await saveKey()
    await elsewhere({ roles: ['red'] })
    await letsGo(refusal)
    await letsGo(BREAKS)
    await elsewhere({ roles: [] })
    byOther({ cooldown: 30 })
    await answerAll()
    assert.deepEqual([puts, has('channel-name'), lit('seers-everyone', 'role-red', 'cooldown-30'), keys.save!.dirty, inWindow()], [['one/roles ["red"]', 'one/cooldown 30', 'one/cooldown 30'], true, [true, false, true], false, ''])
    await elsewhere({ roles: ['blue'], cooldown: 60 })
    assert.deepEqual([lit('role-blue', 'cooldown-60'), keys.save!.dirty], [[true, true], false])
  })

for (const how of ['at once', 'in turn'])
  for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
    test(`settings: a role taken off and refused is told, although the page holds the other role she picked with it: ${how}, saved by ${by}`, async () => {
      await openOne()
      await press('channel-role-red')
      await press('channel-role-blue')
      slow = /^PUT /
      await save()
      await elsewhere({ roles: ['red', 'blue'] })
      await press('channel-role-red')
      await save()
      await letsGo(how === 'at once' ? BREAKS : null)
      await letsGo(SEERS_REFUSED)
      await answerAll()
      assert.deepEqual([puts, has('channel-name'), inWindow()], [['one/roles ["red","blue"]', 'one/roles ["blue"]'], true, `channel visibility not saved: ${SEERS_NO}`])
      assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), [false, false, true])
    })

for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
  test(`settings: a role put back without an answer and then refused counts as stored once the page holds it, and nothing stays owed, saved by ${by}`, async () => {
    byOther({ roles: ['red', 'blue'] })
    await openOne()
    await press('channel-role-red')
    slow = /^PUT /
    await save()
    await elsewhere({ roles: ['blue'] })
    await press('channel-role-red')
    await save()
    await letsGo(BREAKS)
    await letsGo([/^PUT /, noLink])
    await picksCooldown(30)()
    await save()
    await elsewhere({ roles: ['red', 'blue'] })
    await letsGo(SEERS_REFUSED)
    await answerAll()
    assert.deepEqual([puts.slice(-2).sort(), has('channel-name'), inWindow()], [['one/cooldown 30', 'one/roles ["blue","red"]'], by === 'the keys', ''])
    puts.length = 0
    await elsewhere({ roles: ['blue'] })
    if (by === 'the button') await press('channel-open-one')
    assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), [false, false, true])
  })

for (const [part, pick, refusal, heardAs, sent] of [
  ['role', picksRole, SEERS_REFUSED, { roles: ['red'] }, ['one/roles ["red"]', 'one/cooldown 30', 'one/cooldown 30']],
  ['cooldown', picksCooldown(30), COOLDOWN_REFUSED, { cooldown: 30 }, ['one/cooldown 30', 'one "news"', 'one "news"']]
] as [string, () => Promise<void>, [RegExp, () => Response], ByOther, string[]][])
  test(`settings: a ${part} refused after the page heard it from another owner counts as stored, and the form closes when the connection breaks behind it`, async () => {
    await openOne()
    await pick()
    if (part === 'role') await picksCooldown(30)()
    else type('channel-name', 'news')
    slow = /^PUT /
    await submit('channel-name')
    await elsewhere(heardAs)
    await letsGo(refusal)
    await breaksNow()
    assert.deepEqual([puts, has('channel-name'), inWindow()], [sent, false, ''])
  })

for (const [part, older, newer, beside, refusal, line, litAfter, lands, litStored] of [
  ['role', picksRole, async () => { await press('channel-role-red'); await press('channel-role-blue') }, picksCooldown(30), SEERS_REFUSED, `visibility not saved: ${SEERS_NO}`, [false, true, true, false], { roles: ['red'] }, [true, false, true, false]],
  ['cooldown', picksCooldown(15), picksCooldown(30), async () => type('channel-name', 'news'), COOLDOWN_REFUSED, 'cooldown not saved: not allowed', [false, false, true, false], { cooldown: 15 }, [false, false, false, true]]
] as [string, () => Promise<void>, () => Promise<void>, () => Promise<void>, [RegExp, () => Response], string, boolean[], ByOther, boolean[]][]) {
  for (const carried of ['stored', 'refused too', 'without an answer'])
    for (const closes of [false, true])
      test(`settings: a ${part} of the form opened again that was refused is told ${closes ? 'by the notice once settings are closed' : 'in the line'} when the connection breaks and the ${part} saved before cancel goes out in its place, ${carried}`, async () => {
        await openOne()
        await older()
        slow = /^PUT /
        await submit('channel-name')
        await letsGo(BREAKS)
        await press('channel-cancel')
        await press('channel-open-one')
        await newer()
        await beside()
        await submit('channel-name')
        await letsGo(BREAKS)
        if (closes) await shut()
        await letsGo(refusal)
        await letsGo(BREAKS)
        if (carried === 'refused too') await letsGo(refusal)
        if (carried === 'stored') byOther(lands)
        if (carried === 'without an answer') await letsGo([refusal[0], noLink])
        await answerAll()
        if (closes) assert.deepEqual(inNotice(), [[`group-action-error: ${line.slice(line.indexOf('not saved'))}`], undefined, `#${part === 'role' ? 'one' : 'news'} ${line.split(' ')[0]}`])
        else assert.deepEqual([inWindow(), lit('role-red', 'role-blue', 'cooldown-30', 'cooldown-15')], [`channel ${line}`, carried === 'stored' ? litStored : litAfter])
      })

  for (const [how, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
    for (const when of ['before the refusal', 'after it, its second try without an answer'])
      test(`settings: the form follows the ${part} saved before cancel when that one lands ${when}, and a later save does not send the refused one again, saved by ${how}`, async () => {
        await openOne()
        await older()
        slow = /^PUT /
        await submit('channel-name')
        await letsGo(BREAKS)
        await press('channel-cancel')
        await press('channel-open-one')
        await newer()
        await beside()
        await save()
        await letsGo(BREAKS)
        if (when === 'before the refusal') await elsewhere(lands)
        await letsGo(refusal)
        await letsGo(BREAKS)
        if (when !== 'before the refusal') await letsGo([refusal[0], noLink])
        await answerAll()
        if (when !== 'before the refusal') await elsewhere({ cooldown: 30, ...lands })
        assert.deepEqual([inWindow(), lit('role-red', 'role-blue', 'cooldown-30', 'cooldown-15')], [`channel ${line}`, litStored])
        puts.length = 0
        type('channel-name', 'solo')
        await save()
        await answerAll()
        assert.deepEqual([puts.length, puts[0]!.endsWith('"solo"')], [1, true])
      })
}

for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const) {
  const again = async () => {
    await press('channel-cancel')
    await press('channel-open-one')
  }
  for (const [part, first, second, beside, refusal, sent, line, lights] of [
    ['role', picksRole, () => press('channel-role-blue'), picksCooldown(30), SEERS_REFUSED, 'one/roles ["red"]', `channel visibility not saved: ${SEERS_NO}`, ['role-red', 'role-blue']],
    ['cooldown', picksCooldown(15), picksCooldown(30), async () => type('channel-name', 'solo'), COOLDOWN_REFUSED, 'one/cooldown 15', 'channel cooldown not saved: not allowed', ['cooldown-15', 'cooldown-30']]
  ] as [string, () => Promise<void>, () => Promise<void>, () => Promise<void>, [RegExp, () => Response], string, string, string[]][])
    for (const newer of [false, true])
      test(`settings: a ${part} refused between an older one that is stored and a later save of ${newer ? `a newer ${part} is not told` : 'only a name is told'}, saved by ${by}`, async () => {
        await openOne()
        await first()
        slow = /^PUT /
        await save()
        await letsGo(BREAKS)
        await again()
        await second()
        await beside()
        await save()
        await again()
        type('channel-name', 'news')
        if (newer && part === 'role') await press('channel-seers-everyone')
        if (newer && part === 'cooldown') await picksCooldown(60)()
        await save()
        await letsGo(BREAKS)
        await letsGo(refusal)
        puts.length = 0
        await letsGo(BREAKS)
        await answerAll()
        if (newer) return assert.deepEqual([puts.includes(sent), inWindow()], [false, ''])
        assert.deepEqual([puts.includes(sent), has('channel-name'), lit(...lights), inWindow()], [true, true, [true, false], line])
      })

  for (const starts of [{}, { hidden: true }] as ByOther[])
    for (const beside of [false, true])
      test(`settings: a deleted role picked ${beside ? 'beside' : 'instead of'} one of an older save is told as no such role when that older save breaks again, a channel ${starts.hidden ? 'hidden' : "everyone's"}, saved by ${by}`, async () => {
        byOther(starts)
        await openOne()
        await picksRole()
        slow = /^PUT /
        await save()
        await letsGo(BREAKS)
        await again()
        if (!beside) await press('channel-role-red')
        await press('channel-role-blue')
        await picksCooldown(30)()
        await save()
        await letsGo(BREAKS)
        deletes('blue')
        await letsGo(ROLE_GONE)
        await letsGo(BREAKS)
        await letsGo([/\/roles$/, noLink])
        await answerAll()
        assert.deepEqual([has('channel-name'), lit('role-red'), inWindow()], [true, [beside], 'channel visibility not saved: no such role'])
      })
}

for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
  for (const how of ['in turn', 'at once'])
    for (const starts of [{}, { hidden: true }, { roles: ['green'] }] as ByOther[])
      test(`settings: a save of the form opened again that waits while a role of both is deleted stores the other role, a channel ${starts.hidden ? 'hidden' : starts.roles ? 'kept to another role' : "everyone's"}, ${how}, saved by ${by}`, async () => {
        withGreen()
        byOther(starts)
        await openOne()
        await press('channel-role-red')
        if (how === 'at once') await picksCooldown(30)()
        slow = /^PUT /
        await save()
        await press('channel-cancel')
        await press('channel-open-one')
        await press('channel-role-blue')
        await save()
        deletes('red')
        puts.length = 0
        await letOne(/\/roles$/, ROLE_GONE)
        if (how === 'at once') await letsGo(BREAKS)
        await answerAll()
        await pass(1000)
        const listed = (role: string) => `one/roles ${JSON.stringify(starts.roles ? ['green', role] : [role])}`
        const sent = [...new Set(puts)].filter((put) => put.includes('/roles ') && put !== listed('red'))
        assert.deepEqual([sent, lit('role-blue', 'role-green')], [[listed('blue')], [true, starts.roles !== undefined]])
        assert.equal(inWindow(), NO_SUCH_ROLE)
        puts.length = 0
        await picksCooldown(60)()
        await saveKey()
        await answerAll()
        await pass(1000)
        assert.deepEqual([puts, inWindow()], [['one/cooldown 60'], ''])
      })

test('settings: a refused role keeps its reason when the connection breaks behind it and a name saved beside the question by the form before cancel broke too', async () => {
  await askedOverEveryone()
  slow = /^PUT /
  await nameKeyed('solo')
  await letsGo(BREAKS)
  await press('channel-cancel')
  await press('channel-open-one')
  await press('channel-role-blue')
  await picksCooldown(30)()
  await submit('channel-name')
  await letsGo(BREAKS)
  puts.length = 0
  await letsGo(SEERS_REFUSED)
  await letsGo(BREAKS)
  await answerAll()
  assert.equal(inWindow(), `channel visibility not saved: ${SEERS_NO}`)
  assert.equal(puts.filter((put) => put.includes('/roles')).length, 1)
})

for (const own of ['the first save of the form opened again', 'a later save of the form opened again'])
  test(`settings: a role saved by the form before cancel still goes out when ${own} is refused and the connection breaks`, async () => {
    await openOne()
    await picksRole()
    slow = /^PUT /
    await submit('channel-name')
    await letsGo(BREAKS)
    await press('channel-cancel')
    await press('channel-open-one')
    await press('channel-role-blue')
    await picksCooldown(30)()
    await submit('channel-name')
    await letsGo(BREAKS)
    if (own.startsWith('a later')) {
      await letsGo(BREAKS)
      await picksCooldown(60)()
      await submit('channel-name')
      await letsGo(BREAKS)
    }
    puts.length = 0
    await letsGo(SEERS_REFUSED)
    await letsGo(BREAKS)
    await answerAll()
    assert.deepEqual(puts.slice(1).filter((put) => put.includes('/roles')), ['one/roles ["red"]'])
  })

for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
  for (const how of ['in turn', 'at once'])
    for (const [part, first, theirs, second, refusal, line, shows] of [
      ['role', () => press('channel-role-red'), { roles: ['blue'] }, async () => {
        await press('channel-role-red')
        if (!lit('role-blue')[0]) await press('channel-role-blue')
      }, SEERS_REFUSED, `channel visibility not saved: ${SEERS_NO}`, 'role-blue'],
      ['cooldown', () => press('channel-cooldown-30'), { cooldown: 15 }, () => press('channel-cooldown-15'), COOLDOWN_REFUSED, 'channel cooldown not saved: not allowed', 'cooldown-15']
    ] as [string, () => Promise<void>, ByOther, () => Promise<void>, [RegExp, () => Response], string, string][])
      test(`settings: a refused ${part} another owner had already set is told while an older save without an answer may still land, sent ${how}, saved by ${by}`, async () => {
        await openOne()
        await first()
        await elsewhere(theirs)
        slow = /^PUT /
        await save()
        if (how === 'in turn') {
          await letsGo(BREAKS)
          await letsGo(BREAKS)
        }
        await second()
        await save()
        if (how === 'at once') await letsGo(BREAKS)
        await letsGo(refusal)
        await answerAll()
        assert.deepEqual([has('channel-name'), lit(shows), inWindow()], [true, [true], line])
      })

const SAVE_LEFT: [RegExp, () => Response] = [/^PUT /, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const) {
  const loses = async (pick: () => unknown) => {
    await openOne()
    await pick()
    slow = /^PUT /
    await save()
  }
  const noAnswer = async () => {
    await letsGo(BREAKS)
    await letsGo(BREAKS)
  }
  const isRefused = async (how: string, refusal: [RegExp, () => Response]) => {
    await save()
    if (how === 'at once') await letsGo(BREAKS)
    await letsGo(refusal)
    await answerAll()
  }
  for (const how of ['in turn', 'at once'])
    for (const [what, pick, next, news, refusal] of [
      ['a role that has landed beside one of another owner', picksRole, null, [{ roles: ['red', 'blue'] }], SEERS_REFUSED],
      ['a cooldown whose older save was heard as landed', picksCooldown(30), picksCooldown(15), [{ cooldown: 30 }, { cooldown: 15 }], COOLDOWN_REFUSED]
    ] as [string, () => unknown, (() => unknown) | null, ByOther[], [RegExp, () => Response]][])
      test(`settings: a refused save of ${what} is stored, because nothing can change it any more, sent ${how}, saved by ${by}`, async () => {
        await loses(pick)
        if (how === 'in turn') await noAnswer()
        await next?.()
        for (const change of news) await elsewhere(change)
        await isRefused(how, refusal)
        assert.deepEqual([has('channel-name'), inWindow()], [by === 'the keys', ''])
      })

  for (const how of ['in turn', 'at once'])
    test(`settings: a refused cooldown another owner had already set is stored when a later save of hers was left and the older one can not land, sent ${how}, saved by ${by}`, async () => {
      await loses(picksCooldown(30))
      await noAnswer()
      await picksCooldown(60)()
      await save()
      await letsGo(SAVE_LEFT)
      if (!has('channel-name')) await press('channel-open-one')
      slow = /^PUT /
      await picksCooldown(15)()
      await elsewhere({ cooldown: 15 })
      await isRefused(how, COOLDOWN_REFUSED)
      assert.deepEqual([has('channel-name'), inWindow()], [by === 'the keys', ''])
    })

  for (const how of ['in turn', 'at once'])
    for (const [what, pick, theirs, next, refusal, line, ends] of [
      ['cooldown', picksCooldown(30), { cooldown: 15 }, picksCooldown(15), COOLDOWN_REFUSED, 'channel cooldown not saved: not allowed', async () => {
        await elsewhere({ cooldown: 30 })
        assert.equal(inWindow(), 'channel cooldown not saved: not allowed')
        await elsewhere({ cooldown: 15 })
      }],
      ['role', picksRole, { roles: ['blue'] }, async () => {
        await press('channel-role-red')
        if (!lit('role-blue')[0]) await press('channel-role-blue')
      }, SEERS_REFUSED, `channel visibility not saved: ${SEERS_NO}`, async () => {
        deletes('red')
        await elsewhere({})
      }]
    ] as [string, () => unknown, ByOther, () => Promise<void>, [RegExp, () => Response], string, () => Promise<void>][])
      test(`settings: the line of a refused ${what} another owner had already set ends once her older save can not land any more, sent ${how}, saved by ${by}`, async () => {
        await loses(pick)
        await elsewhere(theirs)
        if (how === 'in turn') await noAnswer()
        await next()
        await isRefused(how, refusal)
        assert.deepEqual([has('channel-name'), inWindow()], [true, line])
        await ends()
        assert.deepEqual([has('channel-name'), inWindow()], [true, ''])
      })

  for (const how of ['in turn', 'at once'])
    for (const [what, pick, next, theirs, refusal, line] of [
      ['cooldown', picksCooldown(30), picksCooldown(15), { cooldown: 15 }, COOLDOWN_REFUSED, 'channel cooldown not saved: not allowed'],
      ['role', picksRole, async () => {
        if (lit('role-red')[0]) await press('channel-role-red')
        await press('channel-role-blue')
      }, { roles: ['blue'] }, SEERS_REFUSED, `channel visibility not saved: ${SEERS_NO}`]
    ] as [string, () => unknown, () => Promise<void>, ByOther, [RegExp, () => Response], string][])
      for (const before of ['form before cancel', 'settings that were closed', 'settings that were closed, those of another group opened meanwhile,'])
        test(`settings: a refused ${what} another owner had already set is told while the save of the ${before} may still land, sent ${how}, saved by ${by}`, async () => {
          await loses(pick)
          if (how === 'in turn') await noAnswer()
          if (before === 'form before cancel') await press('channel-cancel')
          else {
            await shut()
            if (before.includes('another group')) {
              const own = room
              const pals = roomOf('pals')
              room = { ...pals, channels: pals.channels.map((one) => ({ ...one, uid: `${one.uid} of pals` })) }
              await move('/groups/pals')
              await press('group-manage-open')
              await pass(300)
              await press('manage-tab-channels')
              assert.equal(has('channel-open-one'), true)
              await shut()
              room = own
              await move('/groups/slop')
            }
            await press('group-manage-open')
            await pass(300)
            await press('manage-tab-channels')
          }
          await press('channel-open-one')
          await next()
          await elsewhere(theirs)
          await isRefused(how, refusal)
          assert.deepEqual([has('channel-name'), inWindow()], [true, line])
        })

  const BOTH_REFUSED: [RegExp, () => Response] = [/^PUT .*\/(roles|cooldown)$/, () => says(403, { error: 'not allowed' })]
  const PART_LINE = { cooldown: 'channel cooldown not saved: not allowed', role: 'channel visibility not saved: not allowed' }
  for (const how of ['in turn', 'at once'])
    for (const first of ['cooldown', 'role'] as const)
      test(`settings: of a refused role and a refused cooldown each ends once her older save of it can not land any more, the ${first} first, sent ${how}, saved by ${by}`, async () => {
        const ends = {
          cooldown: async () => {
            await elsewhere({ cooldown: 30 })
            await elsewhere({ cooldown: 15 })
          },
          role: async () => {
            deletes('red')
            await elsewhere({})
          }
        }
        const last = first === 'cooldown' ? 'role' : 'cooldown'
        await loses(async () => {
          await picksRole()
          await picksCooldown(30)()
        })
        await elsewhere({ roles: ['blue'] })
        await elsewhere({ cooldown: 15 })
        slow = null
        await letsGo([/^PUT /, noLink], 3000)
        slow = /^PUT /
        if (!has('channel-name')) await press('channel-open-one')
        if (how === 'at once') {
          type('channel-name', 'second')
          await save()
        }
        if (lit('role-red')[0]) await press('channel-role-red')
        if (!lit('role-blue')[0]) await press('channel-role-blue')
        await picksCooldown(15)()
        await save()
        if (how === 'at once') await letsGo(BREAKS)
        await letsGo(BOTH_REFUSED)
        await letsGo(BOTH_REFUSED)
        await answerAll()
        assert.deepEqual([has('channel-name'), inWindow()], [true, 'channel visibility and cooldown not saved: not allowed'])
        await ends[first]()
        assert.equal(inWindow(), PART_LINE[last])
        await ends[last]()
        assert.equal(inWindow(), '')
      })

  for (const how of ['in turn', 'at once'])
    for (const [theirs, starts, news, told] of [
      ['hides', {}, { roles: [], hidden: true }, false],
      ['opens', { hidden: true }, { roles: [], hidden: false }, true]
    ] as [string, ByOther, ByOther, boolean][])
      test(`settings: a role taken back beside blue and refused is ${told ? 'told' : 'stored'} when another owner ${theirs} the channel meanwhile, sent ${how}, saved by ${by}`, async () => {
        byOther(starts)
        await loses(picksRole)
        if (how === 'in turn') await noAnswer()
        await elsewhere({ hidden: true })
        if (!lit('role-red')[0]) await press('channel-role-red')
        await press('channel-role-red')
        await elsewhere({ roles: ['blue'], hidden: false })
        await save()
        if (how === 'at once') await letsGo(BREAKS)
        await elsewhere(news)
        await letsGo(SEERS_REFUSED)
        await answerAll()
        assert.deepEqual([has('channel-name'), inWindow()], [told || by === 'the keys', told ? SEERS_LINE : ''])
      })
}

test('settings: a role saved by the form before cancel goes out when the form opened again took it off and that list is refused', async () => {
  await openOne()
  await picksRole()
  slow = /^PUT /
  await submit('channel-name')
  await letsGo(BREAKS)
  await press('channel-cancel')
  await press('channel-open-one')
  await press('channel-role-red')
  await press('channel-role-blue')
  await picksCooldown(30)()
  await submit('channel-name')
  await letsGo(BREAKS)
  await letsGo(SEERS_REFUSED)
  puts.length = 0
  await letsGo(BREAKS)
  await answerAll()
  assert.deepEqual([puts.filter((put) => put.includes('/roles')), inWindow()], [['one/roles ["red"]'], `channel visibility not saved: ${SEERS_NO}`])
})

const withGreenOne = () => (room = { ...room, roles: [...room.roles, { ...room.roles[0]!, id: 'green', name: 'green', channels: [] as never }] })
const SEERS_LINE = `channel visibility not saved: ${SEERS_NO}`
test('settings: everyone of the form before cancel is not sent when a later list of the form opened again is refused, and the channel stays kept', async () => {
  withGreenOne()
  byOther({ roles: ['red'] })
  await openOne()
  await press('channel-seers-everyone')
  slow = /^PUT /
  await submit('channel-name')
  await press('channel-cancel')
  await press('channel-open-one')
  await press('channel-role-blue')
  await picksCooldown(30)()
  await submit('channel-name')
  await letsGo(BREAKS)
  await press('channel-role-green')
  await press('channel-cooldown-60')
  await submit('channel-name')
  await letsGo([/^PUT /, noLink])
  await letsGo(SEERS_REFUSED)
  puts.length = 0
  await letsGo(BREAKS)
  await answerAll()
  assert.deepEqual([puts, lit('role-blue', 'role-green'), inWindow()], [['one/cooldown 60', 'one/cooldown 60'], [true, true], SEERS_LINE])
})

const inFormLine = () =>
  ['group-manage-form-error', 'group-manage-error']
    .filter((id) => has(id) && propsAt(id)['data-room'] !== undefined)
    .map((id) => wordsIn(propsAt(id).children))
    .join('')
for (const [what, answer, says7] of [
  ['gets no answer', () => says(502, { error: 'no answer here' }), 'delete #one: no answer here'],
  ['is refused', () => says(403, { error: 'not allowed' }), 'not allowed']
] as const) {
  const deletesIt = async (opensAgain = true) => {
    await press('channel-delete')
    slow = /^(DELETE|PUT) /
    say('manage-channel-delete-one')
    await settle()
    if (opensAgain) await press('channel-open-one')
  }
  const answers = async () => {
    lost = [new RegExp(`^DELETE |${GROUP_READ.source}`), answer]
    const [late] = waits.splice(waits.findIndex(({ ask }) => ask.startsWith('DELETE ')), 1)
    slow = null
    late!.go()
    await pass(12_000)
    lost = null
  }
  for (const [where, formAt, pageAway, notice] of [
    ['both places in sight', 200, false, false],
    ['the form scrolled away', 900, false, true],
    ['the top of the page scrolled away', 200, true, false]
  ] as const)
    test(`settings: the delete of a channel that is open again and that ${what} is told in its form: ${where}`, async () => {
      await openOne()
      await deletesIt()
      scrolled = pageAway
      formLineAt = formAt
      await answers()
      assert.deepEqual([inFormLine(), stage.shown.length > 0], [says7, notice])
      await press('channel-cancel')
      assert.deepEqual([has('channel-name'), inWindow()], [false, says7])
    })

  test(`settings: the delete of a channel that is not open any more and that ${what} is told at the top`, async () => {
    await openOne()
    await deletesIt(false)
    await press('channel-open-two')
    formLineAt = 900
    await answers()
    assert.deepEqual([inWindow(), inFormLine(), stage.shown], [says7, '', []])
  })

  for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
    test(`settings: a delete that ${what} leaves the refusal that stands in the form, saved by ${by}`, async () => {
      await openOne()
      await deletesIt()
      const waiting = waits.splice(0)
      await picksCooldown(30)()
      slow = null
      lost = COOLDOWN_REFUSED
      await save()
      await pass(500)
      lost = null
      waits.push(...waiting)
      const before = spansAt('group-manage-error')
      await answers()
      assert.equal(inFormLine(), `${says7}, channel cooldown not saved: not allowed`)
      assert.deepEqual(newAt('group-manage-error', before), [says7, ', '])
    })

  for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
    for (const next of ['no form', 'the form of another channel'])
      test(`settings: a delete that ${what} after a refusal in a form that was closed is spoken where it is drawn: ${next} open, saved by ${by}`, async () => {
        await openOne()
        await deletesIt()
        const waiting = waits.splice(0)
        await picksCooldown(30)()
        slow = null
        lost = COOLDOWN_REFUSED
        await save()
        await pass(500)
        lost = null
        await press('channel-cancel')
        if (next !== 'no form') await press('channel-open-two')
        waits.push(...waiting)
        const before = spansAt('group-manage-error')
        await answers()
        assert.ok(inWindow().startsWith(`${says7}, `), inWindow())
        assert.deepEqual(newAt('group-manage-error', before), [says7, ', '])
        assert.deepEqual([propsAt('group-manage-error')['aria-live'], stage.shown], ['polite', []])
      })

  const mayLand = what === 'gets no answer'
  for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const) {
    for (const [press2, work] of [
      ['with nothing to send', async () => undefined],
      ['of a cooldown', picksCooldown(30)]
    ] as [string, () => Promise<void>][])
      test(`settings: the line of a delete that ${what} ${mayLand ? 'stays at' : 'goes with'} a save of the same form ${press2}, saved by ${by}`, async () => {
        await openOne()
        await deletesIt()
        await answers()
        await work()
        await save()
        await pass(500)
        assert.equal(inWindow() || inFormLine(), mayLand ? says7 : '')
      })

    test(`settings: the line of a delete that ${what} stays at a save of another channel, saved by ${by}`, async () => {
      await openOne()
      await deletesIt()
      await answers()
      await press('channel-cancel')
      await press('channel-open-two')
      await press('channel-cooldown-30')
      assert.equal(inWindow(), says7)
      await save()
      await pass(500)
      assert.deepEqual([inWindow(), inFormLine(), propsAt('group-manage-error')['aria-live']], [says7, '', 'off'])
    })
  }

  test(`settings: the line of a delete that ${what} ${mayLand ? 'stays at' : 'goes with'} a channel added after it`, async () => {
    await openOne()
    await deletesIt()
    await answers()
    await press('channel-cancel')
    await press('manage-channel-add')
    await pass(500)
    assert.equal(inWindow(), mayLand ? says7 : '')
  })

  const refusesTwo = async (save: () => Promise<void>) => {
    await press('channel-open-two')
    await press('channel-cooldown-30')
    lost = COOLDOWN_REFUSED
    await save()
    await pass(500)
    lost = null
  }
  const TWO_REFUSED = '#two cooldown not saved: not allowed'
  for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
    if (mayLand) {
      for (const open of [false, true])
        test(`settings: a delete that ${what} stands behind the refusal of another channel, which is at the top first${open ? ', the deleted channel open again and then closed' : ''}, saved by ${by}`, async () => {
          await openOne()
          await deletesIt(false)
          const waiting = waits.splice(0)
          slow = null
          await refusesTwo(save)
          await press('channel-cancel')
          if (open) await press('channel-open-one')
          waits.push(...waiting)
          const before = open ? [] : spansAt('group-manage-error')
          await answers()
          if (!open) assert.deepEqual(newAt('group-manage-error', before), ['; ', says7])
          if (open) {
            assert.deepEqual([inWindow(), inFormLine()], [TWO_REFUSED, says7])
            await press('channel-cancel')
          }
          assert.deepEqual([inManage(), propsAt('group-manage-error')['aria-live'], stage.shown], [`${TWO_REFUSED}; ${says7}`, open ? 'off' : 'polite', []])
        })

      test(`settings: the refusal of another channel stands behind a delete that ${what} and is at the top first, saved by ${by}`, async () => {
        await openOne()
        await deletesIt(false)
        await answers()
        await refusesTwo(save)
        assert.deepEqual([inWindow(), inFormLine()], [says7, 'channel cooldown not saved: not allowed'])
        await press('channel-cancel')
        assert.deepEqual([inManage(), propsAt('group-manage-error')['aria-live'], stage.shown], [`${says7}; ${TWO_REFUSED}`, 'off', []])
        room = { ...room, channels: room.channels.filter((one) => one.name !== 'one') }
        heard({ what: 'seers' })
        await pass(500)
        assert.deepEqual([has('channel-open-one'), inWindow(), propsAt('group-manage-error')['aria-live']], [false, TWO_REFUSED, 'off'])
      })
    }

  if (mayLand)
    test(`settings: two deletes that get no answer stand one behind the other, and each goes with its channel`, async () => {
      await openOne()
      await deletesIt(false)
      await answers()
      await press('channel-open-two')
      await press('channel-delete')
      lost = [new RegExp(`^DELETE |${GROUP_READ.source}`), answer]
      say('manage-channel-delete-two')
      await pass(12_000)
      lost = null
      assert.deepEqual([inManage(), propsAt('group-manage-error')['aria-live']], [`${says7}; delete #two: no answer here`, 'polite'])
      room = { ...room, channels: room.channels.filter((one) => one.name !== 'one') }
      heard({ what: 'seers' })
      await pass(500)
      assert.equal(inWindow(), 'delete #two: no answer here')
    })

  if (mayLand)
    for (const [first, order] of [['the first', [0, 0]], ['the second', [1, 0]]] as const)
      for (const open of [false, true])
        test(`settings: two deletes that are out together and get no answer stand in the order pressed, ${first} answered first${open ? ', the first channel open again and then closed' : ''}`, async () => {
          await openOne()
          await deletesIt(false)
          await press('channel-open-two')
          await press('channel-delete')
          say('manage-channel-delete-two')
          await settle()
          if (open) await press('channel-open-one')
          slow = null
          lost = [new RegExp(`^DELETE |${GROUP_READ.source}`), answer]
          const both = [says7, 'delete #two: no answer here']
          waits.splice(order[0], 1)[0]!.go()
          await pass(12_000)
          const before = open ? [] : spansAt('group-manage-error')
          waits.splice(order[1], 1)[0]!.go()
          await pass(12_000)
          lost = null
          if (!open) assert.deepEqual(newAt('group-manage-error', before).filter((one) => one !== '; '), [both[order[0] === 0 ? 1 : 0]])
          if (open) await press('channel-cancel')
          assert.equal(inWindow(), both.join('; '))
        })

  for (const open of ['its form open', 'no form open', 'the form of another channel open'])
    test(`settings: the line of a delete that ${what} ends when the channel goes, ${open}`, async () => {
      await openOne()
      await deletesIt()
      await answers()
      if (open !== 'its form open') await press('channel-cancel')
      if (open === 'the form of another channel open') await press('channel-open-two')
      assert.equal(inWindow(), says7)
      room = { ...room, channels: room.channels.filter((one) => one.name !== 'one') }
      heard({ what: 'seers' })
      await pass(500)
      assert.deepEqual([has('channel-open-one'), has('group-manage'), inWindow(), inFormLine()], [false, true, '', ''])
    })
}

test('settings: a list of the form opened again goes out as that form shows it when everyone of the form before cancel breaks', async () => {
  withGreenOne()
  byOther({ roles: ['green'] })
  await openOne()
  await press('channel-seers-everyone')
  slow = /^PUT /
  await submit('channel-name')
  await press('channel-cancel')
  await press('channel-open-one')
  await press('channel-role-red')
  await press('channel-role-blue')
  await submit('channel-name')
  puts.length = 0
  await letsGo(BREAKS)
  const shown = ['red', 'blue'].filter((id) => lit(`role-${id}`)[0])
  await answerAll()
  assert.deepEqual([shown, puts.at(-1)], [['red', 'blue'], 'one/roles ["red","blue"]'])
})

for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
  for (const how of ['in turn', 'at once'])
    for (const [moss, theirs, litAfter] of [
      ['another owner changed the channel meanwhile', ['green'], [false, false, true]],
      ['another owner added a role meanwhile', ['blue', 'green'], [false, true, true]],
      ['nobody changed the channel', null, [false, true, false]]
    ] as [string, string[] | null, boolean[]][])
      test(`settings: a form opened again in which nothing was pressed follows the channel after a deleted role beside a stored one was refused, ${moss}, ${how}, saved by ${by}`, async () => {
        withGreen()
        byOther({ roles: ['blue'] })
        await openOne()
        await press('channel-role-red')
        slow = /^PUT /
        await save()
        await press('channel-cancel')
        await press('channel-open-one')
        deletes('red')
        if (theirs) await elsewhere({ roles: theirs })
        if (how === 'at once') await letsGo(BREAKS)
        await letsGo(ROLE_GONE)
        await answerAll()
        const shows = () => lit('seers-everyone', 'role-blue', 'role-green')
        assert.deepEqual([shows(), keys.save!.dirty, inWindow()], [litAfter, false, NO_SUCH_ROLE])
        puts.length = 0
        type('channel-name', 'news')
        await saveKey()
        await answerAll()
        await pass(1000)
        assert.deepEqual([[...new Set(puts)], shows(), inWindow()], [['one "news"'], litAfter, ''])
      })

test('settings: a role taken off without an answer is still taken off when a later list of the same form is refused and the connection breaks', async () => {
  withGreenOne()
  byOther({ roles: ['red', 'blue'] })
  await openOne()
  await press('channel-role-blue')
  slow = /^PUT /
  await submit('channel-name')
  await letsGo(BREAKS)
  await press('channel-role-green')
  await press('channel-cooldown-60')
  await submit('channel-name')
  await letsGo([/^PUT /, noLink])
  await letsGo(SEERS_REFUSED)
  puts.length = 0
  parts.length = 0
  await letsGo(BREAKS)
  await answerAll()
  assert.deepEqual([puts, parts, lit('role-red', 'role-blue', 'role-green'), inWindow()], [['one/cooldown 60', 'one/roles ["red"]', 'one/cooldown 60'], [{ add: [], remove: ['blue'] }], [true, false, false], SEERS_LINE])
})

for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
  for (const reopens of [true, false])
    for (const moss of [true, false]) {
      const starts = async () => {
        await openOne()
        await savedLate(picksCooldown(15))
        await letsGo(BREAKS)
        if (reopens) {
          await press('channel-cancel')
          await press('channel-open-one')
        }
        await picksCooldown(30)()
      }
      const where = `${reopens ? 'in the form opened again' : 'in the same form'}${moss ? ', after another owner set a newer one' : ''}, saved by ${by}`
      test(`settings: a cooldown that was stored is not sent again when two later connections break, ${where}`, async () => {
        await starts()
        type('channel-name', 'news')
        await save()
        await letsGo([/^PUT /, noLink])
        type('channel-name', 'third')
        await save()
        await letsGo(null)
        await elsewhere({ cooldown: 30 })
        if (moss) await elsewhere({ cooldown: 60 })
        puts.length = 0
        await letsGo(BREAKS)
        await letsGo([/^PUT /, noLink])
        await answerAll()
        assert.deepEqual([puts.filter((put) => put.includes('cooldown')), inWindow()], [[], 'channel name not saved: could not reach the server'])
      })

      if (reopens)
        test(`settings: a cooldown from before cancel does not come back when one of the form opened again was stored and a later one is refused, ${where}`, async () => {
          await starts()
          await save()
          await letsGo([/^PUT /, noLink])
          await picksCooldown(60)()
          type('channel-name', 'news')
          await save()
          await letsGo(null)
          await elsewhere({ cooldown: 30 })
          if (moss) await elsewhere({ cooldown: 5 })
          await letsGo(COOLDOWN_REFUSED)
          puts.length = 0
          await letsGo(BREAKS)
          await answerAll()
          assert.deepEqual([puts.filter((put) => put.includes('cooldown')), lit('cooldown-60'), inWindow()], [[], [true], 'channel cooldown not saved: not allowed'])
        })
    }

test('settings: a cooldown picked again after it was stored and another owner changed it is sent', async () => {
  await openOne()
  await savedLate(picksCooldown(30))
  type('channel-name', 'news')
  await saveKey()
  await letsGo(null)
  await elsewhere({ cooldown: 30 })
  await elsewhere({ cooldown: 60 })
  await picksCooldown(30)()
  await saveKey()
  puts.length = 0
  await letsGo(BREAKS)
  await answerAll()
  assert.deepEqual([[...new Set(puts.filter((put) => put.includes('cooldown')))], lit('cooldown-30'), inWindow()], [['one/cooldown 30'], [true], ''])
})

test('settings: a cooldown of the form opened again goes out, and not the one from before cancel, when a later one is refused and the connection breaks', async () => {
  await openOne()
  await picksCooldown(15)()
  slow = /^PUT /
  await submit('channel-name')
  await press('channel-cancel')
  await press('channel-open-one')
  await press('channel-cooldown-30')
  await submit('channel-name')
  await letsGo(BREAKS)
  await press('channel-cooldown-60')
  type('channel-name', 'news')
  await submit('channel-name')
  await letsGo([/^PUT /, noLink])
  await letsGo(COOLDOWN_REFUSED)
  puts.length = 0
  await letsGo(BREAKS)
  await answerAll()
  assert.deepEqual([puts.filter((put) => put.includes('cooldown')), lit('cooldown-30'), inWindow()], [['one/cooldown 30'], [true], 'channel cooldown not saved: not allowed'])
})

for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const)
  for (const starts of [{}, { hidden: true }] as ByOther[])
    for (const how of ['in turn', 'at once'])
      for (const picks of [false, true])
        test(`settings: a deleted role is ${picks ? 'not told when another one is picked and stored' : 'told once when the other role of the pick is stored'} by a save pressed after it left the form: a channel ${starts.hidden ? 'hidden' : "everyone's"}, ${how}, saved by ${by}`, async () => {
          withGreen()
          byOther(starts)
          await openOne()
          await press('channel-role-red')
          await press('channel-role-blue')
          await picksCooldown(30)()
          slow = /^PUT /
          await save()
          deletes('red')
          await letOne(/\/roles$/, ROLE_GONE)
          assert.deepEqual(lit('role-blue'), [true])
          if (picks) await press('channel-role-green')
          if (picks) await press('channel-role-blue')
          type('channel-name', 'news')
          await save()
          puts.length = 0
          if (how === 'at once') await letsGo(BREAKS)
          await answerAll()
          await pass(1000)
          assert.deepEqual([puts.includes(`one/roles ["${picks ? 'green' : 'blue'}"]`), puts.includes('one "news"'), inWindow()], [true, true, picks ? '' : NO_SUCH_ROLE])
          if (picks) return
          assert.deepEqual([has('channel-name'), lit('role-blue')], [true, [true]])
          await picksCooldown(60)()
          await save()
          await answerAll()
          await pass(1000)
          assert.equal(inWindow(), '')
        })

for (const landed of [true, false]) {
  const how = landed ? 'stored without an answer' : 'lost'
  test(`settings: a role of the form before cancel that was ${how} does not come back when a list of the form opened again was stored and a later one is refused`, async () => {
    withGreenOne()
    await openOne()
    await press('channel-role-red')
    slow = /^PUT /
    await submit('channel-name')
    await letsGo(BREAKS)
    if (landed) await elsewhere({ roles: ['red'] })
    await press('channel-cancel')
    await press('channel-open-one')
    if (lit('role-red')[0]) await press('channel-role-red')
    await press('channel-role-blue')
    await submit('channel-name')
    await letsGo([/^PUT /, noLink])
    await press('channel-role-green')
    await press('channel-cooldown-30')
    await submit('channel-name')
    await letsGo(null)
    await elsewhere({ roles: ['blue'] })
    await letsGo(SEERS_REFUSED)
    puts.length = 0
    await letsGo(BREAKS)
    await letsGo([/roles$/, NOTHING_WRITTEN])
    await answerAll()
    assert.deepEqual([puts.filter((put) => put.includes('/roles')), lit('role-red', 'role-blue', 'role-green'), inWindow()], [[], [false, true, true], SEERS_LINE])
  })

  test(`settings: a list that was stored is not sent again when two later connections break, the role before it ${how}`, async () => {
    await openOne()
    await press('channel-role-red')
    slow = /^PUT /
    await submit('channel-name')
    await letsGo(BREAKS)
    if (landed) await elsewhere({ roles: ['red'] })
    await press('channel-role-red')
    await press('channel-role-blue')
    await press('channel-cooldown-30')
    await submit('channel-name')
    await letsGo([/^PUT /, noLink])
    type('channel-name', 'news')
    await submit('channel-name')
    await letsGo(null)
    await elsewhere({ roles: ['blue'] })
    puts.length = 0
    await letsGo(BREAKS)
    await letsGo([/^PUT /, noLink])
    await answerAll()
    assert.deepEqual([puts.filter((put) => put.includes('/roles')), lit('role-red', 'role-blue'), inWindow()], [[], [false, true], 'channel cooldown and name not saved: could not reach the server'])
  })
}

for (const how of ['in turn', 'at once'])
  for (const leaves of ['cancel', 'closing settings'])
    for (const [what, change, name] of [
      ['name', async () => type('channel-name', 'solo'), 'solo'],
      ['cooldown', () => press('channel-cooldown-15'), 'one']
    ] as const)
      test(`a question she never saw is told after ${leaves} once the ${what} beside it is through, ${how}`, async () => {
        byOther({ hidden: true })
        await openOne()
        await press('channel-role-red')
        await saveLost('roles', NO_ANSWER[0]![1])
        await press('channel-role-red')
        await change()
        slow = /^PUT /
        puts.length = 0
        await submit('channel-name')
        assert.doesNotMatch(inWindow(), /pick everyone or a role/)
        if (leaves === 'cancel') await press('channel-cancel')
        else await shut()
        if (how === 'at once') breaksOnce()
        await answerAll()
        assert.deepEqual(rolePuts(), [])
        if (leaves === 'cancel') assert.deepEqual([has('channel-name'), inWindow(), stage.shown], [false, `#${name} visibility not saved: pick everyone or a role`, []])
        else assert.deepEqual(stage.shown, ['group-action-error: not saved: pick everyone or a role'])
      })

test('everyone saved, cancelled and not sent again over a hiding is told, with the channel named', async () => {
  byOther({ roles: ['red'] })
  await openOne()
  await press('channel-role-red')
  puts.length = 0
  slow = /^PUT /
  await submit('channel-name')
  await press('channel-cancel')
  await elsewhere({ roles: [], hidden: true })
  breaksOnce()
  await answerAll()
  assert.deepEqual([puts, has('channel-name'), inWindow()], [['one/roles []'], false, '#one visibility not saved: pick everyone or a role'])
})

for (const how of ['in turn', 'at once'])
  for (const opens of ["everyone's", 'hidden'])
    for (const up of [false, true])
      test(`her own everyone stored while a name is out ends the question of a channel that was ${opens}${up ? ', also when settings had asked' : ''}, and the form closes, ${how}`, async () => {
        if (opens === 'hidden') byOther({ hidden: true })
        await openOne()
        if (opens !== 'hidden') await elsewhere({ roles: [], hidden: true })
        await press('channel-seers-everyone')
        await saveLost('roles', NO_ANSWER[0]![1])
        await press('channel-role-red')
        await press('channel-role-red')
        if (up) {
          await submit('channel-name')
          await pass(600)
        }
        puts.length = 0
        slow = /^PUT /
        await nameAndSave('solo')
        await elsewhere({ roles: [], hidden: false })
        if (how === 'at once') breaksOnce()
        await answerAll()
        await pass(600)
        assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [[], false, ''])
      })

for (const saves of ['the keys', 'the button'])
  test(`a question of a cancelled form stays in the line when the form opened again is saved by ${saves}`, async () => {
    byOther({ hidden: true })
    await openOne()
    slow = /^PUT /
    await press('channel-seers-everyone')
    await submit('channel-name')
    await press('channel-role-red')
    await press('channel-role-red')
    await submit('channel-name')
    await press('channel-cancel')
    await press('channel-open-one')
    type('channel-name', 'news')
    await (saves === 'the keys' ? saveKey() : submit('channel-name'))
    await answerAll()
    assert.deepEqual([puts, has('channel-name')], [['one/roles []', 'one "news"'], saves === 'the keys'])
    assert.equal(inWindow(), `${saves === 'the keys' ? 'channel' : '#news'} visibility not saved: pick everyone or a role`)
  })

const redTakenBack = async () => {
  byOther({ hidden: true })
  await openOne()
  await press('channel-seers-everyone')
  await saveKey()
  await press('channel-role-red')
  await saveLost('roles', NO_ANSWER[0]![1])
  await press('channel-role-red')
}
for (const how of ['in turn', 'at once'])
  for (const [when, starts] of [['first ask', redTakenBack], ['ask already', () => askedOverEveryone()]] as const)
    test(`a press on save right after a slow save told the question is the answer, when settings ${when}, ${how}`, async () => {
      await starts()
      slow = /^PUT /
      await nameAndSave('solo')
      await pass(700)
      await endsAtOnceOr(how)
      assert.match(inWindow(), /pick everyone or a role$/)
      await pass(200)
      puts.length = 0
      await submit('channel-name')
      await pass(20)
      assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [['solo/roles []'], false, ''])
    })

for (const [what, starts] of [
  ['saved before cancel and not answered', async () => {
    await press('channel-role-red')
    await saveLost('roles', NO_ANSWER[0]![1])
    slow = /^PUT /
    await press('channel-cooldown-15')
    await submit('channel-name')
  }],
  ['that waits behind a cooldown from before cancel', async () => {
    slow = /^PUT /
    await press('channel-cooldown-15')
    await submit('channel-name')
    await press('channel-role-red')
    await submit('channel-name')
  }]
] as const)
  for (const since of [30, 600])
    test(`a ${since > 500 ? 'press half a second later answers' : 'second click of a double click does not answer'} the first question of a save sent at once, told with red lit for a role ${what}`, async () => {
      byOther({ hidden: true })
      await openOne()
      await starts()
      await press('channel-cancel')
      await press('channel-open-one')
      await press('channel-role-red')
      await nameAndSave('solo')
      await endsAtOnceOr('at once')
      assert.deepEqual([lit('role-red'), propsAt('channel-cooldown-15')['aria-pressed'], inWindow()], [[true], true, 'channel visibility not saved: pick everyone or a role'])
      await pass(since)
      puts.length = 0
      await submit('channel-name')
      await pass(50)
      assert.deepEqual([puts, has('channel-name')], [[], since < 500])
    })

const GONE: [string, () => void][] = [
  ['the channels tab goes with the power', () => {
    room = { ...room, perms: { ...room.perms, channels: false }, channels: room.channels.map((one) => ({ ...one, can_edit: false, can_delete: false })) } as never
  }],
  ['the hidden channel leaves the room with the power', () => {
    room = { ...room, perms: { ...room.perms, channels: false }, channels: room.channels.filter((one) => one.name !== 'one').map((one) => ({ ...one, can_edit: true, can_delete: true })) } as never
  }]
]
const EDIT_GONE: [string, () => void] = ['the edit of that channel goes while the section stays', () => {
  room = { ...room, perms: { ...room.perms, channels: false }, channels: room.channels.map((one) => ({ ...one, can_edit: one.name !== 'one', can_delete: one.name !== 'one' })) } as never
}]
for (const [how, goes] of [GONE[0]!, EDIT_GONE])
  for (const first of ['one read', 'an earlier read'])
    for (const [what, pick, answer] of [['role', 'role-red', { roles: ['red'] }], ['everyone', 'seers-everyone', { roles: [] }]] as [string, string, ByOther][])
      test(`nothing is told when ${how} and ${first} puts her unsaved answer on the channel: ${what}`, async () => {
        await askedOverEveryone()
        await press('channel-role-red')
        if (what === 'everyone') await press(`channel-${pick}`)
        byOther({ ...answer, hidden: false })
        if (first !== 'one read') await elsewhere({})
        goes()
        heard({ what: 'seers' })
        await pass(1000)
        assert.deepEqual([stage.shown, inWindow()], [[], ''])
      })
for (const [how, goes] of [GONE[0]!, EDIT_GONE])
  test(`the question is told as not allowed when ${how} and another owner kept the channel to a role that is not her unsaved answer`, async () => {
    await askedOverEveryone()
    await press('channel-role-red')
    byOther({ roles: ['green'], hidden: false })
    goes()
    heard({ what: 'seers' })
    await pass(1000)
    assert.match(JSON.stringify([stage.shown, inWindow()]), /not allowed/)
  })

const QUESTION_ANSWERS = [['pressing save once more', async () => {}], ['everyone', () => press('channel-seers-everyone')]] as const
const seenAt = (save_seq: number) => {
  room = { ...room, channels: room.channels.map((one) => ({ ...one, save_seq })) }
}
for (const [answer, gives] of QUESTION_ANSWERS)
  test(`the question answered by ${answer} carries the number the page had when it asked, and another owner's role nobody heard stays`, async () => {
    seenAt(7)
    await askedOverEveryone()
    turns.length = 0
    await gives()
    await saveLost('roles', () => {
      byOther({ roles: ['blue'], hidden: false })
      return says(409, { error: 'changed somewhere else', code: 'save_left' })
    })
    await pass(1000)
    assert.deepEqual([puts, turns.map((turn) => (turn as { seen?: number }).seen)], [['one/roles []'], [7]])
    assert.deepEqual([has('channel-name'), inWindow(), lit('seers-everyone', 'role-blue')], [true, 'channel visibility not saved: changed somewhere else', [false, true]])
  })

for (const [when, heardFirst, seen] of [
  ['before', false, 7],
  ['after', true, 9]
] as const)
  test(`everyone pressed ${when} the page hears another owner's role carries the number ${heardFirst ? 'of that role' : 'from before it'}`, async () => {
    seenAt(7)
    await askedOverEveryone()
    turns.length = 0
    if (!heardFirst) await press('channel-seers-everyone')
    seenAt(9)
    await elsewhere({ roles: ['blue'], hidden: false })
    if (heardFirst) await press('channel-seers-everyone')
    await submit('channel-name')
    assert.deepEqual([puts, [...new Set(turns.map((turn) => (turn as { seen?: number }).seen))]], [['one/roles []'], [seen]])
  })

for (const [answer, gives] of QUESTION_ANSWERS)
  for (const page of ['kept to another owner', 'open to everyone'])
    for (const how of ['in turn', 'at once'])
      for (const [what, saves, sent] of [
        ['name', () => nameAndSave('solo'), 'one "solo"'],
        ['cooldown', () => pickAndSave('channel-cooldown-15'), 'one/cooldown 15']
      ] as const)
        test(`the question answered by ${answer} and left without an answer, the page ${page}: a ${what} saved ${how} sends only the ${what}, and the next save the answer`, async () => {
          await askedOverEveryone()
          await gives()
          await saveLost('roles', NO_ANSWER[0]![1])
          const why = inWindow()
          await elsewhere({ roles: page === 'open to everyone' ? [] : ['blue'], hidden: false })
          puts.length = 0
          if (how === 'at once') slow = /^PUT /
          await saves()
          if (how === 'at once') {
            breaksOnce()
            await answerAll()
            slow = null
          }
          await pass(1000)
          assert.deepEqual([[...new Set(puts)], has('channel-name'), inWindow(), lit('seers-everyone', 'role-blue')], [[sent], true, why, [true, false]])
          puts.length = 0
          await submit('channel-name')
          assert.deepEqual([puts.length, rolePuts().length, has('channel-name')], [1, 1, false])
        })

for (const [answer, gives] of QUESTION_ANSWERS)
  test(`a name saved behind the question's answer by ${answer} goes out alone when that answer is lost, and the answer goes again with the next save after a break`, async () => {
    await askedOverEveryone()
    await gives()
    slow = /^PUT /
    await submit('channel-name')
    await nameAndSave('solo')
    lost = [/roles$/, () => says(503, { error: 'broke' })]
    await answerAll()
    lost = null
    await pass(1000)
    const why = inWindow()
    assert.deepEqual([puts, has('channel-name'), lit('seers-everyone')], [['one/roles []', 'one "solo"'], true, [true]])
    assert.match(why, /^channel visibility not saved: ./)
    puts.length = 0
    slow = /^PUT /
    await submit('channel-name')
    breaksOnce()
    await answerAll()
    assert.deepEqual([rolePuts().length, has('channel-name')], [2, false])
  })

test('settings: a role taken off and ticked again is sent when both saves were lost, another owner opened the channel and then gave it a role', async () => {
  withThree({ roles: ['green'] })
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-role-green')
  await pickAndSave('channel-role-green')
  lost = [/roles$/, noLink]
  for (let i = 0; i < 4; i += 1) {
    for (const { go } of waits.splice(0)) go()
    await pass(300)
  }
  lost = null
  slow = null
  await pass(1000)
  await elsewhere({ roles: [] })
  await elsewhere({ roles: ['blue'] })
  assert.deepEqual([has('channel-name'), lit('role-green')], [true, [true]])
  puts.length = 0
  parts.length = 0
  await submit('channel-name')
  await pass(1000)
  assert.deepEqual([rolePuts(), parts.at(-1)], [['one/roles ["green","blue"]'], { add: ['green'], remove: [] }])
})

test("settings: everyone given as the answer to a question kept from before cancel carries the number the page had when it asked, and goes again as the whole list over another owner's role", async () => {
  byOther({ hidden: true })
  seenAt(7)
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-role-red')
  await pickAndSave('channel-role-red')
  await press('channel-cancel')
  await press('channel-open-one')
  await nameAndSave('news')
  breaksOnce()
  await answerAll()
  slow = null
  assert.match(inWindow(), /pick everyone or a role$/)
  await pass(600)
  await press('channel-seers-everyone')
  seenAt(9)
  await elsewhere({ roles: ['blue'], hidden: false })
  puts.length = 0
  parts.length = 0
  turns.length = 0
  slow = /\/roles$/
  await submit('channel-name')
  lost = [/\/roles$/, () => {
    lost = [/\/roles$/, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
    return noLink()
  }]
  await answerAll()
  lost = null
  await pass(1000)
  const seen = (turns as { seen?: number }[]).map((turn) => turn.seen)
  assert.deepEqual([rolePuts(), parts.flatMap((part) => part ?? []), seen[0]], [['one/roles []', 'one/roles []'], [], 7])
  assert.deepEqual([has('channel-name'), inWindow(), lit('seers-everyone', 'role-blue')], [true, 'channel visibility not saved: changed somewhere else', [false, true]])
})

const LOSSES = [
  ['the connection breaks', null],
  ['the answer is a 503', () => says(503, { error: 'broke' })],
  ['the answer never comes', NO_ANSWER[1]![1]]
] as const
const losesEveryone = async (how: (typeof LOSSES)[number][1]) => {
  lost = [/roles$/, how ?? (() => {
    lost = [/roles$/, NO_ANSWER[0]![1]]
    return noLink()
  })]
  await answerAll()
  lost = null
  await pass(1000)
}
const STARTS = [['hidden', { hidden: true }], ['kept to a role', { roles: ['red'] }]] as const
const ALL_OPEN = { roles: [], hidden: false }

for (const [channel, starts] of STARTS)
  for (const [loss, how] of LOSSES) {
    for (const his of ['before the loss', 'after it'])
      for (const again of ['before the page hears the first', 'after the loss'])
        for (const ends of ['a name', 'a bare save'])
          if (his === 'after it' || again === 'before the page hears the first')
            test(`everyone pressed twice in a channel that was ${channel}, the second time ${again}, leaves another owner's role heard ${his} alone with ${ends}, when ${loss}`, async () => {
              byOther(starts as unknown as ByOther)
              await openOne()
              slow = /^PUT /
              await press('channel-seers-everyone')
              await saveKey()
              if (again === 'before the page hears the first') await press('channel-seers-everyone')
              await elsewhere(ALL_OPEN)
              if (his === 'before the loss') await elsewhere({ roles: ['blue'] })
              await losesEveryone(how)
              if (again === 'after the loss') await press('channel-seers-everyone')
              if (his === 'after it') await elsewhere({ roles: ['blue'] })
              assert.deepEqual(lit('seers-everyone', 'role-blue'), [false, true])
              puts.length = 0
              if (ends === 'a name') await nameAndSave('news')
              else await submit('channel-name')
              await pass(500)
              assert.deepEqual([puts, has('channel-name')], [ends === 'a name' ? ['one "news"'] : [], false])
            })

    test(`everyone pressed once more after it was heard and lost is sent when another owner's role came first, in a channel that was ${channel}, when ${loss}`, async () => {
      byOther(starts as unknown as ByOther)
      await openOne()
      slow = /^PUT /
      await press('channel-seers-everyone')
      await saveKey()
      await elsewhere(ALL_OPEN)
      await losesEveryone(how)
      await elsewhere({ roles: ['blue'] })
      puts.length = 0
      await pickAndSave('channel-seers-everyone')
      assert.deepEqual([puts, has('channel-name')], [['one/roles []'], false])
    })

    test(`a role pressed back and everyone again is sent over the role another owner gave meanwhile, in a channel that was ${channel}, when ${loss}`, async () => {
      byOther(starts as unknown as ByOther)
      await openOne()
      slow = /^PUT /
      await press('channel-seers-everyone')
      await saveKey()
      await press('channel-role-red')
      await elsewhere(ALL_OPEN)
      await elsewhere({ roles: ['blue'] })
      await losesEveryone(how)
      await press('channel-seers-everyone')
      puts.length = 0
      await submit('channel-name')
      assert.deepEqual([puts, has('channel-name')], [['one/roles []'], false])
    })

    test(`everyone heard and lost leaves a channel another owner hides again without a question, in a channel that was ${channel}, when ${loss}`, async () => {
      byOther(starts as unknown as ByOther)
      await openOne()
      slow = /^PUT /
      await press('channel-seers-everyone')
      await saveKey()
      await elsewhere(ALL_OPEN)
      await losesEveryone(how)
      puts.length = 0
      await press('channel-seers-everyone')
      await submit('channel-name')
      if (!has('channel-name')) await press('channel-open-one')
      await elsewhere({ roles: [], hidden: true })
      await nameAndSave('news')
      assert.deepEqual([puts, has('channel-name'), inWindow().includes('pick everyone')], [['one "news"'], false, false])
    })

    test(`a role in doubt and then everyone in a channel that was ${channel}: a name after it is lost goes out alone over another owner's role, when ${loss}`, async () => {
      byOther(starts as unknown as ByOther)
      await openOne()
      await press(channel === 'hidden' ? 'channel-role-red' : 'channel-role-blue')
      await saveLost('roles', () => says(503, { error: 'broke' }))
      slow = /^PUT /
      await press('channel-seers-everyone')
      await saveKey()
      await elsewhere(ALL_OPEN)
      await elsewhere({ roles: ['blue'] })
      await losesEveryone(how)
      puts.length = 0
      await nameAndSave('news')
      await pass(500)
      assert.deepEqual([puts, has('channel-name')], [['one "news"'], true])
      puts.length = 0
      await submit('channel-name')
      assert.deepEqual([rolePuts(), has('channel-name')], [['news/roles []'], false])
    })
  }

for (const [channel, starts] of STARTS)
  test(`everyone pressed after another owner's role was heard is sent when her first everyone is answered late, in a channel that was ${channel}`, async () => {
    byOther(starts as unknown as ByOther)
    seenAt(7)
    await openOne()
    slow = /^PUT /
    await pickAndSave('channel-seers-everyone')
    seenAt(8)
    await elsewhere(ALL_OPEN)
    seenAt(9)
    await elsewhere({ roles: ['blue'] })
    await press('channel-role-red')
    await press('channel-seers-everyone')
    await nameAndSave('news')
    lost = [/roles$/, () => {
      lost = null
      return says(200, { roles: [], hidden: false, seq: 8 })
    }]
    await answerAll()
    assert.deepEqual([rolePuts(), has('channel-name')], [['one/roles []', 'one/roles []'], false])
  })

const repeatHeardAndLost = async (starts: object, older: boolean) => {
  byOther(starts as ByOther)
  await openOne()
  await press('channel-seers-everyone')
  if (older) {
    lost = [/roles$/, () => says(503, { error: 'broke' })]
    await saveKey()
    lost = null
    await pass(1000)
  }
  slow = /^PUT /
  await saveKey()
  if (!older) {
    breaksOnce()
    slow = null
    for (const { go } of waits.splice(0)) go()
    slow = /^PUT /
    await pass(300)
  }
  assert.equal(waits.length, 1)
  await elsewhere(ALL_OPEN)
  await losesEveryone(() => says(503, { error: 'broke' }))
  puts.length = 0
}
for (const [channel, starts] of STARTS)
  for (const older of [false, true]) {
    const when = older ? 'an older save of everyone was lost too' : 'it was sent again after a break'
    test(`everyone heard and lost asks nothing and holds no name once another owner hides the channel, in a channel that was ${channel}, when ${when}`, async () => {
      await repeatHeardAndLost(starts, older)
      await elsewhere({ roles: [], hidden: true })
      await nameAndSave('news')
      await pass(500)
      assert.deepEqual([puts, has('channel-name'), inWindow().includes('pick everyone')], [['one "news"'], false, false])
    })

    for (const ends of ['a name', 'a bare save'])
      test(`everyone heard and lost and pressed once more leaves another owner's role alone with ${ends}, in a channel that was ${channel}, when ${when}`, async () => {
        await repeatHeardAndLost(starts, older)
        await press('channel-seers-everyone')
        await elsewhere({ roles: ['blue'] })
        assert.deepEqual(lit('seers-everyone', 'role-blue'), [false, true])
        if (ends === 'a name') await nameAndSave('news')
        else await submit('channel-name')
        await pass(500)
        assert.deepEqual([puts, has('channel-name')], [ends === 'a name' ? ['one "news"'] : [], false])
      })
  }

for (const back of ['red', 'green'])
  test(`${back} pressed over an everyone still out is sent beside another owner's role when an older save of a role is in doubt`, async () => {
    withThree({ roles: ['red'] })
    await openOne()
    await press('channel-role-green')
    await saveLost('roles', () => says(503, { error: 'broke' }))
    slow = /^PUT /
    await pickAndSave('channel-seers-everyone')
    await press(`channel-role-${back}`)
    await elsewhere(ALL_OPEN)
    await elsewhere({ roles: ['blue'] })
    await losesEveryone(() => says(503, { error: 'broke' }))
    await submit('channel-name')
    assert.deepEqual([parts.at(-1)!.add, parts.at(-1)!.remove.includes('blue'), has('channel-name')], [[back], false, false])
  })

test('everyone saved behind a role is still wanted when the save sent at once is heard and lost and that role arrives late', async () => {
  byOther({ roles: ['blue'] })
  await openOne()
  slow = /^PUT /
  await pickAndSave('channel-role-red')
  await pickAndSave('channel-seers-everyone')
  const held = waits.length
  breaksOnce()
  slow = null
  for (const { go } of waits.splice(0, held)) go()
  slow = /^PUT /
  await pass(300)
  await elsewhere(ALL_OPEN)
  lost = [/^PUT /, noLink]
  await answerAll()
  lost = null
  await elsewhere({ roles: ['red', 'blue'] })
  assert.deepEqual([has('channel-name'), lit('seers-everyone')], [true, [true]])
  puts.length = 0
  await submit('channel-name')
  assert.deepEqual([rolePuts(), has('channel-name')], [['one/roles []'], false])
})

test('a form with nothing picked closes after a name stored without the power, when another owner hides the channel meanwhile', async () => {
  withThree({})
  await openOne()
  await press('channel-role-green')
  await press('channel-role-green')
  await mayOrder(false)
  slow = /^PUT /
  await nameAndSave('news')
  await elsewhere({ roles: [], hidden: true })
  await answerAll()
  await mayOrder(true)
  await pass(500)
  assert.deepEqual([rolePuts(), has('channel-name') && keys.save!.dirty], [[], false])
})

for (const [channel, starts] of STARTS)
  for (const loss of ['is stored', 'gets no answer'])
    test(`everyone pressed over a role still out is sent when an everyone before it was heard and lost, in a channel that was ${channel}, when that role ${loss}`, async () => {
      byOther(starts as unknown as ByOther)
      await openOne()
      slow = /^PUT /
      await press('channel-seers-everyone')
      await saveKey()
      await elsewhere(ALL_OPEN)
      await losesEveryone(() => says(503, { error: 'broke' }))
      slow = /^PUT /
      await press('channel-role-blue')
      await saveKey()
      await press('channel-seers-everyone')
      if (loss === 'is stored') await answerAll()
      else await losesEveryone(() => says(503, { error: 'broke' }))
      if (loss !== 'is stored') await elsewhere({ roles: ['blue'] })
      assert.deepEqual([has('channel-name'), lit('seers-everyone')], [true, [true]])
      puts.length = 0
      await submit('channel-name')
      await pass(500)
      assert.deepEqual([rolePuts(), has('channel-name')], [['one/roles []'], false])
    })


const twoWait = async () => {
  room = { ...room, roles: [...room.roles, role('gold')] }
  withThree({ roles: ['blue', 'red', 'gold'] })
  await openOne()
  for (const id of ['blue', 'red']) await press(`channel-role-${id}`)
  await elsewhere({ roles: ['blue', 'red', 'green'] })
  slow = /^PUT /
  await saveKey()
  for (const id of ['blue', 'red']) await press(`channel-role-${id}`)
  await saveKey()
  breaksOnce()
  await answerAll()
  await elsewhere({ roles: ['green'] })
  assert.deepEqual([lit('role-red', 'role-blue', 'role-green', 'role-gold'), keys.save!.dirty], [[true, true, true, false], true])
  puts.length = 0
  parts.length = 0
}

for (const by of ['the keys', 'the button']) {
  const isClosed = by === 'the button'
  for (const gone of ['with the power', 'while the power is gone'])
    for (const first of ['nothing else', 'a name saved before', 'a cooldown saved before', 'one more role ticked'])
      test(`two roles wait and one is deleted ${gone}: with the power the other goes out alone and the deleted one is told as no such role, ${first}, by ${by}`, async () => {
        const save = by === 'the keys' ? saveKey : () => submit('channel-name')
        await twoWait()
        if (gone === 'while the power is gone') await mayOrder(false)
        await roleDeleted('blue')
        await mayOrder(true)
        if (first.includes('before')) {
          if (first === 'a name saved before') type('channel-name', 'news')
          else await press('channel-cooldown-15')
          await save()
          await pass(1000)
          assert.deepEqual([puts, has('channel-name'), lit('role-red')], [[first === 'a name saved before' ? 'one "news"' : 'one/cooldown 15'], true, [true]])
          puts.length = 0
          parts.length = 0
        }
        const more = first === 'one more role ticked' ? ['gold'] : []
        for (const id of more) await press(`channel-role-${id}`)
        await save()
        await pass(1000)
        const name = first === 'a name saved before' ? 'news' : 'one'
        assert.deepEqual([rolePuts().map((ask) => [ask.split('/')[0], ask.includes('"blue"')]), parts.map(({ add, remove }) => [[...add].sort(), remove]), inWindow()], [[[name, false]], [[[...more, 'red'], []]], isClosed ? `#${name} visibility not saved: no such role` : 'channel visibility not saved: no such role'])
        assert.equal(has('channel-name'), !isClosed)
        if (!isClosed) assert.deepEqual([lit('role-red'), keys.save!.dirty], [[true], false])
      })

  for (const how of ['sent once more after a break', 'left without an answer'])
    test(`two roles wait and one is deleted: a save of the other that is ${how} ${how.startsWith('sent') && isClosed ? 'closes the form' : 'leaves the form open'}, saved by ${by}`, async () => {
      await twoWait()
      await roleDeleted('blue')
      if (how.startsWith('sent')) breaksOnce()
      else lost = [/^PUT /, () => says(503, { error: 'broke' })]
      if (by === 'the keys') await saveKey()
      else await submit('channel-name')
      await pass(1000)
      lost = null
      const closes = how.startsWith('sent') && isClosed
      const line = how.startsWith('sent') ? 'visibility not saved: no such role' : 'visibility not saved: broke'
      assert.deepEqual([rolePuts().some((ask) => ask.includes('"blue"')), has('channel-name'), inWindow()], [false, !closes, `${closes ? '#one' : 'channel'} ${line}`])
      if (!closes) assert.deepEqual([lit('role-red'), keys.save!.dirty], [[true], !how.startsWith('sent')])
    })
}


for (const by of ['the keys', 'the button'])
  for (const how of ['in turn', 'at once after a break'])
    test(`a second name behind a deleted waiting role ${by === 'the button' ? 'closes the form' : 'leaves the form open and clean'} when it is sent ${how}, saved by ${by}`, async () => {
      const save = by === 'the keys' ? saveKey : () => submit('channel-name')
      await roleWaits()
      await mayOrder(false)
      await roleDeleted('blue')
      slow = /^PUT /
      type('channel-name', 'news')
      await save()
      type('channel-name', 'second')
      await save()
      for (const { go } of waits.splice(0)) go()
      await pass(1000)
      if (how !== 'in turn') breaksOnce()
      await answerAll()
      await answerAll()
      assert.deepEqual(puts, ['one "news"', 'news "second"', ...(how === 'in turn' ? [] : ['news "second"'])])
      const isClosed = by === 'the button'
      assert.deepEqual([has('channel-name'), inWindow()], [!isClosed, `${isClosed ? '#second' : 'channel'} visibility not saved: no such role`])
      if (!isClosed) assert.equal(keys.save!.dirty, false)
    })


for (const by of ['the keys', 'the button']) {
  const save = by === 'the keys' ? saveKey : () => submit('channel-name')
  for (const mine of [['red'], ['red', 'blue']])
    for (const gone of ['red', 'blue', 'green']) {
      const isSpent = mine.includes(gone)
      test(`a whole list of ${mine.join(' and ')} in doubt ${isSpent ? 'can no longer land' : 'can still land'} once ${gone} is deleted, so everyone pressed after it ${isSpent ? 'is nothing to save' : 'is sent'}, saved by ${by}`, async () => {
        withThree({ roles: ['red'] })
        await openOne()
        await press('channel-seers-everyone')
        slow = /^PUT /
        await saveKey()
        for (const id of mine) await press(`channel-role-${id}`)
        await saveKey()
        breaksOnce()
        for (const { go } of waits.splice(0)) go()
        await pass(300)
        lost = [/^PUT /, noLink]
        await answerAll()
        lost = null
        slow = null
        assert.deepEqual([puts, parts], [['one/roles []', `one/roles ${JSON.stringify(mine)}`], []])
        await mayOrder(false)
        await roleDeleted(gone)
        type('channel-name', 'news')
        await saveKey()
        await pass(1000)
        await pageNamed('news', [])
        await mayOrder(true)
        await press('channel-seers-everyone')
        assert.deepEqual([lit('seers-everyone'), keys.save!.dirty], [[true], !isSpent])
        puts.length = 0
        parts.length = 0
        await save()
        await pass(1000)
        assert.deepEqual([puts, parts], isSpent ? [[], []] : [['news/roles []'], [undefined]])
        assert.deepEqual([has('channel-name'), has('channel-name') && keys.save!.dirty], [by === 'the keys', false])
      })
    }
}


const UNSAVED_PICKS: [string, () => Promise<unknown>, boolean][] = [
  ['settings ask who sees it', () => askedOverEveryone(), true],
  ['a role waits', () => roleWaits(), true],
  ['a saved role got no answer', async () => {
    await openOne()
    await press('channel-role-red')
    await saveLost('roles', noLink)
  }, true],
  ['a role that waited is on the channel again', async () => {
    await roleWaits()
    await elsewhere({ roles: ['green', 'blue'] })
  }, false],
  ['a role was lit and never saved', async () => {
    await openOne()
    await press('channel-role-red')
  }, false]
]
for (const [how, goes] of GONE)
  for (const [what, starts, isTold] of UNSAVED_PICKS)
    test(`${isTold ? 'a notice names the channel' : 'nothing is told'} when ${how} while ${what}`, async () => {
      await starts()
      goes()
      heard({ what: 'seers' })
      await pass(1000)
      assert.equal(has('channel-name'), false)
      assert.deepEqual([stage.shown, isTold ? whats.at(-1) : null], isTold ? [['group-action-error: not saved: not allowed'], '#one visibility'] : [[], null])
    })

for (const [how, goes] of GONE) {
  const ends = async () => {
    goes()
    heard({ what: 'seers' })
    await pass(1000)
  }
  test(`nothing is told when ${how} after the question was answered and the answer stored`, async () => {
    await askedOverEveryone()
    await press('channel-role-red')
    await saveKey()
    await pass(1000)
    assert.deepEqual([rolePuts(), inWindow(), keys.save!.dirty], [['one/roles ["red"]'], '', false])
    await ends()
    assert.deepEqual(stage.shown, [])
  })
  test(`nothing is told when ${how} after another owner answered the question`, async () => {
    await askedOverEveryone()
    await elsewhere({ roles: ['blue'], hidden: false })
    await ends()
    assert.deepEqual(stage.shown, [])
  })
}

for (const [what, starts, stored] of [
  ['a saved role got no answer', async () => {
    await openOne()
    await press('channel-role-red')
    await saveLost('roles', noLink)
  }, ['red']],
  ['a role waits', roleWaits, ['green', 'blue']]
] as [string, () => Promise<void>, string[]][])
  test(`nothing is told when one read brings her role on the channel and the loss of the power while ${what}`, async () => {
    await starts()
    byOther({ roles: stored })
    GONE[0]![1]()
    heard({ what: 'seers' })
    await pass(1000)
    assert.deepEqual([has('channel-name'), stage.shown], [false, []])
  })

for (const kept of [[], ['red']])
  test(`the notice names the channel of the list that waits when the hidden channel leaves the room with the power and ${kept.length > 0 ? 'a channel kept to the same role' : 'another channel'} is open by then`, async () => {
    if (kept.length > 0) room = { ...room, roles: room.roles.map((one) => (one.id === 'red' ? { ...one, channels: ['two'] } : one)) } as never
    await openOne()
    slow = /^PUT /
    await nameAndSave('news')
    await press('channel-role-red')
    await submit('channel-name')
    await press('channel-cancel')
    await press('channel-open-two')
    GONE[1]![1]()
    heard({ what: 'seers' })
    await pass(1000)
    await answerAll()
    assert.deepEqual([rolePuts(), stage.shown, whats.at(-1)], [[], ['group-action-error: not saved: not allowed'], '#one visibility'])
  })

for (const [how, goes] of GONE) {
  const isGone = async () => {
    goes()
    heard({ what: 'seers' })
    await pass(1000)
  }

  test(`one notice names the channel when ${how} while a name saved beside a waiting role is out`, async () => {
    await roleWaits()
    slow = /^PUT /
    await nameAndSave('news')
    await isGone()
    assert.deepEqual([stage.shown, whats.at(-1)], [['group-action-error: not saved: not allowed'], '#one visibility'])
    await answerAll()
    assert.deepEqual([puts, inWindow(), stage.shown.length], [['one "news"'], '', 1])
  })

  test(`a list told when ${how} is not told again with the cooldown beside it`, async () => {
    await openOne()
    await press('channel-role-red')
    await saveLost('roles', noLink)
    slow = /cooldown/
    await press('channel-cooldown-15')
    lost = [/roles$/, () => says(403, { error: 'not allowed' })]
    await submit('channel-name')
    await pass(50)
    await isGone()
    const first = whats.at(-1)
    lost = [/cooldown/, () => says(403, { error: 'not allowed' })]
    await answerAll()
    lost = null
    notice.close?.()
    await settle()
    assert.deepEqual([first, whats.at(-1)], ['#one visibility', '#one cooldown'])
  })

  for (const [ends, answer, why] of [
    ['stored', null, null],
    ['refused', () => says(403, { error: 'not allowed' }), 'not allowed'],
    ['lost', noLink, 'could not reach the server']
  ] as const)
    test(`a list on its way when ${how} is told by its own end, ${ends}`, async () => {
      await openOne()
      slow = /^PUT /
      await press('channel-role-red')
      await submit('channel-name')
      await isGone()
      assert.deepEqual(stage.shown, [])
      lost = answer && [/roles$/, answer]
      await answerAll()
      await pass(1000)
      lost = null
      const says = ends === 'lost' && how.startsWith('the hidden') ? 'not allowed' : why
      assert.deepEqual([inWindow(), stage.shown], ['', why === null ? [] : [`group-action-error: not saved: ${says}`]])
      if (why !== null) assert.equal(whats.at(-1), '#one visibility')
    })
}

const shownOverHidden = async () => {
  await askedOverHidden()
  await submit('channel-name')
  assert.match(inWindow(), /pick everyone or a role$/)
  await pass(600)
  puts.length = 0
}

for (const how of ['in turn', 'at once'])
  for (const [from, asks] of [["everyone's", () => askedOverEveryone()], ['hidden', shownOverHidden]] as const)
    for (const [whose, news] of [["another owner's role", { roles: ['blue'], hidden: false }], ['another owner opening it', { roles: [], hidden: false }]] as const)
      for (const [what, saves] of ONE_PART)
        test(`everyone pressed and not saved yet stays lit when ${whose} ends the question of a channel that was ${from} while a ${what} is out, ${how}`, async () => {
          await asks()
          slow = /^PUT /
          await saves()
          await press('channel-seers-everyone')
          const hears = () => elsewhere({ roles: [...news.roles], hidden: news.hidden })
          if (how === 'at once') await heldTwice(hears)
          else await hears()
          await answerAll()
          assert.deepEqual([rolePuts(), has('channel-name'), lit('seers-everyone', 'role-red', 'role-blue'), propsAt('channel-save').disabled, inWindow()], [[], true, [true, false, false], false, ''])
          await submit('channel-name')
          await answerAll()
          assert.deepEqual([rolePuts().map((put) => put.replace(/^\w+/, '')), has('channel-name'), inWindow()], [['/roles []'], false, ''])
        })

for (const [from, asks] of [["everyone's", () => askedOverEveryone()], ['hidden', shownOverHidden]] as const)
  for (const [whose, news] of [["another owner's role", { roles: ['blue'], hidden: false }], ['another owner opening it', { roles: [], hidden: false }]] as const)
    test(`everyone pressed and not saved yet stays lit when ${whose} ends the question of a channel that was ${from} with no save out`, async () => {
      await asks()
      await press('channel-seers-everyone')
      await elsewhere({ roles: [...news.roles], hidden: news.hidden })
      assert.deepEqual([rolePuts(), has('channel-name'), lit('seers-everyone', 'role-red', 'role-blue'), propsAt('channel-save').disabled], [[], true, [true, false, false], false])
      await submit('channel-name')
      assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [['one/roles []'], false, ''])
    })

const keeps = (role: string, from: string): boolean => role === 'blue' && from === "everyone's"
for (const how of ['in turn', 'at once'])
  for (const [from, asks] of [["everyone's", () => askedOverEveryone()], ['hidden', shownOverHidden]] as const)
    for (const [what, saves] of ONE_PART) {
      const answers = async (role: string, heard: string, also = () => {}) => {
        await asks()
        slow = /^PUT /
        await saves()
        await press(`channel-role-${role}`)
        also()
        const hears = () => elsewhere({ roles: [heard], hidden: false })
        if (how === 'at once') await heldTwice(hears)
        else await hears()
        puts.length = 0
        await answerAll()
      }
      for (const role of ['red', 'blue'])
        test(`${role} pressed as the answer and stored while a ${what} is out ${keeps(role, from) ? 'keeps the form of a channel that was everyone\'s open while red can still arrive' : `closes the form of a channel that was ${from}`}, ${how}`, async () => {
          await answers(role, role)
          assert.deepEqual([rolePuts(), has('channel-name'), inWindow(), stage.shown], [[], keeps(role, from), keeps(role, from) ? 'channel visibility not saved: could not reach the server' : '', []])
        })
      test(`a role pressed as the answer and stored while a ${what} is out keeps the form open over a name typed since, of a channel that was ${from}, ${how}`, async () => {
        await answers('red', 'red', () => type('channel-name', 'news'))
        assert.deepEqual([rolePuts(), has('channel-name'), propsAt('channel-name').value], [[], true, 'news'])
      })
      test(`a role pressed as the answer stays lit when another one is stored while a ${what} is out over a channel that was ${from}, ${how}`, async () => {
        await answers('blue', 'red')
        assert.deepEqual([rolePuts(), has('channel-name'), propsAt('channel-role-blue')['aria-pressed'], propsAt('channel-save').disabled], [[], true, true, false])
      })
    }

const answeredBesideRead = async () => {
  await askedOverEveryone()
  await press('channel-role-blue')
  await saveLost('roles', NO_ANSWER[0]![1])
  await press('channel-role-blue')
  puts.length = 0
  slow = /^PUT /
}
for (const how of ['in turn', 'at once'])
  for (const [what, saves, name] of [['name', () => nameAndSave('solo'), 'solo'], ['cooldown', () => pickAndSave('channel-cooldown-15'), 'one']] as const) {
    test(`a question about a lost answer to one she read is told after cancel once the ${what} beside it is through, ${how}`, async () => {
      await answeredBesideRead()
      await saves()
      await press('channel-cancel')
      if (how === 'at once') breaksOnce()
      await answerAll()
      assert.deepEqual([rolePuts(), has('channel-name'), inWindow(), stage.shown], [[], false, `#${name} visibility not saved: pick everyone or a role`, []])
    })
    test(`a question about a lost answer to one she read is told by a notice once settings are closed, over a ${what}, ${how}`, async () => {
      await answeredBesideRead()
      await saves()
      await shut()
      if (how === 'at once') breaksOnce()
      await answerAll()
      await pass(400)
      assert.deepEqual([rolePuts(), stage.shown], [[], ['group-action-error: not saved: pick everyone or a role']])
      assert.equal(whats.at(-1), `#${name} visibility`)
    })
    for (const read of [false, true])
      test(`a question she never saw is a notice that names the channel when she is on another tab of settings once the ${what} is through, ${how}${read ? ', after one she read' : ''}`, async () => {
        if (read) await answeredBesideRead()
        else {
          byOther({ hidden: true })
          await openOne()
          await press('channel-role-red')
          await saveLost('roles', NO_ANSWER[0]![1])
          await press('channel-role-red')
          puts.length = 0
          slow = /^PUT /
        }
        await saves()
        await press('manage-tab-roles')
        if (how === 'at once') breaksOnce()
        await answerAll()
        await pass(400)
        assert.deepEqual([rolePuts(), inWindow(), stage.shown], [[], '', ['group-action-error: not saved: pick everyone or a role']])
        assert.equal(whats.at(-1), `#${name} visibility`)
      })
  }
for (const how of ['in turn', 'at once'])
  test(`a question she read stays untold on another tab of settings, ${how}`, async () => {
    await askedOverEveryone()
    slow = /^PUT /
    await nameAndSave('solo')
    await press('manage-tab-roles')
    if (how === 'at once') breaksOnce()
    await answerAll()
    await pass(400)
    assert.deepEqual([rolePuts(), inWindow(), stage.shown], [[], '', []])
  })

for (const [over, asks, answers] of [
  ['the question about a role in doubt', () => askedOverEveryone(), false],
  ['the question about a hidden channel', shownOverHidden, false],
  ['everyone pressed as the answer', () => askedOverEveryone(), true]
] as const)
  test(`a form with ${over} stays open and follows when another owner renames the channel, and cancel takes its line`, async () => {
    await asks()
    if (answers) await press('channel-seers-everyone')
    await renamedTo('theirs')
    assert.deepEqual([has('channel-name') && propsAt('channel-name').value, inWindow()], ['theirs', 'channel visibility not saved: pick everyone or a role'])
    await press('channel-cancel')
    assert.deepEqual([puts, has('channel-name'), inWindow()], [[], false, ''])
  })
test('a role in doubt heard after another owner renamed the channel ends the question', async () => {
  await askedOverEveryone()
  await renamedTo('theirs')
  room = { ...room, roles: room.roles.map((one) => (one.id === 'red' ? { ...one, channels: ['theirs'] } : one)) as never }
  heard({ what: 'seers' })
  await pass(300)
  assert.deepEqual([propsAt('channel-name').value, lit('seers-everyone', 'role-red'), inWindow()], ['theirs', [false, true], ''])
})
test('everyone pressed as the answer before another owner renamed the channel is sent by a save', async () => {
  await askedOverEveryone()
  await press('channel-seers-everyone')
  await renamedTo('theirs')
  await submit('channel-name')
  assert.deepEqual([puts, has('channel-name'), inWindow()], [['theirs/roles []'], false, ''])
})

for (const how of ['in turn', 'at once'])
  for (const [what, saves] of ONE_PART) {
    const keepsEveryone = async (news?: ByOther) => {
      slow = /^PUT /
      await saves()
      if (news) await elsewhere(news)
      await press('channel-seers-everyone')
      if (how === 'at once') breaksOnce()
      await answerAll()
      assert.deepEqual([rolePuts(), has('channel-name') && lit('seers-everyone', 'role-red', 'role-blue'), propsAt('channel-save').disabled], [[], [true, false, false], false])
      await pass(600)
      await submit('channel-name')
      await answerAll()
      assert.deepEqual([rolePuts().map((put) => put.replace(/^\w+/, '')), has('channel-name'), inWindow()], [['/roles []'], false, ''])
    }
    test(`everyone pressed while a ${what} saved over the second question of a form is out stays and is sent by the next save, ${how}`, async () => {
      await askedOverEveryone()
      await press('channel-role-red')
      await press('channel-role-red')
      await keepsEveryone()
    })
    for (const [heard, news] of [['keeps the channel to a role', { roles: ['blue'], hidden: false }], ['hides the channel', { roles: [], hidden: true }]] as const)
      test(`everyone pressed while a ${what} of the save that first asks is out stays when another owner ${heard}, and is sent by the next save, ${how}`, async () => {
        byOther({ hidden: true })
        await openOne()
        await press('channel-seers-everyone')
        await saveKey()
        await press('channel-role-red')
        await press('channel-role-red')
        puts.length = 0
        await keepsEveryone({ ...news, roles: [...news.roles] })
      })
  }

const twoSavesOut = async () => {
  await inChannels()
  await press('channel-open-two')
  slow = /\/two\//
  await press('channel-role-red')
  await submit('channel-name')
  await press('channel-cancel')
  byOther({ hidden: true })
  heard({ what: 'seers' })
  await pass(300)
  await press('channel-open-one')
  await press('channel-seers-everyone')
  await saveKey()
  await press('channel-role-blue')
  await saveLost('one/roles', NO_ANSWER[0]![1])
  await press('channel-role-blue')
  slow = /^PUT /
  await nameAndSave('solo')
}
const answersFor = async (channel: string, answer: [RegExp, () => Response] | null) => {
  lost = answer
  const theirs = waits.filter(({ ask }) => ask.includes(channel))
  waits = waits.filter(({ ask }) => !ask.includes(channel))
  assert.ok(theirs.length > 0)
  for (const { go } of theirs) go()
  await pass(600)
  lost = null
}
const TWO_LOST: [RegExp, () => Response] = [/\/two\/roles$/, () => says(502, { error: 'no answer here' })]
const ASKS_ONE = 'channel visibility not saved: pick everyone or a role'
const LOST_TWO = '#two visibility not saved: no answer here'
const LOST_ALONE = 'channel visibility not saved: no answer here'
for (const first of ['one', 'two'])
  for (const ends of ['cancel', 'the page'])
    test(`the question about a channel and another channel not saved are told apart, and ${ends} ends only the question, #${first} told first`, async () => {
      await twoSavesOut()
      if (first === 'two') {
        await answersFor('two', TWO_LOST)
        assert.equal(inWindow(), LOST_TWO)
      }
      await answersFor('one', null)
      if (first === 'one') {
        assert.equal(inWindow(), ASKS_ONE)
        await answersFor('two', TWO_LOST)
      }
      assert.deepEqual([inWindow(), inOpenForm()], [LOST_TWO, ASKS_ONE])
      if (ends === 'cancel') await press('channel-cancel')
      else {
        room = { ...room, roles: room.roles.map((one) => (one.id === 'blue' ? { ...one, channels: [room.channels.find(({ uid, name }) => (uid ?? name) === 'one')!.name] } : one)) as never }
        heard({ what: 'seers' })
        await pass(300)
      }
      assert.equal(inWindow(), ends === 'cancel' ? here(LOST_ALONE, 'two') : LOST_TWO)
    })
for (const first of ['one', 'two'])
  for (const ends of ['nothing', 'a press on another channel'])
    test(`a cancelled question and another channel not saved stand apart in one line, ${ends} after it, #${first} told first`, async () => {
      await twoSavesOut()
      await press('channel-cancel')
      const asks = '#solo visibility not saved: pick everyone or a role'
      const tells = async (who: string) => answersFor(who, who === 'two' ? TWO_LOST : null)
      await tells(first)
      assert.equal(inWindow(), first === 'two' ? here(LOST_ALONE, 'two') : asks)
      await tells(first === 'two' ? 'one' : 'two')
      if (ends !== 'nothing') {
        await press('channel-open-two')
        await pass(300)
      }
      assert.equal(inWindow(), ends === 'nothing' ? (first === 'two' ? `${LOST_TWO}; ${asks}` : `${asks}; ${LOST_TWO}`) : `${LOST_ALONE}; ${asks}`)
    })
for (const first of ['one', 'two'])
  test(`the question about a channel and another channel not saved, the line out of sight: the notice names both, the open channel first, a semicolon between their reasons, #${first} told first`, async () => {
    await twoSavesOut()
    scrolled = true
    for (const who of first === 'one' ? ['one', 'two'] : ['two', 'one']) await answersFor(who, who === 'two' ? TWO_LOST : null)
    const says = [['group-manage-notice: not saved: pick everyone or a role; no answer here'], 'channel visibility not saved and #two visibility']
    assert.deepEqual([stage.shown, whats.at(-1)], says)
    await press('channel-cancel')
    assert.deepEqual([stage.shown, whats.at(-1)], says)
  })
test('the cooldown of a channel is refused with no form open and the line out of sight: the notice names the channel, as the line does', async () => {
  await openOne()
  await savedLate(picksCooldown(30))
  await press('channel-cancel')
  scrolled = true
  await refusedNow()
  assert.deepEqual([stage.shown, whats.at(-1), inWindow()], [['group-manage-notice: not saved: not allowed'], '#one cooldown', '#one cooldown not saved: not allowed'])
})
test('the cooldown of a channel is refused while the form of another one is open and the line out of sight: the notice names the channel, as the line does', async () => {
  await openOne()
  await savedLate(picksCooldown(30))
  await press('channel-cancel')
  await press('channel-open-two')
  scrolled = true
  await refusedNow()
  assert.deepEqual([stage.shown, whats.at(-1), inWindow()], [['group-manage-notice: not saved: not allowed'], '#one cooldown', '#one cooldown not saved: not allowed'])
})
for (const where of ['settings open and the line out of sight', 'settings closed'] as const)
  test(`the cooldown of a channel and the name of the next one refused for different reasons, ${where}: both are named, each with its reason`, async () => {
    await openOne()
    await savedLate(picksCooldown(30))
    await press('channel-cancel')
    await press('channel-open-two')
    await savedLate(() => type('channel-name', 'news'))
    if (where === 'settings closed') await shut()
    else scrolled = true
    for (const [who, code, error] of [['one', 403, 'not allowed'], ['two', 409, 'name taken']] as const) {
      lost = [new RegExp(who), () => says(code, { error })]
      for (const { go } of waits.filter(({ ask }) => ask.includes(who))) go()
      await pass(50)
    }
    await pass(600)
    lost = null
    assert.deepEqual([stage.shown, whats.at(-1)], where === 'settings closed' ? [['group-action-error: not saved: not allowed; name taken'], '#one cooldown not saved and #two name'] : [['group-manage-notice: not saved: name taken; not allowed'], 'channel name not saved and #one cooldown'])
  })
test('a channel not saved is named in the line while the form of another one is open, and not over its own', async () => {
  await inChannels()
  await press('channel-open-two')
  slow = /\/two\//
  await press('channel-role-red')
  await submit('channel-name')
  await press('channel-cancel')
  await press('channel-open-one')
  await answersFor('two', TWO_LOST)
  assert.equal(inWindow(), LOST_TWO)
  await press('channel-cancel')
  await press('channel-open-two')
  assert.equal(inWindow(), 'channel visibility not saved: no answer here')
})
for (const [what, change, name] of [
  ['name', async () => type('channel-name', 'solo'), 'solo'],
  ['cooldown', () => press('channel-cooldown-15'), 'one']
] as const)
  test(`a question told after cancel names the channel, and not over its own form opened again, a ${what} beside it`, async () => {
    byOther({ hidden: true })
    await openOne()
    await press('channel-role-red')
    await saveLost('roles', NO_ANSWER[0]![1])
    await press('channel-role-red')
    await change()
    slow = /^PUT /
    await submit('channel-name')
    await press('channel-cancel')
    await answerAll()
    slow = null
    assert.equal(inWindow(), `#${name} visibility not saved: pick everyone or a role`)
    await press(`channel-open-${name}`)
    assert.equal(inWindow(), ASKS_ONE)
    await press('channel-cancel')
    await press('channel-open-two')
    assert.equal(inWindow(), `#${name} visibility not saved: pick everyone or a role`)
  })


const powerGone = async (maker: boolean) => {
  room = { ...room, channels: room.channels.map((one) => ({ ...one, can_edit: maker || one.name === 'two', can_delete: maker || one.name === 'two' })) }
  await mayOrder(false)
}
for (const [over, asks] of [["everyone's", () => askedOverEveryone()], ['hidden', shownOverHidden]] as const)
  for (const role of over === 'hidden' ? ['blue'] : ['red', 'blue']) {
    test(`the line of the question goes when ${role} lit as the answer over a channel that was ${over} becomes what is stored, and a save then closes the form with nothing sent`, async () => {
      await asks()
      await press(`channel-role-${role}`)
      assert.match(inWindow(), /pick everyone or a role$/)
      await elsewhere({ roles: [role], hidden: false })
      assert.deepEqual([inWindow(), has('channel-name'), propsAt(`channel-role-${role}`)['aria-pressed']], ['', true, true])
      await submit('channel-name')
      await pass(300)
      assert.deepEqual([puts, has('channel-name'), inWindow()], [[], false, ''])
    })
    test(`the line of the question stays when another role than ${role} lit as the answer is stored over a channel that was ${over}`, async () => {
      await asks()
      await press(`channel-role-${role}`)
      await elsewhere({ roles: [role === 'red' ? 'blue' : 'red'], hidden: false })
      assert.match(inWindow(), /pick everyone or a role$/)
      assert.equal(propsAt(`channel-role-${role}`)['aria-pressed'], true)
    })
  }
for (const [over, asks] of [["everyone's", () => askedOverEveryone()], ['hidden', shownOverHidden]] as const)
  for (const answer of ['seers-everyone', 'role-blue'])
    test(`a form with ${answer} lit as the answer over a channel that was ${over} closes at once when the power to save it is gone, and says so`, async () => {
      await asks()
      await press(`channel-${answer}`)
      await powerGone(false)
      assert.deepEqual([puts, has('channel-name'), inWindow()], [[], false, here('channel visibility not saved: not allowed')])
    })

for (const role of ['blue', 'red']) {
  const onlyIt = ['blue', 'red'].map((one) => one === role)
  for (const [when, asks] of [['asked already', shownOverHidden], ['not asked yet', askedOverHidden]] as const) {
    for (const by of ['button', 'keys'])
      test(`${role} pressed over a hidden channel that was kept to red lights and is saved by the ${by}, ${when}`, async () => {
        await asks()
        const line = inWindow()
        parts.length = 0
        await press(`channel-role-${role}`)
        assert.deepEqual([lit('role-blue', 'role-red'), inWindow()], [onlyIt, line])
        if (by === 'keys') await saveKey()
        else await submit('channel-name')
        await pass(600)
        assert.deepEqual([rolePuts(), parts, has('channel-name'), inWindow()], [[`one/roles ["${role}"]`], [{ add: [role], remove: role === 'red' ? [] : ['red'] }], by === 'keys', ''])
      })
    test(`${role} pressed and taken off again over a hidden channel that was kept to red leaves the question, ${when}`, async () => {
      await asks()
      const line = inWindow()
      await press(`channel-role-${role}`)
      await press(`channel-role-${role}`)
      assert.deepEqual([lit('role-blue', 'role-red'), inWindow()], [[false, false], line])
      await submit('channel-name')
      await pass(600)
      assert.deepEqual([rolePuts(), has('channel-name')], [[], true])
      assert.match(inWindow(), /pick everyone or a role$/)
    })
  }
  for (const how of ['in turn', 'at once'])
    test(`${role} pressed over a hidden channel that was kept to red while a name is out is saved after it, ${how}`, async () => {
      await shownOverHidden()
      slow = /^PUT /
      await nameAndSave('solo')
      await press(`channel-role-${role}`)
      if (how === 'at once') breaksOnce()
      await answerAll()
      assert.deepEqual([lit('role-blue', 'role-red'), rolePuts()], [onlyIt, []])
      await submit('channel-name')
      await answerAll()
      assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [[`solo/roles ["${role}"]`], false, ''])
    })
  test(`${role} and the other role pressed over a hidden channel that was kept to red are both added`, async () => {
    await shownOverHidden()
    parts.length = 0
    await press(`channel-role-${role}`)
    await press(`channel-role-${role === 'red' ? 'blue' : 'red'}`)
    await submit('channel-name')
    await pass(600)
    assert.deepEqual([parts.map(({ add, remove }) => [[...(add ?? [])].sort(), remove]), has('channel-name')], [[[['blue', 'red'], []]], false])
  })
}

for (const how of ['in turn', 'at once'])
  for (const ends of ['refused', 'stored'])
    test(`a role picked beside another owner's that the question gave way to is sent alone, a name ${ends} ${how} before it`, async () => {
      withThree({ hidden: true } as ByOther)
      room = { ...room, roles: [...room.roles, { ...room.roles.find((one) => one.id === 'red')!, id: 'keepers', name: 'keepers', channels: [] }] as never }
      await openOne()
      await press('channel-seers-everyone')
      await saveKey()
      await press('channel-role-red')
      await saveLost('roles', NO_ANSWER[0]![1])
      await press('channel-role-red')
      await submit('channel-name')
      await pass(600)
      slow = /^PUT /
      await press('channel-cooldown-15')
      await saveKey()
      type('channel-name', 'solo')
      await saveKey()
      await elsewhere({ roles: [], hidden: true })
      waits.splice(0, 1)[0]!.go()
      await pass(300)
      if (how === 'at once') {
        breaksOnce()
        waits.splice(0, 1)[0]!.go()
        for (let i = 0; i < 20 && waits.length === 0; i += 1) await pass(10)
      }
      await elsewhere({ roles: ['blue'], hidden: false })
      if (ends === 'refused') lost = REFUSES_NAME
      await answerAll()
      await pass(600)
      lost = null
      slow = null
      assert.deepEqual([lit('role-red', 'role-blue', 'role-green'), inWindow()], [[false, true, false], ends === 'refused' ? 'channel name not saved: name taken' : ''])
      await press('channel-role-green')
      await elsewhere({ roles: ['keepers'], hidden: false })
      parts.length = 0
      await saveKey()
      await pass(600)
      assert.deepEqual(parts, [{ add: ['green'], remove: ['red'] }])
    })

for (const how of ['in turn', 'at once'])
  for (const by of ['the button', 'the keys'])
    for (const arrives of [false, true])
      test(`the question gives way to the line of a role saved before cancel that can still arrive beside another owner's role${arrives ? ', and the line goes when it does' : ''}, ${how}, saved by ${by}`, async () => {
        await openOne()
        await press('channel-role-red')
        await saveLost('roles', NO_ANSWER[0]![1])
        await press('channel-cancel')
        await press('channel-open-one')
        await press('channel-role-blue')
        await press('channel-role-blue')
        await elsewhere({ roles: [], hidden: true })
        puts.length = 0
        slow = /^PUT /
        const save = () => (by === 'the keys' ? saveKey() : submit('channel-name'))
        type('channel-name', 'solo')
        await save()
        await elsewhere({ roles: ['blue'], hidden: false })
        if (how === 'at once') breaksOnce()
        await answerAll()
        slow = null
        const shows = () => [rolePuts(), has('channel-name'), lit('seers-everyone', 'role-red', 'role-blue'), inWindow()]
        assert.deepEqual(shows(), [[], true, [false, false, true], 'channel visibility not saved: could not reach the server'])
        await pass(600)
        if (!arrives) {
          await save()
          await pass(600)
          assert.deepEqual([...shows(), puts.length], [[], true, [false, false, true], 'channel visibility not saved: could not reach the server', how === 'in turn' ? 1 : 2])
          return
        }
        room = { ...room, channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, name: 'solo' } : one)), roles: room.roles.map((one) => ({ ...one, channels: ['solo'] })) as never }
        heard({ what: 'seers' })
        await pass(600)
        assert.deepEqual(shows(), [[], true, [false, true, true], ''])
        await press('channel-seers-everyone')
        await submit('channel-name')
        await pass(600)
        assert.deepEqual([rolePuts().length, has('channel-name'), inWindow()], [1, false, ''])
      })

const opensHidden = async () => {
  byOther({ hidden: true })
  await openOne()
  await press('channel-role-red')
  await press('channel-role-red')
  puts.length = 0
}
const redMayLand = async (asks: boolean) => {
  byOther({ hidden: true })
  await openOne()
  await press('channel-role-red')
  await saveLost('roles', NO_ANSWER[0]![1])
  await press('channel-role-red')
  await elsewhere({ roles: ['red'], hidden: false })
  if (!asks) return
  await submit('channel-name')
  await pass(600)
  await press('channel-role-red')
}
const blueWhileNameIsOut = async (how: string, by: string) => {
  slow = /^PUT /
  type('channel-name', 'solo')
  await (by === 'the keys' ? saveKey() : submit('channel-name'))
  const blue = () => elsewhere({ roles: ['blue'], hidden: false })
  if (how !== 'heard during the second try') await blue()
  if (how !== 'in turn') {
    breaksOnce()
    waits.splice(0, 1)[0]!.go()
    for (let i = 0; i < 20 && waits.length === 0; i += 1) await pass(10)
  }
  if (how === 'heard during the second try') await blue()
}
for (const how of ['in turn', 'heard before the connection breaks', 'heard during the second try'])
  for (const by of ['the keys', 'the button']) {
    for (const [from, starts] of [['hidden after settings asked', shownOverHidden], ['hidden before settings asked', askedOverHidden], ['hidden at opening', opensHidden]] as const)
      for (const ends of ['stored', 'refused'])
        test(`another owner's role is lit when it ends the question of a channel ${from}, ${how}, the name ${ends}, saved by ${by}`, async () => {
          await starts()
          await blueWhileNameIsOut(how, by)
          if (ends === 'refused') lost = REFUSES_NAME
          await answerAll()
          await pass(600)
          lost = null
          assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [[], by === 'the keys' || ends === 'refused', ends === 'refused' ? 'channel name not saved: name taken' : ''])
          if (has('channel-name')) assert.deepEqual([lit('seers-everyone', 'role-red', 'role-blue'), keys.save!.dirty], [[false, false, true], ends === 'refused'])
        })
    for (const asks of [false, true])
      test(`another owner's role in place of her own ends the question ${asks ? 'she took her role off in' : 'of the first save'} ${how}, saved by ${by}`, async () => {
        await redMayLand(asks)
        await blueWhileNameIsOut(how, by)
        await answerAll()
        await pass(600)
        assert.deepEqual([has('channel-name'), inWindow()], [by === 'the keys', ''])
        if (by === 'the keys') assert.deepEqual([lit('seers-everyone', 'role-red', 'role-blue'), keys.save!.dirty], [[false, false, true], false])
      })
  }

const redWithNoAnswer = async () => {
  byOther({ hidden: true })
  await openOne()
  await press('channel-seers-everyone')
  await saveKey()
  await press('channel-role-red')
  await saveLost('roles', NO_ANSWER[0]![1])
  await press('channel-role-red')
  puts.length = 0
}
const redOnAndOff = async () => {
  byOther({ hidden: true })
  await openOne()
  await press('channel-seers-everyone')
  await saveKey()
  await press('channel-role-red')
  await press('channel-role-red')
  puts.length = 0
}
for (const how of ['in turn', 'at once'])
  for (const [from, starts] of [['a role that got no answer', redWithNoAnswer]] as const)
    for (const [what, change, name] of [['name', () => type('channel-name', 'solo'), 'solo'], ['cooldown', () => press('channel-cooldown-15'), 'one']] as const)
      for (const by of ['the button', 'the keys'])
        test(`settings that first ask after ${from} still ask with nothing lit when another owner hides the channel while the ${what} is out, ${how}, saved by ${by}`, async () => {
          await starts()
          slow = /^PUT /
          await change()
          await (by === 'the keys' ? saveKey() : submit('channel-name'))
          await elsewhere({ roles: [], hidden: true })
          if (how === 'at once') breaksOnce()
          await answerAll()
          await pass(600)
          const asks = [[], true, [false, false, false], 'channel visibility not saved: pick everyone or a role']
          const seen = () => [rolePuts(), has('channel-name'), has('channel-name') && lit('seers-everyone', 'role-red', 'role-blue'), inWindow()]
          assert.deepEqual(seen(), asks)
          room = { ...room, channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, name } : one)) }
          puts.length = 0
          await submit('channel-name')
          await pass(600)
          assert.deepEqual([...seen(), puts], [...asks, []])
        })

for (const how of ['in turn', 'at once'])
  for (const asked of [false, true])
    for (const by of ['the button', 'the keys'])
      test(`a name that waits behind a cooldown asks nothing when everyone was stored and lit before another owner hides the channel, ${asked ? 'after an older question, ' : ''}${how}, saved by ${by}`, async () => {
        const save = () => (by === 'the keys' ? saveKey() : submit('channel-name'))
        byOther({ hidden: true })
        await openOne()
        await press('channel-seers-everyone')
        await saveLost('roles', NO_ANSWER[0]![1])
        await press('channel-role-red')
        await press('channel-role-red')
        if (asked) {
          await submit('channel-name')
          await pass(600)
        }
        slow = /^PUT /
        await press('channel-cooldown-15')
        await save()
        await type('channel-name', 'solo')
        await save()
        await elsewhere({ roles: [], hidden: false })
        waits.splice(0, 1)[0]!.go()
        await pass(300)
        assert.deepEqual(lit('seers-everyone'), [true])
        await elsewhere({ roles: [], hidden: true })
        if (how === 'at once') breaksOnce()
        await answerAll()
        assert.deepEqual([has('channel-name'), inWindow()], [by === 'the keys', ''])
      })

const everyoneHeard = async () => {
  byOther({ hidden: true })
  await openOne()
  await press('channel-seers-everyone')
  await saveLost('roles', NO_ANSWER[0]![1])
  await press('channel-role-red')
  await press('channel-role-red')
  await elsewhere({ roles: [], hidden: false })
  puts.length = 0
}
for (const how of ['in turn', 'at once'])
  for (const by of ['the button', 'the keys'])
    for (const [what, change] of [['name', () => type('channel-name', 'solo')], ['cooldown', () => press('channel-cooldown-15')]] as const)
      for (const [news, kept] of [['hides the channel', { roles: [] as string[], hidden: true }], ['keeps the channel to a role', { roles: ['blue'], hidden: false }]] as const)
        for (const when of ['before she saves', 'while it is out'])
          for (const [from, starts] of [['and a role ticked on and off', redOnAndOff], ['without an answer, heard after a role ticked on and off', everyoneHeard]] as const)
            test(`nothing is asked when everyone is stored ${from}, and another owner ${news} ${when}, a ${what} saved ${how} by ${by}`, async () => {
              await starts()
              const moss = () => elsewhere({ roles: [...kept.roles], hidden: kept.hidden })
              if (when === 'before she saves') await moss()
              slow = /^PUT /
              await change()
              await (by === 'the keys' ? saveKey() : submit('channel-name'))
              if (when === 'while it is out') await moss()
              if (how === 'at once') breaksOnce()
              await answerAll()
              await pass(600)
              assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [[], by === 'the keys', ''])
              if (by === 'the keys') assert.deepEqual([lit('seers-everyone', 'role-red', 'role-blue'), keys.save!.dirty], [[false, false, !kept.hidden], false])
            })


const channelDeleted = async () => {
  room = { ...room, channels: room.channels.filter((one) => one.uid !== 'one') }
  heard({ what: 'unchannel', channel: 'one', uid: 'one' })
  await pass(300)
}
const redLeftInDoubt = async () => {
  byOther({ hidden: true })
  await openOne()
  await press('channel-role-red')
  await saveLost('roles', NO_ANSWER[0]![1])
  await press('channel-role-red')
  puts.length = 0
}
for (const how of ['in turn', 'at once'])
  for (const by of ['the keys', 'the button'])
    for (const [from, starts] of [['a role that got no answer', redLeftInDoubt], ['a role ticked on and off', redOnAndOff]] as const)
      for (const [answer, says404] of [['is stored', false], ['is refused', true]] as const)
        test(`settings: a channel deleted after cancel while its name was out is not asked about, the name ${answer}, ${how}, after ${from}, saved by ${by}`, async () => {
          await starts()
          slow = /^PUT /
          type('channel-name', 'solo')
          await (by === 'the keys' ? saveKey() : submit('channel-name'))
          await press('channel-cancel')
          await (how === 'at once' ? heldTwice(channelDeleted) : channelDeleted())
          assert.equal(waits.length, 1)
          if (says404) lost = [/^PUT .*one/, () => says(404, { error: 'no such channel' })]
          for (let n = 0; n < 3 && waits.length > 0; n += 1) {
            await answerAll()
            await pass(100)
          }
          await pass(300)
          assert.deepEqual([rolePuts(), inWindow()], [[], says404 ? here('channel name not saved: no such channel', 'one') : ''])
        })

const roleInDoubtOverOpen = async () => {
  await redLeftInDoubt()
  await elsewhere({ roles: [], hidden: false })
  puts.length = 0
}
for (const how of ['in turn', 'at once'])
  for (const by of ['the keys', 'the button'])
    for (const [what, second, sent] of [
      ['name', () => type('channel-name', 'news'), 'news'],
      ['cooldown', () => press('channel-cooldown-15'), 'solo']
    ] as const)
      test(`settings: a role that can still arrive is told after cancel when a ${what} was saved behind a name, ${how}, saved by ${by}`, async () => {
        const save = () => (by === 'the keys' ? saveKey() : submit('channel-name'))
        await roleInDoubtOverOpen()
        slow = /^PUT /
        type('channel-name', 'solo')
        await save()
        await second()
        await save()
        await press('channel-cancel')
        if (how === 'at once') breaksOnce()
        for (let n = 0; n < 4 && waits.length > 0; n += 1) {
          await answerAll()
          await pass(50)
        }
        await pass(300)
        assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [[], false, `#${sent} visibility not saved: pick everyone or a role`])
      })

const QUESTION_OVER: [string, 'hidden' | 'open', () => Promise<unknown>][] = [
  ['the role that got no answer is stored', 'hidden', () => elsewhere({ roles: ['red'], hidden: false })],
  ['another owner opens the channel', 'hidden', () => elsewhere({ roles: [], hidden: false })],
  ['another owner keeps the channel to a role', 'hidden', () => elsewhere({ roles: ['blue'], hidden: false })],
  ['the channel is deleted', 'hidden', channelDeleted],
  ['another owner keeps the open channel to a role', 'open', () => elsewhere({ roles: ['blue'], hidden: false })],
  ['another owner hides the open channel', 'open', () => elsewhere({ roles: [], hidden: true })],
  ['the open channel is deleted', 'open', channelDeleted]
]
const cancelledQuestion = async (from: 'hidden' | 'open', how: string, by: string, change: () => unknown, refuses = false) => {
  await (from === 'hidden' ? redLeftInDoubt() : redWithNoAnswer())
  slow = /^PUT /
  await change()
  await (by === 'the keys' ? saveKey() : submit('channel-name'))
  await press('channel-cancel')
  if (how === 'at once') await heldTwice(async () => undefined)
  if (refuses) lost = [/^PUT /, () => says(409, { error: 'name taken' })]
  await answerAll()
  await pass(300)
  lost = null
}
for (const how of ['in turn', 'at once'])
  for (const by of ['the keys', 'the button']) {
    for (const [news, from, ends] of QUESTION_OVER)
      test(`settings: the line of a question that was cancelled goes when ${news}, a cooldown saved ${how} by ${by}`, async () => {
        await cancelledQuestion(from, how, by, () => press('channel-cooldown-15'))
        assert.equal(inWindow(), '#one visibility not saved: pick everyone or a role')
        await ends()
        await pass(300)
        assert.equal(inWindow(), '')
      })
    test(`settings: the line of a question that was cancelled stays when another owner changes only the cooldown, a name saved ${how} by ${by}`, async () => {
      await cancelledQuestion('hidden', how, by, () => type('channel-name', 'solo'))
      room = { ...room, channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, name: 'solo', cooldown: 30 } : one)) }
      heard({ what: 'seers' })
      await pass(300)
      assert.equal(inWindow(), '#solo visibility not saved: pick everyone or a role')
    })
    test(`settings: a refused name keeps its line when the cancelled question beside it is over, saved ${how} by ${by}`, async () => {
      await cancelledQuestion('hidden', how, by, () => type('channel-name', 'solo'), true)
      assert.equal(inWindow(), '#one visibility and name not saved: pick everyone or a role, name taken')
      await elsewhere({ roles: ['blue'], hidden: false })
      await pass(300)
      assert.equal(inWindow(), '#one name not saved: name taken')
    })
  }

const ANSWER_OVER: [string, () => Promise<void>, string, string, boolean[], boolean][] = [
  ['as the answer', shownOverHidden, 'another owner opens the channel and keeps it to a role', 'role', [false, false, true], false],
  ['before anything was asked', hiddenThenOnAndOff, 'another owner opens the channel and keeps it to a role', 'role', [false, false, true], false],
  ['before anything was asked', hiddenThenOnAndOff, 'another owner opens the channel', 'open', [true, false, false], false],
  ['as the answer', shownOverHidden, 'another owner opens the channel', 'open', [true, false, false], true]
]
const opensIt = async (news: string) => {
  await elsewhere({ roles: [], hidden: false })
  if (news === 'role') await elsewhere({ roles: ['blue'], hidden: false })
}
for (const [when, starts, what, news, shows, stays] of ANSWER_OVER) {
  for (const how of ['in turn', 'at once'])
    for (const by of ['the keys', 'the button'])
      test(`everyone pressed ${when} ${stays ? 'stays to be sent' : 'is over'} once ${what} while a name is out, ${how}, saved by ${by}`, async () => {
        await starts()
        slow = /^PUT /
        type('channel-name', 'solo')
        await (by === 'the keys' ? saveKey() : submit('channel-name'))
        await press('channel-seers-everyone')
        await (how === 'at once' ? heldTwice(() => opensIt(news)) : opensIt(news))
        await answerAll()
        await pass(300)
        assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [[], stays || by === 'the keys', ''])
        if (has('channel-name')) assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), shows)
      })
  if (news === 'role')
    test(`everyone pressed ${when} and not saved yet does not take off the role another owner gave after opening the channel`, async () => {
      await starts()
      await press('channel-seers-everyone')
      await opensIt(news)
      assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), shows)
      await submit('channel-name')
      await pass(300)
      assert.deepEqual([rolePuts(), inWindow()], [[], ''])
    })
}

for (const [over, starts] of QUESTIONS) {
  const KEEPS = 'channel visibility not saved: not allowed'
  for (const by of ['the keys', 'the button'])
    test(`the one who made the channel keeps the form that asks about ${over} and her typed name when the power to answer is gone, and the name is saved by ${by}`, async () => {
      await starts()
      if (over === 'a role in doubt') byOther({ roles: [], hidden: false })
      puts.length = 0
      type('channel-name', 'solo')
      await mayOrder(false)
      assert.deepEqual([has('channel-name'), propsAt('channel-name').value, propsAt('channel-name').disabled ?? false, has('channel-seers-everyone'), inWindow(), puts], [true, 'solo', false, false, KEEPS, []])
      await pass(600)
      assert.equal(inWindow(), KEEPS)
      await (by === 'the keys' ? saveKey() : submit('channel-name'))
      await pass(300)
      assert.deepEqual([puts, has('channel-name'), inWindow()], [['one "solo"'], by === 'the keys', ''])
    })
  test(`the one who made the channel keeps the form that asks about ${over} when the power to answer is gone while a name is out`, async () => {
    await starts()
    puts.length = 0
    slow = /^PUT /
    await nameAndSave('solo')
    await mayOrder(false)
    assert.deepEqual([has('channel-name'), inWindow()], [true, KEEPS])
    await answerAll()
    assert.deepEqual([puts, has('channel-name'), inWindow()], [['one "solo"'], false, here(KEEPS)])
  })
}

for (const opened of [false, true])
  test(`a form with everyone lit again over her stored everyone closes when another owner renames the channel, and nothing is asked${opened ? ', heard after he opened it again' : ''}`, async () => {
    await redOnAndOff()
    await press('channel-seers-everyone')
    if (opened) await elsewhere({ roles: [], hidden: false })
    await renamedTo('theirs')
    await pass(300)
    assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [[], false, ''])
  })

const namedNow = () => [stage.shown.length > 0, whats.at(-1)]
for (const [where, told] of [
  ['in the line over another channel', async () => { await press('channel-cancel'); await press('channel-open-two') }],
  ['as a notice over the page', async () => shut()]
] as const)
  for (const [what, fill] of [['cooldown', picksCooldown(30)], ['visibility', picksRole]] as const)
    test(`a refused ${what} told ${where} ${where.startsWith('as a notice') ? 'keeps its words' : 'takes the new name'} when another owner renames the channel`, async () => {
      await openOne()
      await savedLate(fill)
      await told()
      await refusedNow()
      const isLine = where.startsWith('in the line')
      const names = () => (isLine ? inWindow() : namedNow())
      assert.deepEqual(names(), isLine ? `#one ${what} not saved: not allowed` : [true, `#one ${what}`])
      await renamedTo('theirs')
      assert.deepEqual(names(), isLine ? `#theirs ${what} not saved: not allowed` : [true, `#one ${what}`])
    })
for (const on of ['settings', 'the page'])
  test(`a question told as a notice over ${on} keeps its words when another owner renames the channel`, async () => {
    await askedOverHidden()
    slow = /^PUT /
    await nameAndSave('solo')
    await (on === 'settings' ? press('manage-tab-roles') : shut())
    await answerAll()
    await pass(600)
    const first = whats.at(-1)
    room = { ...room, channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, name: 'theirs' } : one)) } as never
    heard({ what: 'channel_renamed', channel: 'solo', name: 'theirs', uid: 'one' })
    await pass(300)
    assert.deepEqual([first, whats.at(-1)], ['#solo visibility', '#solo visibility'])
  })
test('a refused cooldown told as a notice over the page after another owner renamed the channel carries the new name and keeps it', async () => {
  await openOne()
  await savedLate(picksCooldown(30))
  await shut()
  await renamedTo('theirs')
  await refusedNow()
  assert.deepEqual(namedNow(), [true, '#theirs cooldown'])
  room = { ...room, channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, name: 'songs' } : one)) } as never
  heard({ what: 'channel_renamed', channel: 'theirs', name: 'songs', uid: 'one' })
  await pass(300)
  assert.deepEqual([...namedNow(), stage.shown.length], [true, '#theirs cooldown', 1])
})

const LIT_OVER_OPEN = [
  ['nothing', () => {}, null],
  ['a name', () => type('channel-name', 'solo'), null],
  ['a cooldown', () => press('channel-cooldown-15'), null],
  ['a name and then another one', () => type('channel-name', 'solo'), () => type('channel-name', 'news')],
  ['a name and then a cooldown', () => type('channel-name', 'solo'), () => press('channel-cooldown-15')]
] as const
for (const how of ['in turn', 'at once'])
  for (const by of ['the keys', 'the button'])
    for (const [from, starts] of [['is stored', redOnAndOff], ['got no answer and is heard later', everyoneHeard]] as const)
      for (const [what, first, second] of LIT_OVER_OPEN)
        test(`everyone is lit again once red is ticked on and off after her everyone ${from}, and nothing is asked over ${what}, ${how}, saved by ${by}`, async () => {
          const save = () => (by === 'the keys' ? saveKey() : submit('channel-name'))
          await starts()
          assert.deepEqual(lit('seers-everyone', 'role-red', 'role-blue'), [true, false, false])
          slow = /^PUT /
          await first()
          await save()
          if (second) {
            await second()
            await save()
          }
          if (how === 'at once' && waits.length > 0) breaksOnce()
          for (let n = 0; n < 4 && waits.length > 0; n += 1) {
            await answerAll()
            await pass(50)
          }
          slow = null
          await pass(600)
          assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [[], by === 'the keys', ''])
          if (by === 'the keys') assert.deepEqual([lit('seers-everyone', 'role-red', 'role-blue'), keys.save!.dirty], [[true, false, false], false])
        })

for (const how of ['in turn', 'at once'])
  for (const [from, starts] of [['hidden', redLeftInDoubt], ["everyone's", redWithNoAnswer]] as const)
    for (const [what, saves] of ONE_PART)
      test(`a role pressed as the answer and stored while a ${what} is out keeps the form open while an older role of hers can still arrive, of a channel that was ${from}, ${how}`, async () => {
        await starts()
        await submit('channel-name')
        await pass(600)
        assert.match(inWindow(), /pick everyone or a role$/)
        slow = /^PUT /
        await saves()
        await press('channel-role-blue')
        const hears = () => elsewhere({ roles: ['blue'], hidden: false })
        if (how === 'at once') await heldTwice(hears)
        else await hears()
        puts.length = 0
        await answerAll()
        await pass(300)
        assert.deepEqual([rolePuts(), has('channel-name'), lit('seers-everyone', 'role-red', 'role-blue'), inWindow()], [[], true, [false, false, true], 'channel visibility not saved: could not reach the server'])
        room = { ...room, roles: room.roles.map((one) => ({ ...one, channels: [room.channels.find(({ uid }) => uid === 'one')!.name] })) as never }
        heard({ what: 'seers' })
        await pass(300)
        assert.deepEqual([lit('role-red', 'role-blue'), inWindow()], [[false, true], ''])
        await submit('channel-name')
        await pass(300)
        assert.deepEqual([rolePuts().map((put) => put.replace(/^\w+/, '')), has('channel-name')], [['/roles ["blue"]'], false])
      })

const LOST_LINE = 'channel visibility not saved: could not reach the server'
const redLostThenCancel = async () => {
  await openOne()
  await press('channel-role-red')
  await saveLost('roles', NO_ANSWER[0]![1])
  await press('channel-cancel')
  await press('channel-open-one')
}
for (const how of ['in turn', 'at once'])
  for (const later of ['is left by the api', 'is stored'])
    for (const by of ['pressed by her', 'of another owner'])
      test(`a later list of hers that ${later} spends the role saved before cancel, and blue ${by} then closes the form, ${how}`, async () => {
        await redLostThenCancel()
        await press('channel-role-blue')
        if (later === 'is left by the api') {
          lost = [ROLES_PUT, () => says(409, { error: 'changed somewhere else', code: 'save_left' })]
          await submit('channel-name')
          lost = null
        } else await submit('channel-name')
        await pass(600)
        if (has('channel-name')) await press('channel-cancel')
        await press('channel-open-one')
        await elsewhere({ roles: [], hidden: true })
        await press('channel-role-blue')
        await press('channel-role-blue')
        slow = /^PUT /
        await nameAndSave('solo')
        if (by === 'pressed by her') await press('channel-role-blue')
        const blue = () => elsewhere({ roles: ['blue'], hidden: false })
        if (how === 'at once') await heldTwice(blue)
        else await blue()
        puts.length = 0
        await answerAll()
        await pass(300)
        assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [[], false, ''])
      })

for (const how of ['in turn', 'at once'])
  for (const by of ['the button', 'the keys'])
    for (const [before, hidden] of [['hidden', true], ["everyone's", false]] as const)
      test(`a form that only follows stays open on another owner's role while her red can still arrive, of a channel that was ${before}, ${how}, saved by ${by}`, async () => {
        const save = () => (by === 'the keys' ? saveKey() : submit('channel-name'))
        await redLostThenCancel()
        if (hidden) await elsewhere({ roles: [], hidden: true })
        slow = /^PUT /
        puts.length = 0
        type('channel-name', 'solo')
        await save()
        await elsewhere({ roles: ['blue'], hidden: false })
        if (how === 'at once') breaksOnce()
        await answerAll()
        await pass(600)
        slow = null
        const shows = () => [rolePuts(), has('channel-name'), has('channel-name') && lit('seers-everyone', 'role-red', 'role-blue'), inWindow()]
        assert.deepEqual(shows(), [[], true, [false, false, true], LOST_LINE])
        await save()
        await pass(600)
        assert.deepEqual(shows(), [[], true, [false, false, true], LOST_LINE])
        room = { ...room, channels: room.channels.map((one) => (one.uid === 'one' ? { ...one, name: 'solo' } : one)), roles: room.roles.map((one) => ({ ...one, channels: ['solo'] })) as never }
        heard({ what: 'seers' })
        await pass(300)
        assert.deepEqual(shows(), [[], true, [false, true, true], ''])
        await save()
        await pass(600)
        assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [[], by === 'the keys', ''])
      })

for (const how of ['in turn', 'at once'])
  for (const by of ['the button', 'the keys'])
    test(`another owner's swap of a role that ends her question keeps the form open while her red can still arrive, ${how}, saved by ${by}`, async () => {
      withGreen()
      await redLostThenCancel()
      await press('channel-cancel')
      await elsewhere({ roles: [], hidden: true })
      await press('channel-open-one')
      await elsewhere({ roles: ['blue'], hidden: false })
      await press('channel-role-blue')
      slow = /^PUT /
      puts.length = 0
      type('channel-name', 'solo')
      await (by === 'the keys' ? saveKey() : submit('channel-name'))
      await elsewhere({ roles: ['green'], hidden: false })
      if (how === 'at once') breaksOnce()
      await answerAll()
      await pass(600)
      slow = null
      assert.deepEqual([rolePuts(), has('channel-name'), has('channel-name') && lit('seers-everyone', 'role-red', 'role-blue', 'role-green'), inWindow()], [[], true, [false, false, false, true], LOST_LINE])
    })

for (const how of ['in turn', 'at once'])
  for (const [what, starts, theirs] of [
    ['red of a cancelled form was deleted', async () => {
      await redLostThenCancel()
      room = { ...room, roles: room.roles.filter((one) => one.id !== 'red') } as never
      heard({ what: 'unrole', id: 'red' })
      await pass(300)
      await press('channel-role-blue')
      await press('channel-role-blue')
    }, 'blue'],
    ['a lost save before cancel only took red off', async () => {
      withGreen()
      byOther({ roles: ['red', 'blue'] })
      await openOne()
      await press('channel-role-red')
      await saveLost('roles', NO_ANSWER[0]![1])
      await press('channel-cancel')
      await press('channel-open-one')
      await elsewhere({ roles: [], hidden: true })
      await press('channel-role-blue')
      await press('channel-role-blue')
    }, 'green']
  ] as const)
    test(`nothing is asked beside another owner's role when ${what} and can change nothing, ${how}`, async () => {
      await starts()
      await elsewhere({ roles: [], hidden: true })
      puts.length = 0
      slow = /^PUT /
      await nameAndSave('solo')
      await elsewhere({ roles: [theirs], hidden: false })
      if (how === 'at once') breaksOnce()
      await answerAll()
      await pass(600)
      assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [[], false, ''])
    })

for (const how of ['in turn', 'at once'])
  for (const [what, second] of [['name', () => type('channel-name', 'news')], ['cooldown', () => press('channel-cooldown-15')]] as const)
    test(`settings: nothing is asked after cancel about a role in doubt that was deleted while a ${what} saved behind a name was out, ${how}`, async () => {
      await roleInDoubtOverOpen()
      slow = /^PUT /
      type('channel-name', 'solo')
      await submit('channel-name')
      await second()
      await submit('channel-name')
      await press('channel-cancel')
      room = { ...room, roles: room.roles.filter((one) => one.id !== 'red') } as never
      heard({ what: 'unrole', id: 'red' })
      await pass(300)
      if (how === 'at once') breaksOnce()
      for (let n = 0; n < 4 && waits.length > 0; n += 1) {
        await answerAll()
        await pass(50)
      }
      await pass(300)
      assert.deepEqual([rolePuts(), has('channel-name'), inWindow()], [[], false, ''])
    })

for (const how of ['in one read', 'one after the other'])
  test(`settings: two cancelled questions told in one notice both go after ok when another owner opens both channels, ${how}`, async () => {
    room = { ...room, channels: room.channels.map((one) => (['one', 'two'].includes(one.name) ? { ...one, hidden: true } : one)) } as never
    for (const name of ['one', 'two']) {
      await (name === 'one' ? openOne() : press('channel-open-two'))
      slow = null
      await press('channel-role-red')
      await saveLost('roles', NO_ANSWER[0]![1])
      await press('channel-role-red')
      slow = /^PUT /
      await press('channel-cooldown-15')
      await submit('channel-name')
      await press('channel-cancel')
    }
    scrolled = true
    await answerAll()
    await pass(300)
    assert.deepEqual([stage.shown.at(-1), whats.at(-1)], ['group-manage-notice: not saved: pick everyone or a role', '#one visibility not saved and #two visibility'])
    for (const names of how === 'in one read' ? [['one', 'two']] : [['one'], ['two']]) {
      room = { ...room, channels: room.channels.map((one) => (names.includes(one.name) ? { ...one, hidden: false } : one)) } as never
      heard({ what: 'seers' })
      await pass(300)
    }
    closeNotice()
    await pass(50)
    assert.equal(inWindow(), '')
  })

const answersWhere = async (ask: RegExp, answer: () => Response) => {
  lost = [ask, answer]
  for (const { go } of waits.splice(0, 1)) go()
  await pass(600)
  lost = null
}
test('settings: a refusal that joins a notice that is up leaves the old name to the part that was up when another owner renamed its channel', async () => {
  await openOne()
  await savedLate(picksCooldown(30))
  await press('channel-cancel')
  await press('channel-open-two')
  await picksCooldown(15)()
  await submit('channel-name')
  await press('channel-cancel')
  scrolled = true
  await answersWhere(COOLDOWN_PUT, () => says(403, { error: 'not allowed' }))
  assert.deepEqual(namedNow(), [true, '#one cooldown'])
  await renamedTo('theirs')
  slow = null
  await answersWhere(COOLDOWN_PUT, () => says(403, { error: 'not allowed' }))
  assert.deepEqual([...namedNow(), inWindow()], [true, '#one cooldown not saved and #two cooldown', '#theirs cooldown not saved: not allowed; #two cooldown not saved: not allowed'])
})
test('settings: two refusals that wait behind an error notice come up with the name another owner gave meanwhile', async () => {
  await openOne()
  await savedLate(picksCooldown(30))
  await press('channel-cancel')
  await press('channel-open-two')
  await picksCooldown(15)()
  await submit('channel-name')
  await press('channel-cancel')
  slow = /^(PUT|POST) /
  await press('manage-channel-add')
  scrolled = true
  slow = null
  lost = [/^POST /, () => says(500, { error: 'broke' })]
  waits.splice(2, 1)[0]!.go()
  await pass(600)
  await refusedNow()
  assert.deepEqual(stage.shown, ['group-manage-notice: not added: broke'])
  await renamedTo('theirs')
  closeNotice()
  await pass(50)
  assert.deepEqual([stage.shown.at(-1), whats.at(-1)], ['group-manage-notice: not saved: not allowed', '#theirs cooldown not saved and #two cooldown'])
})

const waitsForDelete = async () => {
  await openOne()
  await press('channel-delete')
  slow = /^(DELETE|PUT) /
  say('manage-channel-delete-one')
  await settle()
  slow = null
  return waits.splice(0)
}
const endsDelete = async (waiting: typeof waits, answer: () => Response, ms = 12_000) => {
  lost = [new RegExp(`^DELETE |${GROUP_READ.source}`), answer]
  waiting[0]!.go()
  await pass(ms)
  lost = null
}
const NO_DELETE_ANSWER = () => says(502, { error: 'no answer here' })
const DELETE_REFUSED = () => says(403, { error: 'not allowed' })
const COOLDOWN_LINE = 'cooldown not saved: not allowed'

for (const [by, save] of [['the button', () => submit('channel-name')], ['the keys', saveKey]] as const) {
  const refusesCooldown = async (name: string) => {
    await press(`channel-open-${name}`)
    await picksCooldown(30)()
    lost = COOLDOWN_REFUSED
    await save()
    await pass(500)
    lost = null
    await press('channel-cancel')
  }

  test(`settings: the line of a delete without an answer follows the name she gives the channel after it, saved by ${by}`, async () => {
    await endsDelete(await waitsForDelete(), NO_DELETE_ANSWER)
    await press('channel-open-one')
    type('channel-name', 'tunes')
    await save()
    await answerAll()
    await pass(500)
    assert.equal(inWindow() || inFormLine(), 'delete #tunes: no answer here')
    if (has('channel-cancel')) await press('channel-cancel')
    assert.deepEqual([inManage(), propsAt('group-manage-error')['aria-live']], ['delete #tunes: no answer here', 'off'])
  })

  test(`settings: a refused delete beside the refusal of another channel, which is at the top first, names its channel and stands behind it, saved by ${by}`, async () => {
    const waiting = await waitsForDelete()
    await refusesCooldown('two')
    const before = spansAt('group-manage-error')
    await endsDelete(waiting, DELETE_REFUSED)
    assert.deepEqual([inManage(), newAt('group-manage-error', before), stage.shown], [`#two ${COOLDOWN_LINE}; delete #one: not allowed`, ['; ', 'delete #one: not allowed'], []])
  })

  test(`settings: a refused delete that is at the top first names its channel once another channel is refused, saved by ${by}`, async () => {
    await endsDelete(await waitsForDelete(), DELETE_REFUSED)
    assert.equal(inWindow(), 'not allowed')
    await refusesCooldown('two')
    assert.equal(inManage(), `delete #one: not allowed; #two ${COOLDOWN_LINE}`)
  })

  for (const [what, answer, says7] of [['gets no answer', NO_DELETE_ANSWER, 'delete #one: no answer here'], ['is refused', DELETE_REFUSED, 'delete #one: not allowed']] as const)
    for (const first of ['one', 'two'])
      test(`settings: a delete that ${what} joins the refusal of its own channel where that stands, #${first} told first, saved by ${by}`, async () => {
        const waiting = await waitsForDelete()
        await refusesCooldown(first)
        await refusesCooldown(first === 'one' ? 'two' : 'one')
        const before = spansAt('group-manage-error').filter((one) => !one.startsWith('before '))
        await endsDelete(waiting, answer)
        const own = `${says7}, #one ${COOLDOWN_LINE}`
        const other = `#two ${COOLDOWN_LINE}`
        assert.equal(inManage(), (first === 'one' ? [own, other] : [other, own]).join('; '))
        assert.deepEqual(newAt('group-manage-error', before).filter((one) => one !== ', ' && one !== '; '), [says7])
      })
}

for (const open of [false, true])
  test(`settings: the line of a delete without an answer follows the name another owner gives the channel after it, ${open ? 'its form open' : 'no form open'}`, async () => {
    await endsDelete(await waitsForDelete(), NO_DELETE_ANSWER)
    if (open) await press('channel-open-one')
    await renamedTo('theirs')
    assert.equal(open ? inFormLine() || inWindow() : inWindow(), 'delete #theirs: no answer here')
  })

test('settings: the notice of a delete without an answer that is up keeps its words when the channel is renamed, and the line under it has the new name', async () => {
  const waiting = await waitsForDelete()
  scrolled = true
  await endsDelete(waiting, NO_DELETE_ANSWER)
  const up = stage.shown.slice()
  assert.ok(up.join().includes('delete #one: no answer here'), up.join())
  await renamedTo('theirs')
  assert.deepEqual([stage.shown, inWindow()], [up, 'delete #theirs: no answer here'])
  await closeNotice()
  assert.equal(inWindow(), 'delete #theirs: no answer here')
})

test('settings: the notice of a delete without an answer that comes up after another owner renamed the channel has the new name', async () => {
  await endsDelete(await waitsForDelete(), NO_DELETE_ANSWER)
  await renamedTo('theirs')
  assert.deepEqual([inWindow(), stage.shown], ['delete #theirs: no answer here', []])
  const turns = async (phone: boolean) => {
    stage.phone = phone
    flushSync(() => globalThis.dispatchEvent(new Event('resize')))
    await pass(100)
  }
  await turns(true)
  const up = stage.shown.slice()
  await turns(false)
  assert.deepEqual(up, ['group-manage-error: delete #theirs: no answer here'])
})
