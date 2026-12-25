import { againIfCut, CutShort } from '@/infra/api'
import { NoAnswer } from '@/infra/ask-beside'
import { accountAtom } from '@/infra/atoms/auth-atoms'
import { store } from '@/infra/store'

type Run = (again?: AbortSignal) => Promise<string>

interface Upload {
  made: Promise<string>
  gone: AbortController
  last: boolean
}

const uploads = new Map<string, Upload>()
const unanswered = new Set<string>()
const sent = new Map<string, number>()
const watchers = new Set<() => void>()

export const CONVERTING = 'converting...'

export function subscribeUploads(watcher: () => void): () => void {
  watchers.add(watcher)
  return () => watchers.delete(watcher)
}

export function uploadMoved(key: string, part: number | null) {
  if (part === null) sent.delete(key)
  else sent.set(key, part)
  for (const watcher of watchers) watcher()
}

export function uploadWord(key: string): string | null {
  const part = sent.get(key)
  if (part === undefined) return null
  return part >= 1 ? CONVERTING : `${Math.floor(part * 100)}%`
}

function begin(key: string, run: Run, last: boolean): Promise<string> {
  unanswered.delete(key)
  const gone = new AbortController()
  const off = store.sub(accountAtom, () => gone.abort())
  const send: Run = (again) => {
    if (again) upload.last = true
    return run(again)
  }
  const made = againIfCut(send, last ? undefined : gone.signal).finally(() => {
    off()
    uploadMoved(key, null)
  })
  const upload: Upload = { made, gone, last }
  uploads.set(key, upload)
  made.catch((err: unknown) => {
    if (err instanceof NoAnswer || err instanceof CutShort) upload.last = true
    if (uploads.get(key) !== upload) return
    uploads.delete(key)
    if (upload.last) unanswered.add(key)
  })
  return made
}

export function startUpload(key: string, run: Run): Promise<string> {
  return uploads.get(key)?.made ?? begin(key, run, false)
}

export function finishUpload(key: string, run: Run): Promise<string> {
  const held = uploads.get(key)
  if (!held) return begin(key, run, false)
  return held.made.catch((err: unknown) => {
    if (held.last) throw err
    return uploads.get(key)?.made ?? begin(key, run, true)
  })
}

export function leaveUpload(key: string) {
  uploads.get(key)?.gone.abort()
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
