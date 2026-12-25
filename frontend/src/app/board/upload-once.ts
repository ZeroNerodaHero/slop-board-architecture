import { NoAnswer } from '@/infra/ask-beside'

const uploads = new Map<string, Promise<string>>()
const unanswered = new Set<string>()

export function startUpload(key: string, run: () => Promise<string>): Promise<string> {
  const held = uploads.get(key)
  if (held) return held
  unanswered.delete(key)
  const made = run()
  uploads.set(key, made)
  made.catch((err: unknown) => {
    if (uploads.get(key) !== made) return
    uploads.delete(key)
    if (err instanceof NoAnswer) unanswered.add(key)
  })
  return made
}

export function finishUpload(key: string, run: () => Promise<string>): Promise<string> {
  const held = uploads.get(key)
  if (!held) return startUpload(key, run)
  return held.catch((err: unknown) => {
    if (err instanceof NoAnswer) throw err
    return startUpload(key, run)
  })
}

export function wentUnanswered(key: string): boolean {
  return unanswered.has(key)
}

export function hasUpload(key: string): boolean {
  return uploads.has(key)
}

export function forgetUploads(keys: readonly string[]) {
  for (const key of keys) {
    uploads.delete(key)
    unanswered.delete(key)
  }
}
