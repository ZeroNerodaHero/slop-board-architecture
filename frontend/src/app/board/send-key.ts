export interface Sending {
  draft: string
  mode: 'thread' | 'reply'
  board: string
  slug?: string
  subject: string
  text: string
  files: readonly string[]
  voice: Blob | null
  replyTo?: number
  as: string | null
}

const unsent = new Map<string, Map<string, string>>()
const voices = new WeakMap<Blob, string>()

function voiceId(blob: Blob): string {
  const id = voices.get(blob) ?? crypto.randomUUID()
  voices.set(blob, id)
  return id
}

function signOf({ mode, board, slug, subject, text, files, voice, replyTo, as }: Sending): string {
  return JSON.stringify([mode, board, slug ?? null, subject.trim(), text.trim(), files, voice && voiceId(voice), replyTo ?? null, as])
}

export function sendKeyOf(sending: Sending): { key: string; sent: () => void } {
  const sign = signOf(sending)
  const kept = unsent.get(sending.draft) ?? new Map<string, string>()
  const key = kept.get(sign) ?? crypto.randomUUID()
  unsent.set(sending.draft, kept.set(sign, key))
  return { key, sent: () => void kept.delete(sign) }
}

export function letGoKeys(draft: string) {
  unsent.delete(draft)
}
