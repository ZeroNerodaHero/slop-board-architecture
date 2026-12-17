import { boardStore } from '@/app/board/store'
import { postsOf } from '@/app/board/seed-images'
import { BOARDS } from '@/contracts/model'

export type SizeClass = 'big' | 'mid' | 'small'

export interface BulletinReply {
  id: number
  who: string
  text: string
  image: { src: string; w: number; h: number } | null
}

export interface BulletinItem {
  id: string
  board: string
  slug: string
  no: number
  subject: string
  lines: string[]
  replies: number
  images: number
  views: number
  image: { src: string; w: number; h: number } | null
  thumb: { src: string; w: number; h: number } | null
  tail: BulletinReply[]
  rows: number
  chars: number
  size: SizeClass
  score: number
}

export interface BulletinWindow {
  width: number
  height: number
  seed: number
  phone?: boolean
}

export interface Placement {
  id: string
  col: number
  row: number
  colSpan: number
  rowSpan: number
  size: SizeClass
}

export interface BulletinLayout {
  cols: number
  rows: number
  cellW: number
  cellH: number
  placements: Placement[]
  items: Record<string, BulletinItem>
}

interface Cached {
  sig: string
  item: BulletinItem
}

const cache = new Map<string, Cached>()

const SEED_ORDER = ['tech', 'meta', 'games', 'anime', 'music', 'soc', 'auto', 'random']

const FILLER = new Set(['opening note', 'still here', '>same here', '>same read', '>worth a look', 'clip'])

const GAP = 6

