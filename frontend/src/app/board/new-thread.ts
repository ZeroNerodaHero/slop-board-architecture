import { type PickedVideo, type Shot, shotOf } from '@/app/board/picked-video'
import { isNsfwUpload } from '@/app/board/nsfw-uploads'
import { isFileDrag } from '@/infra/file-drop'

export type PreviewTile = { key: string; kind: 'image'; url: string; nsfw?: boolean } | { key: string; kind: 'video'; shot: Shot; nsfw?: boolean } | { key: string; kind: 'chip'; chip: string; name: string; meta: string }

export type Notice = { tone: 'bad' | 'hint'; words: string } | null

export interface LeadFile extends PickedVideo {
  key: string
}

export const THREAD_IMAGES = 4

export const ONE_CLIP = 'one file or voice clip'

export const ONE_FILE_NOTICE = 'only one file can go with the images'

export function threadFileError(files: readonly { kind: string }[]): string | null {
  return files.filter((item) => item.kind !== 'image').length > 1 ? ONE_FILE_NOTICE : null
}

export function leadsThread(files: readonly { kind: string }[]): boolean {
  if (files.some((item) => item.kind === 'image')) return true
  const nonImages = files.filter((item) => item.kind !== 'image')
  return nonImages.length === 1 && nonImages[0]?.kind === 'video'
}

export function fitIn<T extends { kind: string }>(prev: readonly T[], held: readonly T[], { images, single, voice }: { images: number; single: boolean; voice: boolean }): { files: T[]; words: string | null } {
  const docs = held.filter((item) => item.kind !== 'image')
  const pictures = held.filter((item) => item.kind === 'image')
  const taken = single && (voice || prev.some((item) => item.kind !== 'image'))
  const doc = taken ? undefined : docs.at(-1)
  const kept = doc ? prev.filter((item) => item.kind === 'image') : prev
  const room = Math.max(0, images - kept.filter((item) => item.kind === 'image').length)
  const files = [...kept, ...pictures.slice(0, room), ...(doc ? [doc] : [])]
  if (pictures.length > room) return { files, words: `${images} pictures at most` }
  return { files, words: single && docs.length > (taken ? 0 : 1) ? ONE_CLIP : null }
}

export function previewRow(files: readonly LeadFile[], voice: string | null): PreviewTile[] {
  const tiles = files.flatMap((item): PreviewTile[] => {
    const nsfw = !item.gone && isNsfwUpload(item.id) && { nsfw: true }
    if (item.kind === 'image') return item.url ? [{ key: item.key, kind: 'image', url: item.url, ...nsfw }] : []
    if (item.kind === 'video') return [{ key: item.key, kind: 'video', shot: shotOf(item), ...nsfw }]
    return [{ key: item.key, kind: 'chip', chip: item.kind, name: item.file.name, meta: item.kind }]
  })
  return voice ? [...tiles, { key: 'voice', kind: 'chip', chip: 'voice', name: 'voice', meta: voice }] : tiles
}

export function noticeOf({
  vpn,
  failed,
  subject,
  hasLead,
  recording,
  tried,
  vpnWords
}: {
  vpn: boolean
  failed: string | null
  subject: string
  hasLead: boolean
  recording: boolean
  tried: boolean
  vpnWords: string
}): Notice {
  if (vpn) return { tone: 'bad', words: vpnWords }
  if (failed) return { tone: 'bad', words: failed }
  if (!tried) return null
  if (!subject.trim()) return { tone: 'hint', words: 'subject needed' }
  if (!hasLead) return { tone: 'hint', words: 'image or video needed' }
  if (recording) return { tone: 'hint', words: 'stop recording first' }
  return null
}

type OverEvent = { dataTransfer: Pick<DataTransfer, 'types' | 'dropEffect'> & { items?: DataTransfer['items'] }; preventDefault: () => void; stopPropagation: () => void }

export function overFiles(e: OverEvent, own: boolean): boolean {
  if (!isFileDrag(e.dataTransfer)) return false
  e.preventDefault()
  e.dataTransfer.dropEffect = 'copy'
  if (own) e.stopPropagation()
  return true
}
