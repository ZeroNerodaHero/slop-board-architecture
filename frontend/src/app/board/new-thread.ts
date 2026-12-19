import { isFileDrag } from '@/infra/file-drop'

export type PreviewLead = { kind: 'image' | 'video'; url: string } | { kind: 'chip'; label: string } | null

export type Notice = { tone: 'bad' | 'hint'; words: string } | null

export interface LeadFile {
  kind: string
  url: string
  file: { name: string }
}

export function leadsThread(files: readonly { kind: string }[]): boolean {
  return files.some((item) => item.kind === 'image' || item.kind === 'video')
}

export function leadOf(files: readonly LeadFile[], voice: string | null): PreviewLead {
  const image = files.find((item) => item.kind === 'image')
  if (image) return { kind: 'image', url: image.url }
  const video = files.find((item) => item.kind === 'video')
  if (video) return { kind: 'video', url: video.url }
  const first = files[0]
  if (first) return { kind: 'chip', label: first.file.name }
  return voice ? { kind: 'chip', label: voice } : null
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
