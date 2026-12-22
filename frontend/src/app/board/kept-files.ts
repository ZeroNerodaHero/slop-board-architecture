import { readDrafts, subscribeDrafts } from '@/app/board/drafts'

interface HeldFile {
  key: string
  file: File | { name: string }
}

const kept = new Map<string, File>()
const holders = new Map<object, readonly string[]>()
let watching = false
let due = false

function sweep() {
  due = false
  if (kept.size === 0) return
  const wanted = new Set([...holders.values()].flat())
  for (const draft of readDrafts()) for (const item of draft.media) wanted.add(item.key)
  for (const key of kept.keys()) if (!wanted.has(key)) kept.delete(key)
}

function sweepSoon() {
  if (due || kept.size === 0) return
  due = true
  queueMicrotask(sweep)
}

export function keptFile(key: string): File | undefined {
  return kept.get(key)
}

export function holdFiles(holder: object, files: readonly HeldFile[]) {
  if (!watching) {
    watching = true
    subscribeDrafts(sweepSoon)
  }
  holders.set(
    holder,
    files.map((item) => item.key)
  )
  for (const item of files) if (item.file instanceof File) kept.set(item.key, item.file)
  sweepSoon()
}

export function releaseFiles(holder: object) {
  holders.delete(holder)
  sweepSoon()
}
