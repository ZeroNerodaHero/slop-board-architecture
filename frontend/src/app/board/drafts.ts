import type { BoardKind } from '@/app/board/files'
import type { KeptKey } from '@/app/board/send-key'

export const DRAFTS_KEY = 'board.drafts'

export interface SentFile {
  id: string
  print: string
}

export interface DraftMedia {
  key: string
  kind: BoardKind
  name: string
  thumb: string | null
  id: string | null
  sent?: SentFile
}

export interface SavedDraft {
  id: string
  mode: 'thread' | 'reply'
  board: string
  boardTitle: string
  slug?: string
  title?: string
  subject: string
  text: string
  media: DraftMedia[]
  at: number
  sendKey?: KeptKey
}

const listeners = new Set<() => void>()
let cache: SavedDraft[] | null = null
let raw: string | null = null
let memory: SavedDraft[] = []

function parse(text: string | null): SavedDraft[] {
  if (!text) return []
  try {
    const list: unknown = JSON.parse(text)
    return Array.isArray(list) ? list.filter((item): item is SavedDraft => !!item && typeof item === 'object' && typeof item.id === 'string') : []
  } catch {
    return []
  }
}

export function readDrafts(): SavedDraft[] {
  let text: string | null
  try {
    text = localStorage.getItem(DRAFTS_KEY)
  } catch {
    return memory
  }
  if (cache && text === raw) return cache
  raw = text
  cache = parse(text).toSorted((a, b) => b.at - a.at)
  return cache
}

function write(list: SavedDraft[]) {
  const sorted = list.toSorted((a, b) => b.at - a.at)
  memory = sorted
  try {
    const text = JSON.stringify(sorted)
    try {
      localStorage.setItem(DRAFTS_KEY, text)
    } catch {
      localStorage.setItem(DRAFTS_KEY, JSON.stringify(sorted.map((draft, i) => (i === 0 ? draft : { ...draft, media: draft.media.map((item) => ({ ...item, thumb: null })) }))))
    }
  } catch {
    cache = sorted
  }
  listeners.forEach((fn) => fn())
}

export function findDraft(id: string): SavedDraft | null {
  return readDrafts().find((draft) => draft.id === id) ?? null
}

export function saveDraft(draft: SavedDraft) {
  write([draft, ...readDrafts().filter((item) => item.id !== draft.id)])
}

export function setDraftKey(draft: SavedDraft, sendKey: KeptKey | undefined) {
  if (draft.sendKey?.key !== sendKey?.key || draft.sendKey?.replyTo !== sendKey?.replyTo) saveDraft({ ...draft, sendKey })
}

export function dropDraft(id: string) {
  if (!findDraft(id)) return
  write(readDrafts().filter((item) => item.id !== id))
}

export interface SentDraft {
  id: string
  subject: string
  text: string
  files: ReadonlySet<string>
  voice?: Blob | null
}

const sentListeners = new Set<(sent: SentDraft) => void>()

export function unsentWords(now: string, sent: string): string {
  return now === sent ? '' : now
}

export function unsentFiles<T extends { key: string }>(now: readonly T[], sent: SentDraft): T[] {
  return now.filter((item) => !sent.files.has(item.key))
}

export function dropSent(sent: SentDraft) {
  const draft = findDraft(sent.id)
  if (draft) {
    const rest = { ...draft, subject: unsentWords(draft.subject, sent.subject), text: unsentWords(draft.text, sent.text), media: unsentFiles(draft.media, sent) }
    if (isBlank(rest)) dropDraft(sent.id)
    else if (rest.subject !== draft.subject || rest.text !== draft.text || rest.media.length !== draft.media.length) saveDraft(rest)
  }
  sentListeners.forEach((fn) => fn(sent))
}

export function subscribeSent(fn: (sent: SentDraft) => void) {
  sentListeners.add(fn)
  return () => {
    sentListeners.delete(fn)
  }
}

export function setDraftMediaId(draftId: string, key: string, mediaId: string) {
  const draft = findDraft(draftId)
  if (!draft) return
  const item = draft.media.find((one) => one.key === key)
  if (!item || item.id === mediaId) return
  saveDraft({
    ...draft,
    media: draft.media.map((one) => (one.key === key ? { ...one, id: mediaId } : one))
  })
}

export function setDraftMediaSent(draftId: string, key: string, sent: SentFile) {
  const draft = findDraft(draftId)
  if (!draft?.media.some((one) => one.key === key && !one.id)) return
  saveDraft({ ...draft, media: draft.media.map((one) => (one.key === key ? { ...one, sent } : one)) })
}

export function replyDraftId(board: string, slug: string): string {
  return `reply:${board}:${slug}`
}

export function subscribeDrafts(fn: () => void) {
  listeners.add(fn)
  const onStorage = (e: StorageEvent) => {
    if (e.key === DRAFTS_KEY) fn()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(fn)
    window.removeEventListener('storage', onStorage)
  }
}

export function isBlank(draft: Pick<SavedDraft, 'subject' | 'text' | 'media'>): boolean {
  return !draft.subject.trim() && !draft.text.trim() && draft.media.length === 0
}

export function mediaWords(media: readonly DraftMedia[]): string {
  if (media.length === 0) return 'text only'
  const images = media.filter((item) => item.kind === 'image').length
  if (images === media.length) return `${images} ${images === 1 ? 'image' : 'images'}`
  return `${media.length} ${media.length === 1 ? 'file' : 'files'}`
}

let resuming: { board: string; id: string } | null = null

export function resumeLater(board: string, id: string) {
  resuming = { board, id }
}

export function resumeWaiting(board: string): boolean {
  return resuming?.board === board
}

export function takeResume(board: string): string | null {
  if (resuming?.board !== board) return null
  const id = resuming.id
  resuming = null
  return id
}

const THUMB_PX = 480

export function thumbOf(file: File, kind: BoardKind): Promise<string | null> {
  if (kind !== 'image') return Promise.resolve(null)
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      const scale = Math.min(1, THUMB_PX / Math.max(img.naturalWidth, img.naturalHeight))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
      canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height)
      URL.revokeObjectURL(url)
      try {
        resolve(canvas.toDataURL('image/jpeg', 0.72))
      } catch {
        resolve(null)
      }
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      resolve(null)
    }
    img.src = url
  })
}
