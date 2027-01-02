type Shelf = 'home' | 'board'

interface Kept {
  picture: HTMLCanvasElement
  bytes: number
  until: number
  shelf: Shelf
}

interface Waiting {
  img: HTMLImageElement
  shown: string
  shelf: Shelf
}

interface Gone {
  why: string
  until: number
}

const LIVES_MS = 60 * 60_000
const EACH = 200 * 1024
const SHELVES: Record<Shelf, { most: number; bytes: number }> = {
  home: { most: 60, bytes: 5 * 1024 * 1024 },
  board: { most: 40, bytes: 2 * 1024 * 1024 }
}
const MOST_GONE = 100
const MOST_SHARP = 12
const WARM_AFTER_MS = 500

const kept = new Map<string, Kept>()
const waiting = new Map<string, Waiting>()
const gone = new Map<string, Gone>()
const sharp = new Map<string, HTMLImageElement>()
let copying: Waiting | null = null
let accounts = 0

const pictureOf = (src: string) => src.split('?')[0] ?? src

const idle = () =>
  new Promise<void>((done) => {
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => done(), { timeout: 500 })
    else setTimeout(done, 100)
  })

function free(canvas: HTMLCanvasElement) {
  canvas.width = canvas.height = 0
}

function drop(src: string) {
  const one = kept.get(src)
  if (one) free(one.picture)
  kept.delete(src)
}

function keptAt(src: string): Kept | null {
  const one = kept.get(src)
  if (one && one.until > Date.now()) return one
  drop(src)
  return null
}

function touch(src: string, one: Kept, shelf = one.shelf) {
  kept.delete(src)
  kept.set(src, { ...one, shelf: one.shelf === 'home' ? 'home' : shelf })
}

function put(src: string, picture: HTMLCanvasElement, shelf: Shelf) {
  drop(src)
  kept.set(src, { picture, bytes: picture.width * picture.height * 4, until: Date.now() + LIVES_MS, shelf })
  const own = [...kept].filter(([, one]) => one.shelf === shelf)
  let bytes = own.reduce((sum, [, one]) => sum + one.bytes, 0)
  let count = own.length
  for (const [old, one] of own) {
    if (count <= SHELVES[shelf].most && bytes <= SHELVES[shelf].bytes) return
    drop(old)
    count -= 1
    bytes -= one.bytes
  }
}

export function keptSize(width: number, height: number, box: { width: number; height: number }): { width: number; height: number } {
  const bytes = width * height * 4
  if (bytes <= EACH) return { width, height }
  const scale = Math.min(Math.sqrt(EACH / bytes), Math.max(box.width / width, box.height / height) || 1)
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) }
}

export function isKept(src: string): boolean {
  return keptAt(src) !== null
}

export function drawKept(src: string, canvas: HTMLCanvasElement): boolean {
  const one = keptAt(src)
  const pen = one && canvas.getContext('2d')
  if (!pen) return false
  canvas.width = one.picture.width
  canvas.height = one.picture.height
  pen.drawImage(one.picture, 0, 0)
  touch(src, one)
  return true
}

function onCanvas(source: ImageBitmap | HTMLCanvasElement, settings?: CanvasRenderingContext2DSettings): HTMLCanvasElement | null {
  const canvas = document.createElement('canvas')
  canvas.width = source.width
  canvas.height = source.height
  const pen = canvas.getContext('2d', settings)
  pen?.drawImage(source, 0, 0)
  return pen && canvas
}

function inNormalMemory(picture: ImageBitmap): HTMLCanvasElement | null {
  const asShown = onCanvas(picture)
  const copy = asShown && onCanvas(asShown, { willReadFrequently: true })
  if (asShown) free(asShown)
  return copy
}

async function take(src: string, turn: Waiting) {
  await idle()
  const { img, shown, shelf } = turn
  const { naturalWidth, naturalHeight } = img
  if (waiting.get(src) !== turn || img.currentSrc !== shown || !naturalWidth || !naturalHeight) return
  const size = keptSize(naturalWidth, naturalHeight, { width: img.clientWidth * devicePixelRatio, height: img.clientHeight * devicePixelRatio })
  const picture = await createImageBitmap(img, { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: 'high' })
  const copy = waiting.get(src) === turn ? inNormalMemory(picture) : null
  picture.close()
  if (copy) put(src, copy, shelf)
}

async function copyWaiting() {
  for (let [next] = waiting; next; [next] = waiting) {
    const [src, turn] = next
    copying = turn
    await take(src, turn).catch(() => undefined)
    if (waiting.get(src) === turn) waiting.delete(src)
  }
  copying = null
}

function leaveOldest(shelf: Shelf) {
  const own = [...waiting].filter(([, one]) => one.shelf === shelf)
  const oldest = own.find(([, one]) => one !== copying)
  if (own.length > SHELVES[shelf].most && oldest) waiting.delete(oldest[0])
}

export function keepPicture(src: string, img: HTMLImageElement, shelf: Shelf) {
  if (typeof createImageBitmap === 'undefined' || !src.startsWith('/api/')) return
  gone.delete(pictureOf(src))
  const one = keptAt(src)
  if (one) return touch(src, one, shelf)
  if (waiting.has(src)) return
  waiting.set(src, { img, shown: img.currentSrc, shelf })
  leaveOldest(shelf)
  if (!copying) void copyWaiting()
}

export function keepSharp(src: string, img: HTMLImageElement) {
  sharp.set(src, img)
  const [oldest] = sharp.keys()
  if (sharp.size > MOST_SHARP && oldest !== undefined) sharp.delete(oldest)
}

export function sharpOf(src: string): HTMLImageElement | null {
  const img = sharp.get(src)
  if (!img) return null
  sharp.delete(src)
  sharp.set(src, img)
  return img
}

export function warmPicture(src: string): () => void {
  let left = false
  const timer = setTimeout(async () => {
    await idle()
    if (left || isKept(src)) return
    const account = accounts
    const img = new Image()
    img.decoding = 'async'
    img.fetchPriority = 'low'
    img.src = src
    await img.decode().then(
      () => {
        if (account === accounts) keepPicture(src, img, 'home')
      },
      () => undefined
    )
  }, WARM_AFTER_MS)
  return () => {
    left = true
    clearTimeout(timer)
  }
}

export function forgetPicture(src: string) {
  const picture = pictureOf(src)
  for (const key of waiting.keys()) if (pictureOf(key) === picture) waiting.delete(key)
  for (const key of kept.keys()) if (pictureOf(key) === picture) drop(key)
  sharp.delete(picture)
}

export function pictureGone(src: string, why: string) {
  forgetPicture(src)
  const picture = pictureOf(src)
  gone.delete(picture)
  gone.set(picture, { why, until: Date.now() + LIVES_MS })
  const [oldest] = gone.keys()
  if (gone.size > MOST_GONE && oldest !== undefined) gone.delete(oldest)
}

export function whyPictureGone(src: string): string | null {
  const one = gone.get(pictureOf(src))
  return one && one.until > Date.now() ? one.why : null
}

export function forgetEveryPicture() {
  accounts += 1
  for (const src of kept.keys()) drop(src)
  waiting.clear()
  sharp.clear()
  gone.clear()
}