function decode(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

function opLines(text: string): string[] {
  const out: string[] = []
  for (const raw of decode(text).replace(/\r/g, '').split('\n')) {
    const line = raw.replace(/[ \t]+/g, ' ').trim()
    if (!line && (!out.length || !out[out.length - 1])) continue
    out.push(line)
  }
  while (out.length && !out[out.length - 1]) out.pop()
  return out
}

function norm(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

function viewsOf(slug: string): number {
  let hash = 0
  for (let i = 0; i < slug.length; i += 1) hash = (hash * 33 + slug.charCodeAt(i)) >>> 0
  return 80 + (hash % 4200)
}

function seedNoOf(board: string, no: number): number {
  const bi = SEED_ORDER.indexOf(board)
  return bi < 0 ? no : no - (bi + 1) * 1_000_000_000
}

export function classify(rows: number, chars: number, hasImage: boolean): SizeClass {
  if (chars === 0) return 'small'
  if (rows >= 8 || chars >= 700 || (hasImage && (rows >= 5 || chars >= 420))) return 'big'
  if (chars <= 90 && rows <= 2 && !(hasImage && chars > 60)) return 'small'
  return 'mid'
}

function visualRows(lines: string[], width: number): number {
  let rows = 0
  for (const line of lines) rows += Math.max(1, Math.ceil(line.length / width))
  return rows
}

function buildItem(board: string, slug: string): BulletinItem | null {
  const thread = boardStore.thread(board, slug)
  const card = boardStore.threadsFor(board).active.find((item) => item.slug === slug)
  if (!thread || !card) return null
  const op = thread.posts[0]
  const seedNo = seedNoOf(board, op?.id ?? card.no)
  const seed = postsOf(board).find((item) => item.no === seedNo)
  const subject = (thread.subject || card.subject || '').trim()
  const storeText = op?.text ?? card.excerpt
  const seedText = seed?.com ?? ''
  const text = storeText.length >= seedText.length ? storeText : seedText
  let lines = opLines(text)
  const first = lines[0]
  if (first && subject && norm(first) === norm(subject)) lines = lines.slice(1)
  const chars = lines.join(' ').replace(/\s+/g, ' ').trim().length
  const rows = visualRows(lines, 60)
  const opImage = op?.images[0]
  const image = opImage
    ? { src: opImage.src, w: opImage.w || 4, h: opImage.h || 3 }
    : card.thumb
      ? { src: card.thumb, w: card.thumbW || 4, h: card.thumbH || 3 }
      : null
  const thumb = card.thumb ? { src: card.thumb, w: card.thumbW || 4, h: card.thumbH || 3 } : image
  const loadedReplies = Math.max(0, thread.posts.length - 1)
  const replies = Math.max(card.replies, loadedReplies, seed?.replies ?? 0)
  const images = Math.max(seed?.images ?? 0, thread.listedImages ?? 0, opImage ? 1 : 0)
  const tail = thread.posts
    .slice(1)
    .filter((post) => (post.text.trim() && !FILLER.has(post.text.trim())) || (post.images.length > 0 && post.id < 50_000))
    .slice(0, 6)
    .map((post) => ({
      id: post.id,
      who: post.anon ?? post.account?.name ?? '',
      text: opLines(post.text).join(' '),
      image: post.images[0] ? { src: post.images[0].src, w: post.images[0].w || 4, h: post.images[0].h || 3 } : null
    }))
  const views = viewsOf(slug)
  const id = thread.id || board + '/' + slug
  const sig = [chars, rows, replies, images, image?.src ?? '', lines.length].join(':')
  const hit = cache.get(id)
  if (hit && hit.sig === sig) return hit.item
  const size = classify(rows, chars, Boolean(image))
  const item: BulletinItem = {
    id,
    board,
    slug,
    no: seedNo,
    subject,
    lines,
    replies,
    images,
    views,
    image,
    thumb,
    tail,
    rows,
    chars,
    size,
    score: views + replies * 6
  }
  cache.set(id, { sig, item })
  return item
}

function filler(item: BulletinItem): boolean {
  if (item.slug.startsWith('replies-') || item.slug.startsWith('attachment-dump')) return true
  if (FILLER.has(item.subject.toLowerCase())) return true
  return item.chars === 0 && !item.image && !item.subject
}

export function classifiedThreads(): BulletinItem[] {
  const out: BulletinItem[] = []
  for (const board of BOARDS) {
    for (const card of boardStore.threadsFor(board.slug).active) {
      const item = buildItem(board.slug, card.slug)
      if (item && !filler(item)) out.push(item)
    }
  }
  out.sort((a, b) => b.score - a.score || a.slug.localeCompare(b.slug))
  return out
}

export function classificationCacheSize(): number {
  return cache.size
}

export function prng(seed: number): () => number {
  let a = seed >>> 0 || 0x9e3779b9
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function hashText(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

function shuffle<T>(items: T[], rand: () => number): T[] {
  const next = items.slice()
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1))
    const left = next[i]
    const right = next[j]
    if (left === undefined || right === undefined) continue
    next[i] = right
    next[j] = left
  }
  return next
}

interface Rect {
  colSpan: number
  rowSpan: number
}

interface Slot extends Rect {
  col: number
  row: number
  size: SizeClass
}

function slotSize(rect: Rect): SizeClass {
  const area = rect.colSpan * rect.rowSpan
  if (area >= 4) return 'big'
  if (area >= 2) return 'mid'
  return 'small'
}

type Cell = Rect & { x: number; y: number }

function fillBlock(x: number, y: number, w: number, h: number, rand: () => number, out: Cell[]): void {
  if (w === 2 && h === 2) {
    const roll = rand()
    if (roll < 0.42) {
      out.push({ x, y, colSpan: 2, rowSpan: 2 })
    } else if (roll < 0.64) {
      out.push({ x, y, colSpan: 2, rowSpan: 1 }, { x, y: y + 1, colSpan: 2, rowSpan: 1 })
    } else if (roll < 0.84) {
      out.push({ x, y, colSpan: 1, rowSpan: 2 }, { x: x + 1, y, colSpan: 1, rowSpan: 2 })
    } else if (roll < 0.92) {
      if (rand() < 0.5) out.push({ x, y, colSpan: 2, rowSpan: 1 }, { x, y: y + 1, colSpan: 1, rowSpan: 1 }, { x: x + 1, y: y + 1, colSpan: 1, rowSpan: 1 })
      else out.push({ x, y, colSpan: 1, rowSpan: 1 }, { x: x + 1, y, colSpan: 1, rowSpan: 1 }, { x, y: y + 1, colSpan: 2, rowSpan: 1 })
    } else {
      for (let dy = 0; dy < 2; dy += 1) for (let dx = 0; dx < 2; dx += 1) out.push({ x: x + dx, y: y + dy, colSpan: 1, rowSpan: 1 })
    }
    return
  }
  if (h === 1) {
    let cx = x
    let left = w
    while (left > 0) {
      const span = left >= 2 && rand() < 0.6 ? 2 : 1
      out.push({ x: cx, y, colSpan: span, rowSpan: 1 })
      cx += span
      left -= span
    }
    return
  }
  let cy = y
  let left = h
  while (left > 0) {
    const span = left >= 2 && rand() < 0.5 ? 2 : 1
    out.push({ x, y: cy, colSpan: 1, rowSpan: span })
    cy += span
    left -= span
  }
}

function shapesFor(cols: number, rows: number, rand: () => number): Cell[] {
  const out: Cell[] = []
  const yOff = rows % 2 === 1 && rand() < 0.5 ? 1 : 0
  const xOff = cols % 2 === 1 && rand() < 0.5 ? 1 : 0
  const yEnd = rows - ((rows - yOff) % 2)
  const xEnd = cols - ((cols - xOff) % 2)
  if (yOff) fillBlock(0, 0, cols, 1, rand, out)
  if (xOff) fillBlock(0, yOff, 1, yEnd - yOff, rand, out)
  for (let y = yOff; y < yEnd; y += 2) {
    for (let x = xOff; x < xEnd; x += 2) fillBlock(x, y, 2, 2, rand, out)
  }
  if (xEnd < cols) fillBlock(xEnd, yOff, 1, yEnd - yOff, rand, out)
  if (yEnd < rows) fillBlock(0, yEnd, cols, 1, rand, out)
  return out
}

function covers(cells: Cell[], cols: number, rows: number): boolean {
  const grid = Array.from({ length: rows }, () => Array<number>(cols).fill(0))
  for (const c of cells) {
    for (let y = c.y; y < c.y + c.rowSpan; y += 1) {
      for (let x = c.x; x < c.x + c.colSpan; x += 1) {
        const row = grid[y]
        if (!row || y >= rows || x >= cols) return false
        const was = row[x]
        if (was === undefined) return false
        row[x] = was + 1
      }
    }
  }
  return grid.every((line) => line.every((v) => v === 1))
}

function candidates(pool: BulletinItem[], size: SizeClass, used: Set<string>): BulletinItem[] {
  const exact = pool.filter((item) => item.size === size && !used.has(item.id))
  if (exact.length) return exact
  const order: SizeClass[] = size === 'big' ? ['mid', 'small'] : size === 'mid' ? ['big', 'small'] : ['mid', 'big']
  for (const alt of order) {
    const list = pool.filter((item) => item.size === alt && !used.has(item.id))
    if (list.length) return list
  }
  return pool.filter((item) => !used.has(item.id))
}

function assign(slots: Slot[], pool: BulletinItem[], rand: () => number): Map<Slot, BulletinItem> {
  const used = new Set<string>()
  const out = new Map<Slot, BulletinItem>()
  const ranked: Record<SizeClass, BulletinItem[]> = {
    big: shuffle(
      pool.filter((i) => i.size === 'big').slice(0, 14),
      rand
    ),
    mid: shuffle(
      pool.filter((i) => i.size === 'mid').slice(0, 24),
      rand
    ),
    small: shuffle(
      pool.filter((i) => i.size === 'small').slice(0, 24),
      rand
    )
  }
  const sizes: SizeClass[] = ['big', 'mid', 'small']
  for (const size of sizes) {
    for (const slot of slots.filter((s) => s.size === size)) {
      let pickFrom = ranked[size].filter((item) => !used.has(item.id))
      if (!pickFrom.length) pickFrom = candidates(pool, size, used)
      const item = pickFrom[0]
      if (!item) continue
      used.add(item.id)
      out.set(slot, item)
    }
  }
  return out
}

export function gridFor(win: BulletinWindow): { cols: number; rows: number; cellW: number; cellH: number } {
  const phone = win.phone ?? win.width < 560
  const cols = phone ? 2 : win.width < 760 ? 3 : 4
  const cellW = (win.width - GAP * (cols - 1)) / cols
  const target = phone ? Math.max(120, cellW * 0.72) : Math.max(128, Math.min(176, cellW * 0.74))
  let rows: number
  if (phone || win.height <= 0) {
    rows = phone ? 7 : 4
  } else {
    rows = Math.max(2, Math.round((win.height + GAP) / (target + GAP)))
  }
  const cellH = win.height > 0 && !phone ? (win.height - GAP * (rows - 1)) / rows : target
  return { cols, rows, cellW, cellH }
}

export function composeBulletin(win: BulletinWindow): BulletinLayout {
  const { cols, rows, cellW, cellH } = gridFor(win)
  const pool = classifiedThreads()
  const rand = prng((win.seed >>> 0) * 2654435761 + cols * 31 + rows)
  let rects: Cell[] = []
  for (let attempt = 0; attempt < 20; attempt += 1) {
    rects = shapesFor(cols, rows, rand)
    if (covers(rects, cols, rows)) break
  }
  if (!covers(rects, cols, rows)) {
    rects = []
    for (let y = 0; y < rows; y += 1) for (let x = 0; x < cols; x += 1) rects.push({ x, y, colSpan: 1, rowSpan: 1 })
  }
  const slots: Slot[] = rects
    .map((rect) => ({ col: rect.x + 1, row: rect.y + 1, colSpan: rect.colSpan, rowSpan: rect.rowSpan, size: slotSize(rect) }))
    .sort((a, b) => a.row - b.row || a.col - b.col)
  const chosen = assign(slots, pool, rand)
  const placements: Placement[] = []
  const items: Record<string, BulletinItem> = {}
  for (const slot of slots) {
    const item = chosen.get(slot)
    if (!item) continue
    placements.push({ id: item.id, col: slot.col, row: slot.row, colSpan: slot.colSpan, rowSpan: slot.rowSpan, size: slot.size })
    items[item.id] = item
  }
  return { cols, rows, cellW, cellH, placements, items }
}
