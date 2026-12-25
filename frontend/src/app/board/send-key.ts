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

export interface KeptKey {
  key: string
  what: string
  account: boolean
  replyTo: number | null
}

const unsent = new Map<string, Map<string, string>>()
const voices = new WeakMap<Blob, string>()

export function voiceId(blob: Blob): string {
  const id = voices.get(blob) ?? crypto.randomUUID()
  voices.set(blob, id)
  return id
}

function whatOf({ mode, board, slug, subject, text, files }: Sending): string {
  return JSON.stringify([mode, board, slug ?? null, subject.trim(), text.trim(), files])
}

function signOf(sending: Sending): string {
  const { voice, replyTo, as } = sending
  return JSON.stringify([whatOf(sending), voice && voiceId(voice), replyTo ?? null, as])
}

function storedKey(sending: Sending, stored: KeptKey | null | undefined): string | undefined {
  const { voice, replyTo, as } = sending
  if (!stored || voice || stored.what !== whatOf(sending) || stored.account !== (as !== null)) return undefined
  return replyTo === undefined || replyTo === stored.replyTo ? stored.key : undefined
}

export function sendKeyOf(sending: Sending, stored?: KeptKey | null): { key: string; kept: KeptKey; sent: () => void } {
  const sign = signOf(sending)
  const known = unsent.get(sending.draft)
  const kept = known ?? new Map<string, string>()
  const key = kept.get(sign) ?? (known?.size ? undefined : storedKey(sending, stored)) ?? crypto.randomUUID()
  unsent.set(sending.draft, kept.set(sign, key))
  const replyTo = sending.replyTo ?? (key === stored?.key ? stored.replyTo : null)
  return { key, kept: { key, what: whatOf(sending), account: sending.as !== null, replyTo }, sent: () => void kept.delete(sign) }
}

export function letGoKeys(draft: string) {
  unsent.delete(draft)
}
