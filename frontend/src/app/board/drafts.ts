import type { BoardKind } from '@/app/board/files'
import { parseLine, plainLine } from '@/app/board/post-format'
import type { KeptKey } from '@/app/board/send-key'
import { isNsfwUpload } from '@/app/board/nsfw-uploads'
import { dropCopies } from '@/infra/last-copy'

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
  nsfw?: boolean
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

function put(newestFirst: SavedDraft[]): boolean {
  try {
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(newestFirst))
    return true
  } catch {
    return false
  }
}

function withoutOldest(newestFirst: SavedDraft[], pictures: number): SavedDraft[] {
  let left = pictures
  const bare = (item: DraftMedia) => (item.thumb && left-- > 0 ? { ...item, thumb: null } : item)
  return newestFirst.toReversed().map((draft) => (left > 0 ? { ...draft, media: draft.media.toReversed().map(bare).toReversed() } : draft)).toReversed()
}

function putWhatFits(newestFirst: SavedDraft[]): boolean {
  if (put(newestFirst) || (dropCopies() && put(newestFirst))) return true
  const pictures = newestFirst.reduce((sum, draft) => sum + draft.media.filter((item) => item.thumb).length, 0)
  if (pictures === 0) return false
  let tooFew = 0
  let enough = 1
  while (!put(withoutOldest(newestFirst, enough))) {
    if (enough === pictures) return false
    tooFew = enough
    enough = Math.min(pictures, enough * 2)
  }
  while (enough - tooFew > 1) {
    const middle = (enough + tooFew) >> 1
    if (put(withoutOldest(newestFirst, middle))) enough = middle
    else tooFew = middle
  }
  return true
}

function write(list: SavedDraft[]) {
  const sorted = list.toSorted((a, b) => b.at - a.at)
  memory = sorted
  if (!putWhatFits(sorted)) cache = sorted
  listeners.forEach((fn) => fn())
}

export function findDraft(id: string): SavedDraft | null {
  return readDrafts().find((draft) => draft.id === id) ?? null
}

const typedHere = new Map<string, string>()

export function updateDraft(draft: SavedDraft) {
  write([draft, ...readDrafts().filter((item) => item.id !== draft.id)])
}

export function saveDraft(draft: SavedDraft) {
  typedHere.set(draft.id, draft.text)
  updateDraft(draft)
}

export function setDraftKey(draft: SavedDraft, sendKey: KeptKey | undefined) {
  if (draft.sendKey?.key !== sendKey?.key || draft.sendKey?.replyTo !== sendKey?.replyTo) updateDraft({ ...draft, sendKey })
}

export function dropDraft(id: string) {
  if (!findDraft(id)) return
  write(readDrafts().filter((item) => item.id !== id))
}

export interface SentDraft {
  id: string
  key: string
  subject: string
  text: string
  files: ReadonlySet<string>
  voice?: Blob | null
  rewritten?: boolean
}

const sentListeners = new Set<(sent: SentDraft) => void>()
const flying = new Map<string, { id: string; text: string; rewritten: boolean }>()
const ONLY_QUOTES = /^\s*(>>\d+\s*)+$/

function standsAlone(before: string, after: string): boolean {
  if (ONLY_QUOTES.test(before)) return false
  if (!after.trim()) return true
  if (parseLine(before).kind !== 'plain' || parseLine(after.trimStart()).kind !== 'plain') return false
  return plainLine(before + after) === plainLine(before) + plainLine(after)
}

export function unlessSent(now: string, sent: string): string {
  return now === sent ? '' : now
}

export function unsentWords(now: string, sent: string): string {
  const said = sent.trimEnd()
  if (now === sent || !said || !now.startsWith(said)) return unlessSent(now, sent)
  const rest = now.slice(said.length)
  if (!rest.trim()) return ''
  if (!/^\s/.test(rest) || !standsAlone(said.slice(said.lastIndexOf('\n') + 1), rest.split('\n', 1)[0] ?? '')) return now
  return rest.trimStart()
}

export function wordsLeft(now: string, sent: SentDraft): string {
  return (sent.rewritten ? unlessSent : unsentWords)(now, sent.text)
}

export interface BoxWords {
  typed: string
  landed: readonly string[]
}

export function withoutLanded({ typed, landed }: BoxWords): string {
  return landed.reduce((rest, sent) => unsentWords(rest, sent), typed)
}

export function typeInBox({ landed }: BoxWords, typed: string): BoxWords {
  let rest = typed
  const still = landed.filter((sent) => {
    if (!rest.startsWith(sent.trimEnd())) return false
    rest = unsentWords(rest, sent)
    return true
  })
  return { typed, landed: still }
}

export function landInBox(now: BoxWords, sent: SentDraft): BoxWords {
  return sent.rewritten && withoutLanded(now) !== sent.text ? now : { ...now, landed: [...now.landed, sent.text] }
}

export function sendStarts(key: string, id: string, text: string) {
  for (const [other, flight] of flying) if (flight.id === id && other !== key) flight.rewritten = true
  if (!flying.has(key)) flying.set(key, { id, text, rewritten: false })
}

export function sendTurns(from: string, to: string) {
  const flight = flying.get(from)
  if (!flight || from === to) return
  flying.delete(from)
  if (!flying.has(to)) flying.set(to, flight)
}

export function typedOn(id: string, text: string) {
  for (const flight of flying.values()) if (flight.id === id && !text.startsWith(flight.text.trimEnd())) flight.rewritten = true
}

export function unsentFiles<T extends { key: string }>(now: readonly T[], sent: SentDraft): T[] {
  return now.filter((item) => !sent.files.has(item.key))
}

export function dropSent(landed: SentDraft) {
  const flight = flying.get(landed.key)
  if (!flight) return
  flying.delete(landed.key)
  const sent = { ...landed, rewritten: flight.rewritten }
  const draft = findDraft(sent.id)
  if (draft) {
    const mine = typedHere.get(sent.id) === draft.text
    const rest = { ...draft, subject: unlessSent(draft.subject, sent.subject), text: mine ? wordsLeft(draft.text, sent) : unlessSent(draft.text, sent.text), media: unsentFiles(draft.media, sent) }
    if (isBlank(rest)) dropDraft(sent.id)
    else if (rest.subject !== draft.subject || rest.text !== draft.text || rest.media.length !== draft.media.length) (mine ? saveDraft : updateDraft)(rest)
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
  updateDraft({
    ...draft,
    media: draft.media.map((one) => (one.key === key ? { ...one, id: mediaId, ...(isNsfwUpload(mediaId) && { nsfw: true }) } : one))
  })
}

export function setDraftMediaSent(draftId: string, key: string, sent: SentFile) {
  const draft = findDraft(draftId)
  if (!draft?.media.some((one) => one.key === key && !one.id)) return
  updateDraft({ ...draft, media: draft.media.map((one) => (one.key === key ? { ...one, sent } : one)) })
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

export function resumeWaiting(board: string): string | null {
  return resuming?.board === board ? resuming.id : null
}

export function resumeShown(board: string) {
  if (resuming?.board === board) resuming = null
}

const THUMB_PX = 480

export function jpegOf(source: CanvasImageSource, width: number, height: number): string {
  const scale = Math.min(1, THUMB_PX / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  canvas.getContext('2d')?.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.72)
}

export function thumbOf(file: File, kind: BoardKind): Promise<string | null> {
  if (kind !== 'image') return Promise.resolve(null)
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      try {
        resolve(jpegOf(img, img.naturalWidth, img.naturalHeight))
      } catch {
        resolve(null)
      }
      URL.revokeObjectURL(url)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      resolve(null)
    }
    img.src = url
  })
}
