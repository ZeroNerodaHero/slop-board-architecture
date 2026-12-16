import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'seed', '4chan')
const UA = 'boards-proto-seed/1.0'
const GAP = 1000
const TAKE = {
  v: 18,
  vg: 18,
  a: 18,
  c: 18,
  mu: 36,
  o: 36,
  g: 36,
  qst: 36,
  trv: 18,
  ck: 18,
  fit: 18,
  diy: 18
}
const ASSIGN = [
  ['tech', [['g', 0, 36]]],
  ['meta', [['qst', 0, 36]]],
  ['games', [['v', 0, 18], ['vg', 0, 18]]],
  ['anime', [['a', 0, 18], ['c', 0, 18]]],
  ['music', [['mu', 0, 36]]],
  ['auto', [['o', 0, 36]]],
  ['random', [['trv', 0, 9], ['ck', 0, 9], ['fit', 0, 9], ['diy', 0, 9]]],
  ['soc', [['trv', 9, 18], ['ck', 9, 18], ['fit', 9, 18], ['diy', 9, 18]]]
]

let nextAt = 0

async function pull(url, as) {
  const wait = nextAt - Date.now()
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
  nextAt = Date.now() + GAP
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: as, Referer: 'https://boards.4chan.org/' } })
  if (!res.ok) return null
  return res
}

