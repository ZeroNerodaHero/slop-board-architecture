import { jpegOf } from '@/app/board/drafts'
import { type ChatVideo, whyGone } from '@/infra/chat-video'

export interface PickedVideo {
  kind: string
  url: string
  file: File | { name: string }
  id?: string | null
  thumb?: string | null
  gone?: boolean
  plays?: boolean
  served?: boolean | 'gone'
}

export interface Shot {
  frame: string | null
  play: ChatVideo | null
  word: 're-add' | "can't play here" | null
}

export interface Look {
  plays: boolean | 'gone'
  thumb: string | null
}

const DARK = 14
const META_MS = 15_000
const SEEK_MS = 4_000
const SEEKS = 4
const LOOKS = 5
const LOOK_MS = 40

const localOf = (item: PickedVideo) => (item.file instanceof File ? item.url : null)

const serverOf = (item: PickedVideo) => (item.id && !item.gone ? `/api/board-files/${encodeURIComponent(item.id)}` : null)

export function shotOf(item: PickedVideo): Shot {
  const local = localOf(item)
  const server = serverOf(item)
  const poster = server && item.served !== 'gone' ? `${server}?poster=1` : null
  const frame = item.thumb ?? poster
  if (local && item.plays !== false) return { frame, play: { id: local, poster: item.thumb ?? '' }, word: null }
  if (server && poster && (item.served ?? !local) === true) return { frame, play: { id: server, poster }, word: null }
  return { frame, play: null, word: local ? "can't play here" : item.gone || item.served === 'gone' || !server ? 're-add' : "can't play here" }
}

export function toLookAt(item: PickedVideo): string | null {
  if (item.kind !== 'video' || item.gone) return null
  const local = localOf(item)
  if (local && item.plays === undefined) return local
  return (!local || item.plays === false) && item.served === undefined ? serverOf(item) : null
}

export function lookedAt<T extends PickedVideo>(item: T, src: string, look: Look): T {
  if (toLookAt(item) !== src) return item
  if (src !== localOf(item)) return { ...item, served: look.plays }
  return { ...item, plays: look.plays !== false, thumb: item.thumb ?? look.thumb }
}

export function frameTimes(seconds: number): number[] {
  if (!Number.isFinite(seconds)) return [1, 0.1]
  return [1, seconds * 0.25, seconds * 0.5, seconds * 0.75, 0].filter((at) => at < seconds)
}

function heard(video: HTMLVideoElement, event: string, ms: number, start: () => void): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      clearTimeout(timer)
      video.removeEventListener(event, yes)
      video.removeEventListener('error', no)
      resolve(ok)
    }
    const yes = () => done(true)
    const no = () => done(false)
    const timer = setTimeout(no, ms)
    video.addEventListener(event, yes)
    video.addEventListener('error', no)
    start()
  })
}

function inkOf(video: HTMLVideoElement): { solid: boolean; light: number } {
  const canvas = document.createElement('canvas')
  canvas.width = 16
  canvas.height = 16
  const ink = canvas.getContext('2d', { willReadFrequently: true })
  if (!ink) return { solid: false, light: 0 }
  ink.drawImage(video, 0, 0, 16, 16)
  const { data } = ink.getImageData(0, 0, 16, 16)
  let sum = 0
  let solid = false
  for (let i = 0; i < data.length; i += 4) {
    sum += (data[i] ?? 0) + (data[i + 1] ?? 0) + (data[i + 2] ?? 0)
    if (data[i + 3]) solid = true
  }
  return { solid, light: sum / ((data.length / 4) * 3) }
}

function seekTo(video: HTMLVideoElement, at: number): Promise<boolean> {
  return heard(video, 'seeked', SEEK_MS, () => {
    video.currentTime = at
  })
}

async function lightAt(video: HTMLVideoElement, at: number): Promise<number | null> {
  for (let go = 0; go < SEEKS; go += 1) {
    if (!(await seekTo(video, at + go * 0.001))) return null
    for (let look = 0; look < LOOKS; look += 1) {
      const { solid, light } = inkOf(video)
      if (solid) return light
      if (look < LOOKS - 1) await new Promise((resolve) => setTimeout(resolve, LOOK_MS))
    }
  }
  return null
}

async function brightFrame(video: HTMLVideoElement): Promise<string | null> {
  let best: { light: number; thumb: string } | null = null
  if (!(await seekTo(video, 0.001))) return null
  for (const at of frameTimes(video.duration)) {
    const light = await lightAt(video, at)
    if (light === null) break
    if (!best || light > best.light) best = { light, thumb: jpegOf(video, video.videoWidth, video.videoHeight) }
    if (light > DARK) break
  }
  return best?.thumb ?? null
}

export async function lookAt(src: string, wantsFrame: boolean): Promise<Look> {
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = wantsFrame ? 'auto' : 'metadata'
  try {
    const read = await heard(video, 'loadedmetadata', META_MS, () => {
      video.src = src
    })
    if (read && video.videoWidth) return { plays: true, thumb: wantsFrame ? await brightFrame(video).catch(() => null) : null }
    if (!read && !video.error) return { plays: true, thumb: null }
    return { plays: (await whyGone(src)) ? 'gone' : false, thumb: null }
  } finally {
    video.removeAttribute('src')
    video.load()
  }
}
