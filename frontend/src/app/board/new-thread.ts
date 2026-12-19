import { leadFirst } from '@/app/board/attach-order'
import { isFileDrag } from '@/infra/file-drop'

export type PreviewTile = { key: string; kind: 'image'; url: string } | { key: string; kind: 'video'; url: string } | { key: string; kind: 'chip'; chip: string; name: string; meta: string }

export type Notice = { tone: 'bad' | 'hint'; words: string } | null

export interface LeadFile {
  key: string
  kind: string
  url: string
  file: { name: string }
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

export function previewRow(files: readonly LeadFile[], voice: string | null): PreviewTile[] {
  const tiles = leadFirst(files).flatMap((item): PreviewTile[] => {
    if (item.kind === 'image') return item.url ? [{ key: item.key, kind: 'image', url: item.url }] : []
    if (item.kind === 'video') return item.url ? [{ key: item.key, kind: 'video', url: item.url }] : []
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

export function humanSlotNext(shown: boolean, me: string | null | undefined): boolean {
  return shown || me === null
}