function plain(html) {
  return String(html ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#0*39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\r/g, '')
    .trim()
}

function subjectOf(sub, com) {
  const text = plain(sub).replace(/\s+/g, ' ').trim()
  let stripped = text
  let prev = ''
  while (stripped && stripped !== prev) {
    prev = stripped
    stripped = stripped.replace(/^\/[a-z0-9]+\/\s*(?:[-–—:]\s*)?/i, '').trim()
  }
  if (stripped) return stripped.slice(0, 120)
  let line = plain(com).split('\n').map((item) => item.trim()).find(Boolean) ?? ''
  let prevLine = ''
  while (line && line !== prevLine) {
    prevLine = line
    line = line.replace(/^\/[a-z0-9]+\/\s*(?:[-–—:]\s*)?/i, '').trim()
  }
  return line.slice(0, 120) || 'thread'
}

function slugOf(sub) {
  return subjectOf(sub, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'thread'
}

const BLOCK = [
  /\bchild\s*porn(?:ography)?\b/i,
  /\bchildporn\b/i,
  /\bcp\b/i,
  /\blolis?\b/i,
  /\blolicon\b/i,
  /\blolita\b/i,
  /\bshotas?\b/i,
  /\bshotacon\b/i,
  /\bjailbait\b/i,
  /\bunderage\b/i,
  /\bpreteen\b/i,
  /\b(?:pedo|paedo)(?:phile|philia|s)?\b/i,
  /\bcsam\b/i,
  /\bporn(?:ography|ographic|o|star|s)?\b/i,
  /\bhentai\b/i,
  /\bnsfw\b/i,
  /\brule\s*34\b/i,
  /\bnudes?\b/i,
  /\bsex(?:ual|y|ting)?\b/i,
  /\b(?:dicks?|cocks?|pussy|pussies|cunt|cum|jizz|fetish|ecchi|ahegao|onlyfans|boobs?|tits|titties)\b/i,
  /\brap(?:e|ed|ist|ing)\b/i,
  /\bn[i1]gg(?:er|a|as|ers|uh)\b/i,
  /\bfagg?(?:ot|ots|y)?\b/i,
  /\bretard(?:ed|s)?\b/i,
  /\btrann(?:y|ies)\b/i,
  /\bkikes?\b/i,
  /\bspics?\b/i,
  /\bchinks?(?:helds?)?\b/i,
  /\bgooks?\b/i,
  /\bwetbacks?\b/i,
  /\bbeaners?\b/i,
  /\bcoons?\b/i,
  /\bjaps?\b/i
]

export function blockedText(text) {
  return BLOCK.some((re) => re.test(text))
}

export function dropThread(thread) {
  if (thread.spoiler) return true
  const text = `${plain(thread.sub)} \n ${plain(thread.com)} \n ${thread.filename || ''}`
  return blockedText(text)
}

async function catalog(board, want) {
  const res = await pull(`https://a.4cdn.org/${board}/catalog.json`, 'application/json')
  if (!res) return []
  const pages = await res.json()
  const posts = []
  for (const page of pages) {
    for (const thread of page.threads ?? []) {
      if (!thread.tim || !thread.ext || !thread.w || !thread.h) continue
      if (!/^\.(jpe?g|png|gif|webp)$/i.test(thread.ext)) continue
      if (dropThread(thread)) {
        console.log(board, 'skip', thread.no)
        continue
      }
      posts.push(thread)
      if (posts.length >= want) return posts
    }
  }
  return posts
}

async function exists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function save(board, tim, ext) {
  const dir = join(ROOT, board)
  await mkdir(dir, { recursive: true })
  const name = `${tim}${ext}`
  const thumbName = `${tim}s.jpg`
  const fullPath = join(dir, name)
  const thumbPath = join(dir, thumbName)
  if (!(await exists(fullPath))) {
    const full = await pull(`https://i.4cdn.org/${board}/${tim}${ext}`, 'image/*')
    if (!full) return null
    const fullBuf = Buffer.from(await full.arrayBuffer())
    if (fullBuf.length < 32) return null
    await writeFile(fullPath, fullBuf)
  }
  if (!(await exists(thumbPath))) {
    const thumb = await pull(`https://i.4cdn.org/${board}/${tim}s.jpg`, 'image/*')
    if (!thumb) return null
    const thumbBuf = Buffer.from(await thumb.arrayBuffer())
    if (thumbBuf.length < 32) return null
    await writeFile(thumbPath, thumbBuf)
  }
  return { name, thumbName }
}

async function main() {
const fetched = {}
for (const [board, want] of Object.entries(TAKE)) {
  const posts = await catalog(board, want)
  const saved = []
  for (const post of posts) {
    const file = await save(board, post.tim, post.ext)
    if (!file) continue
    saved.push({
      no: post.no,
      sub: subjectOf(post.sub, post.com),
      slug: slugOf(post.sub || post.com || ''),
      com: plain(post.com).slice(0, 1800),
      replies: post.replies || 0,
      images: post.images || 0,
      sticky: !!post.sticky,
      src: `/seed/4chan/${board}/${file.name}`,
      thumb: `/seed/4chan/${board}/${file.thumbName}`,
      w: post.w,
      h: post.h,
      tw: post.tn_w || post.w,
      th: post.tn_h || post.h
    })
    console.log(board, saved.length, file.name, saved[saved.length - 1].sub)
  }
  fetched[board] = saved
}

const threads = {}
for (const [ours, parts] of ASSIGN) {
  const list = []
  for (const [board, from, to] of parts) list.push(...(fetched[board] ?? []).slice(from, to))
  threads[ours] = list
  console.log('assign', ours, list.length)
}

let previous = {}
try {
  previous = JSON.parse(await readFile(join(ROOT, 'manifest.json'), 'utf8'))
} catch {
  previous = {}
}

const shots = {}
for (const board of Object.keys(TAKE)) {
  shots[board] = (fetched[board] ?? []).map((post) => ({
    src: post.src,
    thumb: post.thumb,
    w: post.w,
    h: post.h,
    tw: post.tw,
    th: post.th
  }))
}

const manifest = {
  ...previous,
  g: shots.g?.length ? shots.g : previous.g ?? [],
  o: shots.o?.length ? shots.o : previous.o ?? [],
  shots,
  threads
}
await mkdir(ROOT, { recursive: true })
await writeFile(join(ROOT, 'manifest.json'), JSON.stringify(manifest))
const counts = Object.entries(threads).map(([key, list]) => `${key}:${list.length}`).join(' ')
console.log('wrote', counts)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main()
}
