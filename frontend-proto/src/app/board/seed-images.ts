import type { PostImage } from '@/contracts/model'

export interface SeedShot {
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
}

const POOL: Record<string, keyof SeedManifest> = {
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
  const shots = shotsOf(board)
  const wide = shots.filter((shot) => shot.w >= shot.h * 1.4)
  const list = (wide.length >= 2 ? wide : shots).slice(0, 6)
  if (list.length === 0) return fallback
  return list.map((shot) => ({ src: shot.src, alt: '', w: shot.w, h: shot.h }))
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
