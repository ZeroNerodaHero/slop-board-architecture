import { againIfCut, CutShort } from '@/infra/api'
import { NoAnswer } from '@/infra/ask-beside'
import { accountAtom } from '@/infra/atoms/auth-atoms'
import { store } from '@/infra/store'

type Run = (again: AbortSignal | undefined, gone: AbortSignal) => Promise<string>

interface Upload {
  made: Promise<string>
  gone: AbortController
  drop: () => void
  last: boolean
}

export class UploadLeft extends Error {
  constructor() {
    super('taken out')
  }
}

const uploads = new Map<string, Upload>()
const unanswered = new Set<string>()
const sent = new Map<string, number>()
const watchers = new Set<() => void>()

const nothing = () => {}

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
  const first = new AbortController()
  let running = first
  let drop = nothing
  const send = (again?: AbortSignal) => {
    if (!again) return run(undefined, first.signal)
    upload.last = true
    running = gone
    return run(again, again)
  }
  const made = new Promise<string>((done, fail) => {
    drop = () => {
      fail(new UploadLeft())
      running.abort()
    }
    againIfCut(send, last ? undefined : gone.signal).then(done, fail)
  }).finally(() => {
    off()
    upload.drop = nothing
    uploadMoved(key, null)
  })
  const upload: Upload = { made, gone, drop, last }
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
    if (held.last || err instanceof UploadLeft) throw err
    return uploads.get(key)?.made ?? begin(key, run, true)
  })
}

export function leaveUpload(key: string) {
  uploads.get(key)?.gone.abort()
}

export function dropUpload(key: string) {
  const held = uploads.get(key)
  uploads.delete(key)
  held?.drop()
  held?.gone.abort()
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
