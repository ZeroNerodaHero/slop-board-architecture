import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'

import { createElement } from 'react'
import { flushSync } from 'react-dom'

import { leave, openPage, setStage, settle } from './fake-page.ts'

interface Dialog {
  name: string
  them: { kid: string }
  verified: boolean
  onVerify: (sure: boolean) => void
  onClose: () => void
}
const seen = { dialog: null as Dialog | null, press: {} as Record<string, () => void> }
Object.assign(globalThis, { seen })

await setStage(
  [
    [/\/Button\.tsx$/, "export const buttonClassName = () => ''; export const Button = ({ id, onClick }) => { globalThis.seen.press[id] = onClick; return null }"],
    [/\/Tooltip\.tsx$/, "export const Tooltip = ({ children }) => { globalThis.seen.press[children.props.id] = children.props.onClick; return null }"],
    [/\/ChatEmbeds\.tsx$/, 'export const embedOf = () => null'],
    [/\/ColorPop\.tsx$/, 'export const popFocusables = () => []; export const ColorPop = ({ children }) => children'],
    [/\/(ConfirmDialog|TurnOffChat|ShieldOptinScreen)\.tsx$/, 'const none = () => null; export { none as ConfirmDialog, none as TurnOffChat, none as ShieldOptinScreen }'],
    [/\/SafetyCodeDialog\.tsx$/, 'export const SafetyCodeDialog = (props) => { useEffect(() => { globalThis.seen.dialog = props; return () => void (globalThis.seen.dialog = null) }); return null }']
  ],
  '/'
)

const { store } = await import('../src/infra/store.ts')
const { dmThreadsAtom, patchThread } = await import('../src/infra/atoms/dm-atoms.ts')
const { shieldConfigAtom, shieldDmsAtom, shieldStateAtom } = await import('../src/infra/atoms/shield-state.ts')
const { KeysChangedNotice } = await import('../src/shared-components/shield/KeysChangedNotice.tsx')
const { ShieldToggle } = await import('../src/shared-components/shield/ShieldToggle.tsx')
const { useAtomValue } = await import('jotai')
const { derive, publicOf, toWire } = await import('../src/infra/shield/keys.ts')
const { newPhrase } = await import('../src/infra/shield/phrase.ts')

const BEN = '22222222-2222-4222-8222-222222222222'
const key = () => toWire(publicOf(derive(newPhrase(), BEN), BEN, 1))
const thread = () => store.get(dmThreadsAtom).ben!
const Notice = () => createElement(KeysChangedNotice, { name: 'ben', them: useAtomValue(dmThreadsAtom).ben?.keys?.them ?? null })
const Header = () => createElement(ShieldToggle, { name: 'ben', className: '', size: 16 })
const press = async (id: string) => {
  flushSync(() => seen.press[id]!())
  await settle()
}
const pressed = async (ids: readonly string[]) => {
  for (const id of ids) await press(id)
  for (let i = 0; i < 500 && !seen.dialog; i++) await new Promise((done) => setTimeout(done, 5))
}
const patch = async (more: Parameters<typeof patchThread>[1]) => {
  flushSync(() => patchThread('ben', more))
  await settle()
}

afterEach(() => leave())

for (const [what, page, buttons, verified] of [
  ['the words about new keys', Notice, ['friend-chat-keys-compare'], false],
  ['the shield', Header, ['friend-chat-shield', 'friend-chat-safety-code'], true]
] as const)
  test(`the code opened from ${what} stays while the key moves`, async () => {
    const [first, next] = [key(), key()]
    store.set(shieldConfigAtom, { enabled: { keys: true, dms: true, media: false, groups: false, unfurl: false, passkeys: false, link: false, optin: false }, allowed: true, moderation_keys: [], rp_id: 'localhost' } as never)
    store.set(shieldStateAtom, 'ready')
    assert.equal(store.get(shieldDmsAtom), true)
    store.set(dmThreadsAtom, { ben: { lines: [], loaded: true, start: true, failed: false, shield: { on: true, by: null, at: null }, keys: { me: 'me', them: first }, verified, keysChanged: !verified } })
    await openPage('/', { '/': page })
    await pressed(buttons)
    const opened = seen.dialog?.them
    assert.deepEqual([opened?.kid, seen.dialog?.verified], [first.kid, verified])
    await patch({ keys: { me: 'me', them: next } })
    assert.equal(seen.dialog?.them, opened)
    assert.equal(seen.dialog?.verified, false)
    await patch({ keys: { me: 'me', them: null } })
    assert.equal(seen.dialog?.them, opened)
    await patch({ keys: { me: 'me', them: next }, keysChanged: false })
    seen.dialog!.onVerify(true)
    for (let i = 0; i < 50 && !thread().keysChanged; i++) await settle()
    assert.deepEqual([!!thread().verified, thread().keysChanged], [false, true])
    flushSync(() => seen.dialog!.onClose())
    await settle()
    assert.equal(seen.dialog, null)
    await pressed(buttons)
    assert.equal(seen.dialog?.them.kid, next.kid)
  })
