import { readDrafts, subscribeDrafts } from '@/app/board/drafts'
import { leaveUpload } from '@/app/board/upload-once'
import type { RecordedClip } from '@/shared-components/useVoiceRecorder'

interface HeldFile {
  key: string
  file: File | { name: string }
}

const kept = new Map<string, File>()
const clips = new Map<string, RecordedClip>()
const holders = new Map<object, readonly string[]>()
let watching = false
let due = false

function sweep() {
  due = false
  if (kept.size === 0 && clips.size === 0) return
  const drafts = readDrafts()
  for (const id of clips.keys()) if (!drafts.some((draft) => draft.id === id)) clips.delete(id)
  const wanted = new Set([...holders.values()].flat())
  for (const draft of drafts) for (const item of draft.media) wanted.add(item.key)
  for (const key of kept.keys()) {
    if (wanted.has(key)) continue
    kept.delete(key)
    leaveUpload(key)
  }
}

function sweepSoon() {
  if (due || (kept.size === 0 && clips.size === 0)) return
  due = true
  queueMicrotask(sweep)
}

function watch() {
  if (watching) return
  watching = true
  subscribeDrafts(sweepSoon)
}

export function keptClip(draftId: string): RecordedClip | undefined {
  return clips.get(draftId)
}

export function keepClip(draftId: string, clip: RecordedClip) {
  watch()
  clips.set(draftId, clip)
  sweepSoon()
}

export function dropClip(draftId: string, only?: Blob) {
  if (!only || clips.get(draftId)?.blob === only) clips.delete(draftId)
}

export function keptFile(key: string): File | undefined {
  return kept.get(key)
}

export function holdFiles(holder: object, files: readonly HeldFile[]) {
  watch()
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
