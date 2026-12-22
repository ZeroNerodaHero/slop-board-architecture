import type { DraftMedia, SavedDraft, SentFile } from '@/app/board/drafts'
import type { KeptKey } from '@/app/board/send-key'

interface Lost {
  key: string
  kind: DraftMedia['kind']
  sent: SentFile
}

export interface Redo {
  words: string
  sendKey: KeptKey
  lost: Lost[]
}

interface Item {
  key: string
  kind: DraftMedia['kind']
  print?: string
  sent?: SentFile
}

export async function printOf(file: File): Promise<string | undefined> {
  try {
    const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
    return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
  } catch {
    return undefined
  }
}

export function wordsOf(subject: string, text: string): string {
  return JSON.stringify([subject, text])
}

export function redoOf(draft: SavedDraft | null, held: readonly { key: string; gone?: boolean }[]): Redo | null {
  if (!draft?.sendKey) return null
  const lost = draft.media.flatMap(({ key, kind, sent }) => (sent && held.some((item) => item.key === key && item.gone) ? [{ key, kind, sent }] : []))
  return lost.length > 0 ? { words: wordsOf(draft.subject, draft.text), sendKey: draft.sendKey, lost } : null
}

export function putBack<T extends Item>(files: T[], redo: Redo): T[] {
  let list = files
  for (const { key, kind, sent } of redo.lost) {
    if (list.some((item) => item.key === key)) continue
    const at = list.findIndex((item) => item.kind === kind && item.print === sent.print && !redo.lost.some((one) => one.key === item.key))
    if (at >= 0) list = list.map((item, i) => (i === at ? { ...item, key, sent } : item))
  }
  return list
}
