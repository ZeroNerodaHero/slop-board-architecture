const uploads = new Map<string, Promise<string>>()

export function startUpload(key: string, run: () => Promise<string>): Promise<string> {
  const held = uploads.get(key)
  if (held) return held
  const made = run()
  uploads.set(key, made)
  made.catch(() => {
    if (uploads.get(key) === made) uploads.delete(key)
  })
  return made
}

export function finishUpload(key: string, run: () => Promise<string>): Promise<string> {
  const held = uploads.get(key)
  return held ? held.catch(() => startUpload(key, run)) : startUpload(key, run)
}

export function hasUpload(key: string): boolean {
  return uploads.has(key)
}

export function forgetUploads(keys: readonly string[]) {
  for (const key of keys) uploads.delete(key)
}
