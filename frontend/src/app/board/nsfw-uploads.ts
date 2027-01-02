const flagged = new Set<string>()

export function noteNsfw(id: string) {
  flagged.add(id)
}

export function isNsfwUpload(id: string | null | undefined): boolean {
  return !!id && flagged.has(id)
}
