import { postLead } from '@/app/board/lead'
import { dropBracketedUrls, greenLine, plainSnippet } from '@/app/board/post-format'
import { allows, type BoardFilters } from '@/contracts/board-filters'
import type { FeedPost, ThreadCard } from '@/contracts/model'
import { cardWords } from '@/shared-components/text-bound'

type SizeClass = 'big' | 'mid' | 'small'

interface BulletinReply {
  id: number
  text: string
  green: boolean
  image: string | null
  aspect?: number
  video: boolean
}

export interface ReplyRow {
  id: number
  text: string
  green: boolean
  picture: boolean
}

export interface CardBody {
  own: string[]
  replies: ReplyRow[]
}

export interface BulletinItem {
  id: string
  board: string
  color: string
  slug: string
  opNum: number
  at: number
  by: string | null
  subject: string
  lines: string[]
  breaks?: string
  said: string
  replies: number
  views: number
  image: string | null
  aspect?: number
  video: boolean
  tail: BulletinReply[]
  rows: number
  chars: number
  size: SizeClass
}

interface BulletinWindow {
  width: number
  height: number
  seed: number
  phone: boolean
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
  fit: boolean
}

const GAP = 6
const RANKED: Record<SizeClass, number> = { big: 14, mid: 24, small: 24 }
const NEWCOMERS = 3
export const FRAME = 14
export const REPLY_GAP = 3
const POSTER_SLACK = 12

