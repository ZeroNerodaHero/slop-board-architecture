const KEY = 'home-board'

let kept = load()

function load(): string {
  try {
    return sessionStorage.getItem(KEY) ?? ''
  } catch {
    return ''
  }
}

export function keptBoard(): string {
  return kept
}

export function keepBoard(slug: string) {
  kept = slug
  try {
    sessionStorage.setItem(KEY, slug)
  } catch {
    return
  }
}
