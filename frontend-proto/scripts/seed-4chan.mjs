import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'seed', '4chan')
const BOARDS = ['g', 'o']
const WANT = 40
const UA = 'boards-proto-seed/1.0'
const GAP = 1000
let nextAt = 0

async function pull(url, as) {
  const wait = nextAt - Date.now()
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
  nextAt = Date.now() + GAP
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: as, Referer: 'https://boards.4chan.org/' } })
  if (!res.ok) return null
  return res
}

async function catalog(board) {
  const res = await pull(`https://a.4cdn.org/${board}/catalog.json`, 'application/json')
  if (!res) return []
  const pages = await res.json()
  const posts = []
  for (const page of pages) {
    for (const thread of page.threads ?? []) {
      if (!thread.tim || !thread.ext || !thread.w || !thread.h) continue
      if (thread.ext === '.webm') continue
      posts.push(thread)
      if (posts.length >= WANT) return posts
    }
  }
  return posts
}

async function save(board, tim, ext) {
  const fullUrl = `https://i.4cdn.org/${board}/${tim}${ext}`
  const thumbUrl = `https://i.4cdn.org/${board}/${tim}s.jpg`
  const full = await pull(fullUrl, 'image/*')
  const thumb = await pull(thumbUrl, 'image/*')
  if (!full || !thumb) return null
  const fullBuf = Buffer.from(await full.arrayBuffer())
  const thumbBuf = Buffer.from(await thumb.arrayBuffer())
  if (fullBuf.length < 32 || thumbBuf.length < 32) return null
  const dir = join(ROOT, board)
  await mkdir(dir, { recursive: true })
  const name = `${tim}${ext}`
  const thumbName = `${tim}s.jpg`
  await writeFile(join(dir, name), fullBuf)
  await writeFile(join(dir, thumbName), thumbBuf)
  return { name, thumbName }
}

const manifest = { g: [], o: [] }
for (const board of BOARDS) {
  const posts = await catalog(board)
  for (const post of posts) {
    const saved = await save(board, post.tim, post.ext)
    if (!saved) continue
    manifest[board].push({
      src: `/seed/4chan/${board}/${saved.name}`,
      thumb: `/seed/4chan/${board}/${saved.thumbName}`,
      w: post.w,
      h: post.h,
      tw: post.tn_w || post.w,
      th: post.tn_h || post.h
    })
    console.log(board, manifest[board].length, saved.name)
  }
}
await mkdir(ROOT, { recursive: true })
await writeFile(join(ROOT, 'manifest.json'), JSON.stringify(manifest))
console.log('wrote', join(ROOT, 'manifest.json'), 'g', manifest.g.length, 'o', manifest.o.length)
