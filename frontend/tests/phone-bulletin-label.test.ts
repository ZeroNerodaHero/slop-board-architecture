import assert from 'node:assert/strict'
import { after, mock, test } from 'node:test'

import { leave, openPage, pass, setStage } from './fake-page.ts'

const MINUTE = 60_000
const NOW = Date.parse('2026-01-10T00:00:00Z')
mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: NOW })

const story = (slug: string, by: string | null, mins: number, subject = slug) => ({
  id: `tech/${slug}`, board: 'tech', color: 'red', slug, opNum: 7, at: NOW - mins * MINUTE, by, subject, lines: ['first words'], said: 'first words',
  replies: 0, views: 0, image: null, video: false, tail: [], rows: 1, chars: 11, size: 'small'
})
const stories = [story('lead', 'ann', 3), story('left half', null, 0), story('right half', 'a_very_long_writer_name', 59), story('left ad', null, 60), story('right ad', 'bob', 6 * 24 * 60), story('small', null, 23 * 60, '')]
Object.assign(globalThis, { stories })

await setStage(
  [
    [/\/bulletin-window\.ts$/, `export const useBulletinSource = () => ({ pool: globalThis.stories, held: globalThis.stories, show: 'tiles', failure: null, retry: () => undefined, settle: () => undefined })`],
    [/\/GeneratedAvatar\.tsx$/, 'export const GeneratedAvatar = () => null']
  ],
  '/'
)

interface Drawn {
  textContent: string
  setAttribute: (name: string, value: unknown) => void
}
const drawn: { name: string; node: Drawn; said: Map<string, string> }[] = []
const make = document.createElement.bind(document) as unknown as (name: string) => Drawn
Object.assign(document, {
  createElement: (name: string) => {
    const node = make(name)
    const said = new Map<string, string>()
    node.setAttribute = (key, value) => void said.set(key, String(value))
    drawn.push({ name, node, said })
    return node
  }
})
const labels = () => drawn.filter(({ name }) => name === 'a').map(({ said }) => said.get('aria-label'))

const { PhoneBulletin } = await import('../src/app/home/phone-bulletin.tsx')
after(() => leave())

test('a phone bulletin card is heard with its title, writer and age, and the age keeps up', async () => {
  await openPage('/', { '/': PhoneBulletin })
  assert.deepEqual(labels().toSorted(), [
    'open thread: first words, anon, 23h',
    'open thread: lead, ann, 3m',
    'open thread: left ad, anon, 1h',
    'open thread: left half, anon, now',
    'open thread: right ad, bob, 6d',
    'open thread: right half, a_very_long_writer_name, 59m'
  ])
  await pass(MINUTE)
  const now = labels()
  for (const label of ['open thread: lead, ann, 4m', 'open thread: left half, anon, 1m', 'open thread: right half, a_very_long_writer_name, 1h']) assert.ok(now.includes(label), `${label} in ${now.join(' | ')}`)
  const ages = drawn.filter(({ name }) => name === 'time').map(({ node }) => node.textContent.trim())
  assert.deepEqual(now.map((label) => label?.split(', ').at(-1)).toSorted(), ages.toSorted())
})