function opLines(text: string, max: number): string[] {
  const out: string[] = []
  for (const raw of plainSnippet(text, max).split('\n')) {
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

function classify(rows: number, chars: number, hasImage: boolean): SizeClass {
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

function buildItem(card: ThreadCard, replies: FeedPost[], color: string): BulletinItem {
  const subject = card.subject.trim()
  const text = card.opText ?? card.excerpt
  const glyphs = [...text]
  const bound = cardWords(text)
  let lines = opLines(bound.text, glyphs.length + 1)
  let head = opLines(glyphs.slice(0, 140).join(''), 140)
  const first = lines[0]
  if (first && subject && norm(first) === norm(subject)) {
    lines = lines.slice(1)
    head = head.slice(1)
  }
  const chars = head.join(' ').replace(/\s+/g, ' ').trim().length
  const rows = visualRows(head, 60)
  const image = card.thumb
  const tail = replies
    .filter((post) => post.text.trim() || postLead(post).thumb)
    .slice(0, 6)
    .map((post) => {
      const { thumb, video } = postLead(post)
      return { id: post.postId, ...replyWords(opLines(post.text, 280)), image: thumb, aspect: post.images.find((image) => image.src === thumb)?.aspect, video }
    })
  return {
    id: idOf(card),
    board: card.board,
    color,
    slug: card.slug,
    opNum: card.opNum,
    at: card.createdAt,
    by: card.opName ?? null,
    subject,
    lines,
    breaks: bound.className,
    said: text,
    replies: card.replies,
    views: card.views,
    image,
    aspect: card.thumbAspect,
    video: Boolean(card.video),
    tail,
    rows,
    chars,
    size: classify(rows, chars, Boolean(image))
  }
}

const idOf = ({ board, slug }: Pick<ThreadCard, 'board' | 'slug'>) => `${board}/${slug}`

export const NONE_HIDDEN: ReadonlySet<string> = new Set()

export function hiddenThreads(cards: ThreadCard[], filters: BoardFilters): ReadonlySet<string> {
  if (filters.words.length === 0) return NONE_HIDDEN
  const out = cards.filter((card) => {
    const text = card.opText ?? card.excerpt
    return !allows(filters, `${card.subject} ${plainSnippet(text, text.length + 1)}`)
  })
  return out.length > 0 ? new Set(out.map(idOf)) : NONE_HIDDEN
}

export function allowedPosts(feed: FeedPost[], filters: BoardFilters): FeedPost[] {
  return filters.words.length === 0 ? feed : feed.filter((post) => allows(filters, plainSnippet(post.text, 280)))
}

export function itemAllowed({ subject, lines, tail }: BulletinItem, filters: BoardFilters): boolean {
  return filters.words.length === 0 || allows(filters, [subject, ...lines, ...tail.map((reply) => reply.text)].join(' '))
}

export function classifiedThreads(boards: { color: string; cards: ThreadCard[] }[], feed: FeedPost[], hidden = NONE_HIDDEN): BulletinItem[] {
  const replies = new Map<string, FeedPost[]>()
  for (const post of feed) {
    if (post.kind !== 'reply') continue
    const key = idOf(post)
    replies.set(key, [...(replies.get(key) ?? []), post])
  }
  return boards
    .flatMap(({ color, cards }) => cards.filter((card) => !hidden.has(idOf(card))).map((card) => buildItem(card, replies.get(idOf(card)) ?? [], color)))
    .sort((a, b) => b.replies - a.replies || a.slug.localeCompare(b.slug))
}

function clean(line: string): string {
  return dropBracketedUrls(line).replace(/https?:\/\/\S+/g, '').replace(/[ \t]+/g, ' ').trim()
}

function replyWords(lines: string[]): { text: string; green: boolean } {
  const said = lines.map((line) => clean(line.replace(/^(>>\d+\s*)+/, ''))).filter(Boolean)
  const text = said
    .map((line) => line.replace(/^(?:>>\d+|>|\s)+/, ''))
    .filter(Boolean)
    .join(' ')
  return { text, green: said.length > 0 && said.every(greenLine) }
}

export function bodyOf(item: BulletinItem): CardBody {
  const own = item.lines.map(clean).filter(Boolean)
  if (own.length >= 3) return { own, replies: [] }
  const replies = item.tail.filter((reply) => reply.text).map(({ id, text, green, image }) => ({ id, text, green, picture: image !== null }))
  return { own, replies }
}

export function replyNumber(id: number): string {
  return '0x' + id.toString(16)
}

export function replyGap(body: CardBody): number {
  return body.own.length && body.replies.length ? REPLY_GAP : 0
}

export function posterHeight({ avail, least, ownRows, replies, ownLine, line }: { avail: number; least: number; ownRows: number; replies: number; ownLine: number; line: number }): number {
  const own = Math.min(ownRows, 2)
  const rows = Math.min(replies, 2 - own)
  const words = own * ownLine + rows * line + (own && rows ? REPLY_GAP : 0)
  return Math.min(avail, Math.round(Math.max(least, avail - POSTER_SLACK - words)))
}

export interface ReplyFit {
  rows: number
  ownMax: number | null
}

export function replyFit({ box, own, ownLine, line, count }: { box: number; own: number; ownLine: number; line: number; count: number }): ReplyFit {
  if (own > box + 0.5) return { rows: 0, ownMax: Math.floor(box / ownLine) * ownLine }
  const room = box - own - (own > 0 ? REPLY_GAP : 0)
  return { rows: Math.max(0, Math.min(count, Math.floor((room + 0.5) / line))), ownMax: null }
}

export function isStill(item: BulletinItem, pic: string): boolean {
  return [item, ...item.tail].some((one) => one.video && one.image === pic)
}

export function shapeOf(item: BulletinItem, pic: string): number | null {
  return [item, ...item.tail].find((one) => one.image === pic && one.aspect)?.aspect ?? null
}

export function gallery(item: BulletinItem): string[] {
  const out: string[] = []
  for (const pic of [item.image, ...item.tail.map((reply) => reply.image)]) {
    if (pic && !out.includes(pic)) out.push(pic)
  }
  return out
}

function prng(seed: number): () => number {
  let a = seed >>> 0 || 0x9e3779b9
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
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
      pool.filter((i) => i.size === 'big').slice(0, RANKED.big),
      rand
    ),
    mid: shuffle(
      pool.filter((i) => i.size === 'mid').slice(0, RANKED.mid),
      rand
    ),
    small: shuffle(
      pool.filter((i) => i.size === 'small').slice(0, RANKED.small),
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

function gridFor(win: BulletinWindow): { cols: number; rows: number; cellW: number; cellH: number } {
  const { phone } = win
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

function slotsOf(win: BulletinWindow): { grid: ReturnType<typeof gridFor>; slots: Slot[]; rand: () => number } {
  const grid = gridFor(win)
  const { cols, rows } = grid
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
  return { grid, slots, rand }
}

export function bulletinFrame(win: BulletinWindow): BulletinLayout {
  const { grid, slots } = slotsOf(win)
  const placements = slots.map((slot, i) => ({ id: `slot-${i}`, col: slot.col, row: slot.row, colSpan: slot.colSpan, rowSpan: slot.rowSpan, size: slot.size }))
  return { ...grid, placements, items: {}, fit: false }
}

function spread(total: number, parts: number): number[] {
  return Array.from({ length: parts }, (_, i) => Math.floor(total / parts) + (i < total % parts ? 1 : 0))
}

function fittedSlots(cols: number, rows: number, count: number): { rows: number; slots: Slot[] } {
  const bands = Math.ceil(count / cols)
  const tall = bands * 2 <= rows ? 2 : 1
  const slots: Slot[] = []
  spread(count, bands).forEach((inBand, band) => {
    let col = 1
    for (const colSpan of spread(cols, inBand)) {
      const rect = { colSpan, rowSpan: tall }
      slots.push({ col, row: band * tall + 1, ...rect, size: slotSize(rect) })
      col += colSpan
    }
  })
  return { rows: bands * tall, slots }
}

export function composeBulletin(win: BulletinWindow, pool: BulletinItem[]): BulletinLayout {
  const shaped = slotsOf(win)
  const { grid, rand } = shaped
  const fit = pool.length > 0 && pool.length < shaped.slots.length
  const { rows, slots } = fit ? fittedSlots(grid.cols, grid.rows, pool.length) : { rows: grid.rows, slots: shaped.slots }
  const chosen = assign(slots, pool, rand)
  const placements: Placement[] = []
  const items: Record<string, BulletinItem> = {}
  for (const slot of slots) {
    const item = chosen.get(slot)
    if (!item) continue
    placements.push({ id: item.id, col: slot.col, row: slot.row, colSpan: slot.colSpan, rowSpan: slot.rowSpan, size: slot.size })
    items[item.id] = item
  }
  return { ...grid, rows, placements, items, fit }
}

export function holdPool(held: BulletinItem[] | null, pool: BulletinItem[], ready: boolean): BulletinItem[] | null {
  if (held && (held.length > 0 || pool.length === 0)) return held
  return ready ? pool : held
}

interface Settling {
  shown: readonly string[]
  pool: readonly BulletinItem[]
  gone: (item: BulletinItem) => boolean
  since: number
  back?: ReadonlySet<string>
  most: number | null
  grows: boolean
}

export function settleHeld(held: BulletinItem[], { shown, pool, gone, since, back = NONE_HIDDEN, most, grows }: Settling): BulletinItem[] {
  const next = held.slice()
  const place = new Map(held.map((item, at) => [item.id, at]))
  const onTiles = new Set(shown)
  const left = new Set<number>()
  const put = (at: number, item: BulletinItem) => {
    const was = next[at]!
    const from = place.get(item.id)
    next[at] = { ...item, size: was.size }
    place.delete(was.id)
    place.set(item.id, at)
    if (from !== undefined) {
      next[from] = { ...was, size: next[from]!.size }
      place.set(was.id, from)
    }
    onTiles.delete(was.id)
    onTiles.add(item.id)
  }
  for (const id of shown) {
    const at = place.get(id)
    const item = at === undefined ? undefined : next[at]
    if (at === undefined || !item || !gone(item)) continue
    const spares = pool.filter((one) => !onTiles.has(one.id))
    const spare = spares.find((one) => one.size === item.size) ?? spares[0]
    if (spare) put(at, spare)
    else left.add(at)
  }
  const ranks = (item: BulletinItem) => (most === null ? pool.filter((one) => one.size === item.size).indexOf(item) < RANKED[item.size] : pool.indexOf(item) < most)
  const news = pool.filter((item) => (item.at > since || (grows && back.has(item.id))) && !place.has(item.id) && ranks(item)).sort((a, b) => b.at - a.at)
  if (grows) next.push(...news)
  else {
    const replies = new Map(pool.map((item) => [item.id, item.replies]))
    const quiet = (item: BulletinItem) => replies.get(item.id) ?? 0
    const fresh = new Set<string>()
    for (const item of news.slice(0, NEWCOMERS)) {
      const tiles = next.filter((one) => onTiles.has(one.id) && !fresh.has(one.id))
      const alike = most === null ? tiles.filter((one) => one.size === item.size) : tiles
      const [last] = (alike.length > 0 ? alike : tiles).sort((a, b) => quiet(a) - quiet(b))
      const at = last && place.get(last.id)
      if (at === undefined) break
      put(at, item)
      fresh.add(item.id)
    }
  }
  const out = left.size > 0 ? next.filter((_, at) => !left.has(at)) : next
  return out.length === held.length && out.every((item, at) => item === held[at]) ? held : out
}

function sameItem(a: BulletinItem, b: BulletinItem): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function liveLayout(layout: BulletinLayout, pool: BulletinItem[]): BulletinLayout {
  const fresh = new Map(pool.map((item) => [item.id, item]))
  const items: Record<string, BulletinItem> = {}
  let changed = false
  for (const [id, was] of Object.entries(layout.items)) {
    const found = fresh.get(id)
    const now = found && !sameItem(found, was) ? found : was
    if (now !== was) changed = true
    items[id] = now
  }
  return changed ? { ...layout, items } : layout
}

export type BulletinShow = 'tiles' | 'outline' | 'failed' | 'empty'

interface BulletinInput {
  held: BulletinItem[] | null
  pool: BulletinItem[]
  listed: boolean
  settled: boolean
  waited: boolean
  failed: boolean
}

export function bulletinView({ held, pool, listed, settled, waited, failed }: BulletinInput): { held: BulletinItem[] | null; show: BulletinShow; waiting: boolean } {
  const ready = listed && (settled || (waited && pool.length > 0 && (held === null || held.length === 0)))
  const next = holdPool(held, pool, ready)
  const show: BulletinShow = next && next.length > 0 ? 'tiles' : failed ? 'failed' : next && settled ? 'empty' : 'outline'
  return { held: next, show, waiting: listed && !failed && (next === null || next.length === 0) }
}
