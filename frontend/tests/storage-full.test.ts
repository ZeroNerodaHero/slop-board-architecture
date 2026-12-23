import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { beforeEach, test } from 'node:test'

registerHooks({
  resolve: (specifier, context, next) => next(/^\.\/voice-\w+$/.test(specifier) ? `${specifier}.ts` : specifier, context)
})
await import('./alias.ts')

const kept = new Map<string, string>()
let full = false
let refused = false

class Storage {
  getItem(key: string) {
    return kept.get(key) ?? null
  }
  setItem(key: string, text: string) {
    if (full) throw new DOMException('no room', 'QuotaExceededError')
    kept.set(key, text)
  }
  removeItem(key: string) {
    kept.delete(key)
  }
}

const browser = new Storage()
const reach = {
  configurable: true,
  get() {
    if (refused) throw new DOMException('not allowed', 'SecurityError')
    return browser
  }
}
const heard = new EventTarget()
const window = Object.assign(heard, { Storage, location: new URL('http://localhost/'), matchMedia: () => ({ matches: false }) })
Object.defineProperty(window, 'localStorage', reach)
Object.defineProperty(globalThis, 'localStorage', reach)
Object.assign(globalThis, {
  __BUILD__: 'test',
  window,
  location: window.location,
  document: Object.assign(new EventTarget(), {
    visibilityState: 'visible',
    documentElement: { style: { setProperty: () => undefined, removeProperty: () => undefined }, dataset: {} }
  })
})

const BOB = { id: 'b', name: 'bob', avatar: null, verified: true, bio: '', presence: 'online' as const }
const row = (name: string) => ({ ...BOB, id: name, name, unread: 0, last: null, shield_on: false })
let gate: Promise<void> | null = null
let down = false
globalThis.fetch = (async (input: string | URL | Request) => {
  const path = new URL(String(input), 'http://localhost').pathname
  if (path === '/api/me') return Response.json({ id: null, name: null })
  if (path === '/api/dms') {
    const broken = down
    await gate
    return broken ? Response.json({ error: 'down' }, { status: 500 }) : Response.json([row('bob'), row('cat')])
  }
  if (path.startsWith('/api/dm/')) return Response.json({ name: path.slice(8), friends: true, lines: [] })
  return Response.json([])
}) as typeof fetch

const { store } = await import('../src/infra/store.ts')
const { meAtom } = await import('../src/infra/atoms/auth-atoms.ts')
const dms = await import('../src/infra/atoms/dm-atoms.ts')
const layout = await import('../src/infra/atoms/chat-layout-atoms.ts')
const settings = await import('../src/infra/atoms/settings-atoms.ts')
const sounds = await import('../src/infra/atoms/sound-atoms.ts')
const follows = await import('../src/infra/atoms/follow-atoms.ts')
const userModal = await import('../src/infra/atoms/user-modal-atoms.ts')
const voice = await import('../src/infra/atoms/voice-atoms.ts')
const pip = await import('../src/infra/atoms/voice-pip-atoms.ts')
const heardLevels = await import('../src/infra/atoms/voice-state.ts')

const shown = (atom: Parameters<typeof store.get>[0]) => {
  const stop = store.sub(atom, () => undefined)
  const value = store.get(atom)
  stop()
  return value
}

const otherTab = (key: string, text: string) => {
  kept.set(key, text)
  heard.dispatchEvent(Object.assign(new Event('storage'), { key, newValue: text, storageArea: browser }))
}

async function enter(name: string | null) {
  dms.closeAllDms()
  store.set(meAtom, name)
  await dms.loadDms()
}

beforeEach(async () => {
  await enter(null)
  full = false
  refused = false
  gate = null
  down = false
  kept.clear()
})

const windowOf = () => ({ open: store.get(dms.dmOpenAtom), active: store.get(dms.dmActiveAtom) })

