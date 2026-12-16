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
  g: SeedShot[]
  o: SeedShot[]
  threads?: { g?: SeedPost[]; o?: SeedPost[] }
}

type Pool = 'g' | 'o'

const HAND_BANNERS: Record<Pool, string[]> = {
  g: [
    '1797191895800565.jpg',
    '1795795565899910.jpg',
    '1797077944441013.jpg',
    '1796743823950275.jpg',
    '1797376010065118.jpg'
  ],
  o: [
    '1797377210418593.jpg',
    '1797189418796723.jpg',
    '1796825904608434.jpg',
    '1795119062600771.jpg',
    '1797283916755789.jpg'
  ]
}

const POOL: Record<string, Pool> = {
  tech: 'g',
  meta: 'g',
  games: 'g',
  anime: 'g',
  music: 'g',
  soc: 'g',
  auto: 'o',
  random: 'o'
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
  const key = POOL[board] ?? 'g'
  return manifest?.threads?.[key] ?? []
}

export function shotsOf(board: string): SeedShot[] {
  const key = POOL[board] ?? 'g'
  return manifest?.[key] ?? []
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

export function bannersOf(board: string, fallback: PostImage[]): PostImage[] {
  const key = POOL[board] ?? 'g'
  const picked = HAND_BANNERS[key].map((file) => ({ src: `/seed/4chan/${key}/${file}`, alt: '', w: 1200, h: 400 }))
  if (manifest && (manifest[key]?.length ?? 0) > 0) return picked
  return fallback
}

export function loadSeed(): void {
  if (typeof fetch !== 'function') {
    ready = true
    return
  }
  fetch('/seed/4chan/manifest.json')
    .then((res) => (res.ok ? (res.json() as Promise<SeedManifest>) : null))
    .then((data) => {
      if (data && Array.isArray(data.g) && Array.isArray(data.o)) manifest = data
    })
    .catch(() => undefined)
    .finally(() => {
      ready = true
      tell()
    })
}

loadSeed()
