import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { setStage } from './fake-page.ts'

await setStage([[/\/(ExternalLink|MediaBox)\.tsx$/, "export const siteOf = () => ''; export const ExternalLink = () => null; export const MediaBox = () => null"]], '/')
const { embedOf } = await import('../src/shared-components/ChatEmbeds.tsx')
const { PLAYERS } = await import('../src/shared-components/player-hosts.ts')

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const LINKS = [
  'https://www.youtube.com/watch?v=jNQXAC9IVRw',
  'https://youtu.be/jNQXAC9IVRw?t=5',
  'https://www.youtube.com/shorts/jNQXAC9IVRw',
  'https://vimeo.com/22439234',
  'https://www.twitch.tv/somebody',
  'https://www.twitch.tv/videos/123',
  'https://www.twitch.tv/somebody/clip/GoodClip',
  'https://clips.twitch.tv/GoodClip',
  'https://streamable.com/moo',
  'https://www.tiktok.com/@somebody/video/123'
]
const CASES = JSON.parse(read('./video-link-cases.json')) as { link: string; player: string | null }[]
const policies = (path: string) => [...read(path).matchAll(/default-src [^"]+/g)].map(([policy]) => new Map(policy.split(';').map((part) => part.trim().split(/\s+/)).map(([name, ...values]) => [name, values])))
const FILES: [string, number][] = [
  ['../Caddyfile', 1],
  ['../Caddyfile.edge', 2],
  ['../../desktop/src-tauri/tauri.conf.json', 1]
]

test('the players the page builds are the hosts on the list, each used', () => {
  const used = new Set(LINKS.map((link) => new URL(embedOf(link)!.player!).origin))
  assert.deepEqual([...used].sort(), Object.values(PLAYERS).sort())
  assert.doesNotMatch(read('../src/shared-components/ChatEmbeds.tsx'), /https:\/\//, 'a player host goes in player-hosts.ts')
})

for (const [path, count] of FILES)
  test(`${path} frames exactly those hosts and turnstile`, () => {
    const found = policies(path)
    assert.equal(found.length, count)
    for (const policy of found) {
      assert.deepEqual([...policy.get('frame-src')!].sort(), ['https://challenges.cloudflare.com', ...Object.values(PLAYERS)].sort())
      assert.deepEqual(policy.get('img-src'), ["'self'", 'data:', 'blob:'])
      assert.deepEqual(policy.get('default-src'), ["'self'"])
      for (const name of ['script-src', 'connect-src']) for (const host of Object.values(PLAYERS)) assert.ok(!policy.get(name)!.includes(host), `${name} has ${host}`)
    }
  })

test('a link opens the video it names, or stays a link', () => {
  assert.deepEqual(CASES.map(({ link }) => ({ link, player: embedOf(link)?.player ?? null })), CASES)
})

test('a dailymotion link has no player and stays a link', () => {
  for (const link of ['https://www.dailymotion.com/video/xc7hqh6', 'https://dai.ly/xc7hqh6']) assert.equal(embedOf(link), null, link)
})

test('a sealed line hands its players no picture', () => {
  for (const path of ['ChatPanel', 'FriendChat']) assert.match(read(`../src/shared-components/${path}.tsx`), /<ChatEmbeds text=\{[\w.]+\} card=\{line\.sealed \? null : line\.embed\} \/>/, path)
})