for (const [what, block] of [
  ['full', () => (full = true)],
  ['refused', () => (refused = true)]
] as const) {
  test(`a direct message opens while the browser storage is ${what}`, async () => {
    block()
    await enter('ann')
    dms.openDm(BOB)
    assert.deepEqual(windowOf(), { open: true, active: 'bob' })
    dms.selectDm('cat')
    assert.deepEqual(windowOf(), { open: true, active: 'cat' })
    dms.hideDms()
    assert.deepEqual(windowOf(), { open: false, active: 'cat' })
  })

  test(`every setting still changes and stays changed while the browser storage is ${what}`, async () => {
    block()
    const box = { x: 1, y: 2, w: 300, h: 400 }
    const changes: [string, () => unknown, () => unknown, unknown][] = [
      ['chat box', () => layout.keepDmBox(box), layout.keptDmBox, box],
      ['panel side', () => settings.setPanelSide('right'), () => shown(settings.panelSideAtom), 'right'],
      ['sidebar list', () => settings.setSidebarListOn('friends', false), () => (shown(settings.sidebarListsAtom) as { on: boolean }[])[0]!.on, false],
      ['sidebar share', () => settings.setSidebarShares({ groups: 3 }), () => (shown(settings.sidebarSharesAtom) as { groups: number }).groups, 3],
      ['sidebar fold', () => settings.setSidebarFolded('groups', true), () => (shown(settings.sidebarFoldsAtom) as { groups: boolean }).groups, true],
      ['members', () => store.set(settings.roomMembersOpenAtom, false), () => shown(settings.roomMembersOpenAtom), false],
      ['messages', () => settings.setMessagesEnabled(true), () => shown(settings.messagesEnabledAtom), true],
      ['timings', () => settings.setTimingsEnabled(true), () => shown(settings.timingsEnabledAtom), true],
      ['perf', () => settings.setPerfMode('extended'), () => shown(settings.perfModeAtom), 'extended'],
      ['chat style', () => settings.setChatStyle('log'), () => shown(settings.chatStyleAtom), 'log'],
      ['link warning', () => settings.setLinkWarning(false), () => shown(settings.linkWarningAtom), false],
      ['embeds', () => settings.setShowEmbeds(false), () => shown(settings.showEmbedsAtom), false],
      ['shield previews', () => settings.setShieldPreviews(false), () => shown(settings.shieldPreviewsAtom), false],
      ['profile popup', () => settings.setProfilePopupEnabled(false), () => shown(settings.profilePopupEnabledAtom), false],
      ['theme', () => settings.setTheme({ kind: 'preset', name: 'light' }), () => shown(settings.themeAtom), { kind: 'preset', name: 'light' }],
      ['text size', () => settings.setTextSize(125), () => shown(settings.textSizeAtom), 125],
      ['shape', () => settings.setShape('block'), () => shown(settings.shapeAtom), 'block'],
      ['guest follow', () => follows.follow('dan'), () => (shown(follows.followingNamesAtom) as Set<string>).has('dan'), true],
      ['settings tab', () => userModal.pickTab('voice'), () => shown(userModal.userTabAtom), 'voice'],
      ['sound volume', () => sounds.setSoundVolume('notification', 30), () => shown(sounds.soundVolumeAtoms.notification), 30],
      ['microphone', () => voice.setVoiceInput('mic-2'), () => shown(voice.voiceInputAtom), 'mic-2'],
      ['noise', () => voice.setVoiceIsolation(false), () => shown(voice.voiceIsolationAtom), false],
      ['voice gate', () => voice.setVoiceGate(-20), () => shown(voice.voiceGateAtom), -20],
      ['voice key', () => voice.setVoicePttKey('KeyV'), () => shown(voice.voicePttKeyAtom), 'KeyV'],
      ['call window folded', () => store.set(pip.voicePipCollapsedAtom, true), () => shown(pip.voicePipCollapsedAtom), true],
      ['call window place', () => store.set(pip.voicePipAtAtom('ann'), { right: 5 }), () => shown(pip.voicePipAtAtom('ann')), { right: 5 }],
      ['heard level', () => heardLevels.setHeardLevel('u1', { volume: 40 }), () => (shown(heardLevels.voiceHeardAtom) as Record<string, { volume: number }>).u1?.volume, 40]
    ]
    for (const [name, change, now, want] of changes) {
      await change()
      assert.deepEqual(now(), want, name)
      assert.deepEqual(now(), want, `${name}, shown again`)
    }
  })
}

test('a setting is stored again once there is room', () => {
  settings.setChatStyle('log')
  full = true
  settings.setChatStyle('blocks')
  assert.equal(kept.get('settings.chatStyle'), '"log"')
  assert.equal(shown(settings.chatStyleAtom), 'blocks')
  full = false
  settings.setChatStyle('bubbles')
  assert.equal(kept.get('settings.chatStyle'), '"bubbles"')
  assert.equal(shown(settings.chatStyleAtom), 'bubbles')
})

test('a newer value from another tab wins over one that could not be stored', () => {
  settings.setChatStyle('log')
  full = true
  settings.setChatStyle('blocks')
  kept.set('settings.chatStyle', '"bubbles"')
  assert.equal(shown(settings.chatStyleAtom), 'bubbles')
  const stop = store.sub(settings.chatStyleAtom, () => undefined)
  settings.setChatStyle('blocks')
  assert.equal(store.get(settings.chatStyleAtom), 'blocks')
  otherTab('settings.chatStyle', '"log"')
  assert.equal(store.get(settings.chatStyleAtom), 'log')
  stop()
  assert.equal(shown(settings.chatStyleAtom), 'log')
})

for (const [what, block] of [
  ['working', () => undefined],
  ['full', () => (full = true)],
  ['refused', () => (refused = true)]
] as const) {
  test(`with the storage ${what}, one account never gets the messages window of another`, async () => {
    block()
    await enter('ann')
    dms.openDm(BOB)
    await enter(null)
    assert.deepEqual(windowOf(), { open: false, active: null })
    await enter('eve')
    assert.deepEqual(windowOf(), { open: false, active: null })
    assert.equal(layout.keptDmWindow('ann'), null)
    await enter('ann')
    assert.deepEqual(windowOf(), { open: false, active: null })
    dms.openDm(BOB)
    dms.closeAllDms()
    store.set(meAtom, null)
    await enter('ann')
    assert.deepEqual(windowOf(), { open: true, active: 'bob' })

    let open!: () => void
    gate = new Promise((done) => (open = done))
    const late = dms.loadDms()
    dms.closeAllDms()
    store.set(meAtom, 'eve')
    open()
    await late
    gate = null
    assert.deepEqual(store.get(dms.dmsAtom), [])
    assert.deepEqual(windowOf(), { open: false, active: null })
    down = true
    await dms.loadDms()
    assert.deepEqual(windowOf(), { open: false, active: null })
    assert.equal(layout.keptDmWindow('eve'), null)
    down = false
    await dms.loadDms()
    assert.deepEqual(windowOf(), { open: false, active: null })
    assert.equal(layout.keptDmWindow('ann'), null)
  })
}

test('every stored setting goes through the guarded storage', () => {
  const src = new URL('../src/', import.meta.url)
  const bare = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file) && readFileSync(new URL(file, src), 'utf8').includes('atomWithStorage'))
  assert.deepEqual(bare, ['infra/stored-atom.ts'])
})
