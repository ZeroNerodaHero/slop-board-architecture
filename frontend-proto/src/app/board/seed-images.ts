import type { PostImage } from '@/contracts/model'

export interface SeedShot {
  src: string
  thumb: string
  w: number
  h: number
  tw: number
  th: number
}

export interface SeedPost {
  no: number
  sub: string
  com: string
  replies: number
  images: number
  sticky: boolean
  slug: string
  src: string
  thumb: string
  w: number
  h: number
  tw: number
  th: number
}

interface SeedManifest {
  g?: SeedShot[]
  o?: SeedShot[]
  shots?: Record<string, SeedShot[]>
  threads?: Record<string, SeedPost[]>
}

const LEGACY: Record<string, 'g' | 'o'> = {
  tech: 'g',
  meta: 'g',
  games: 'g',
  anime: 'g',
  music: 'g',
  soc: 'g',
  auto: 'o',
  random: 'o'
}

const HAND_BANNERS: Record<string, { from: string; file: string; pos: string }[]> = {
  tech: [
    { from: 'g', file: '1795646713642410.jpg', pos: 'center 28%' },
    { from: 'g', file: '1796743823950275.jpg', pos: 'center 45%' },
    { from: 'g', file: '1795795565899910.jpg', pos: 'center 72%' },
    { from: 'g', file: '1797191895800565.jpg', pos: 'center 98%' },
    { from: 'g', file: '1797382894365052.jpg', pos: 'center 45%' }
  ],
  auto: [
    { from: 'o', file: '1797377210418593.jpg', pos: 'center 55%' },
    { from: 'o', file: '1797189418796723.jpg', pos: 'center' },
    { from: 'o', file: '1796825904608434.jpg', pos: 'center 55%' },
    { from: 'o', file: '1795119062600771.jpg', pos: 'center' },
    { from: 'o', file: '1797283916755789.jpg', pos: 'center' }
  ],
  games: [
    { from: 'v', file: '1797378303824715.jpg', pos: 'center 40%' },
    { from: 'v', file: '1797383258038294.jpg', pos: 'center' },
    { from: 'vg', file: '1797376699336794.png', pos: 'center' },
    { from: 'vg', file: '1797381149731772.jpg', pos: 'center' }
  ],
  anime: [
    { from: 'a', file: '1797275923477852.jpg', pos: 'center' },
    { from: 'a', file: '1797361213552870.jpg', pos: 'center' },
    { from: 'a', file: '1797179511497385.jpg', pos: 'center' },
    { from: 'c', file: '1796306708391678.jpg', pos: 'center 30%' },
    { from: 'c', file: '1774039385207666.png', pos: 'center' }
  ],
  music: [
    { from: 'mu', file: '1797316540959531.jpg', pos: 'center' },
    { from: 'mu', file: '1796894522983303.png', pos: 'center' },
    { from: 'mu', file: '1797369675147887.jpg', pos: 'center 35%' }
  ],
  meta: [
    { from: 'qst', file: '1796885670891836.jpg', pos: 'center' },
    { from: 'qst', file: '1797094393871995.jpg', pos: 'center' },
    { from: 'qst', file: '1796027346348854.jpg', pos: 'center' },
    { from: 'qst', file: '1795802409205896.png', pos: 'center' }
  ],
  random: [
    { from: 'trv', file: '1790563683704107.jpg', pos: 'center' },
    { from: 'trv', file: '1790166494469464.jpg', pos: 'center' },
    { from: 'ck', file: '1797368336230673.jpg', pos: 'center' },
    { from: 'ck', file: '1797383826338567.jpg', pos: 'center' },
    { from: 'ck', file: '1797262987550716.jpg', pos: 'center' }
  ],
  soc: [
    { from: 'fit', file: '1797387560485663.jpg', pos: 'center' },
    { from: 'fit', file: '1797386856679749.jpg', pos: 'center 40%' },
    { from: 'diy', file: '1791112312116150.jpg', pos: 'center' },
    { from: 'diy', file: '1792003187799956.jpg', pos: 'center' },
    { from: 'diy', file: '1795620336635364.jpg', pos: 'center' }
  ]
}

const TAG = /^\/[a-z0-9]+\/\s*(?:[-–—:]\s*)?/i

export function boardSubject(sub: string): string {
  const text = sub
    .replace(/<[^>]+>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#0*39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
  let next = text
  let prev = ''
  while (next && next !== prev) {
    prev = next
    next = next.replace(TAG, '').trim()
  }
  return next || 'thread'
}

let manifest: SeedManifest | null = null
let ready = false
const listeners = new Set<() => void>()

function tell() {
  listeners.forEach((fn) => fn())
}

export function seedReady(): boolean {
  return ready
}

export function subscribeSeed(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function postsOf(board: string): SeedPost[] {
  const threads = manifest?.threads
  if (!threads) return []
  const direct = threads[board]
  if (direct?.length) return direct
  if (threads.tech?.length) return []
  const key = LEGACY[board]
  return key ? (threads[key] ?? []) : []
}

export function shotsOf(board: string): SeedShot[] {
  const posts = postsOf(board)
  if (posts.length) {
    return posts.map((post) => ({ src: post.src, thumb: post.thumb, w: post.w, h: post.h, tw: post.tw, th: post.th }))
  }
  const key = LEGACY[board] ?? 'g'
  return manifest?.shots?.[key] ?? manifest?.[key] ?? []
}

export function shotImage(board: string, n: number, fallback: PostImage): PostImage {
  const shots = shotsOf(board)
  const shot = shots.length ? shots[Math.abs(n) % shots.length] : null
  if (!shot) return fallback
  return { src: shot.src, alt: '', w: shot.w, h: shot.h }
}

export function shotThumb(board: string, n: number, fallback: PostImage): PostImage {
  const shots = shotsOf(board)
  const shot = shots.length ? shots[Math.abs(n) % shots.length] : null
  if (!shot) return fallback
  return { src: shot.thumb || shot.src, alt: '', w: shot.tw || shot.w, h: shot.th || shot.h }
}

export function bannersOf(board: string, fallback: PostImage[]): (PostImage & { pos: string })[] {
  const hand = HAND_BANNERS[board]
  const shots = shotsOf(board)
  if (hand?.length && shots.length > 0) {
    return hand.map((item) => ({ src: `/seed/4chan/${item.from}/${item.file}`, alt: '', w: 1200, h: 400, pos: item.pos }))
  }
  const wide = shots.filter((shot) => shot.w > 0 && shot.h > 0 && shot.w / shot.h >= 1.15 && shot.w / shot.h <= 2.1)
  const pool = (wide.length >= 3 ? wide : shots).slice(0, 5)
  if (pool.length > 0) return pool.map((shot) => ({ src: shot.src, alt: '', w: shot.w, h: shot.h, pos: 'center' }))
  return fallback.map((item) => ({ ...item, pos: 'center' }))
}

export function loadSeed(): void {
  if (typeof fetch !== 'function') {
    ready = true
    return
  }
  fetch('/seed/4chan/manifest.json')
    .then((res) => (res.ok ? (res.json() as Promise<SeedManifest>) : null))
    .then((data) => {
      if (data && (Array.isArray(data.g) || data.threads)) manifest = data
    })
    .catch(() => undefined)
    .finally(() => {
      ready = true
      tell()
    })
}

loadSeed()
