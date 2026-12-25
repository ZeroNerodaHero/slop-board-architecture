export interface Piece {
  text: string
  found: boolean
}

const ANYWHERE_FROM = 3
const WORD_CHAR = /[\p{L}\p{N}]$/u
const PLAIN = /^[a-z0-9]+$/i

export function wordsOf(query: string): string[] {
  return [...new Set(query.trim().split(/\s+/).filter(Boolean))]
}

export function enoughToSearch(query: string): boolean {
  return wordsOf(query).some((word) => [...word].length >= 2)
}

const startsOnly = (word: string) => word.length < ANYWHERE_FROM && PLAIN.test(word)

export function foundPieces(text: string, query: string): Piece[] {
  const words = wordsOf(query).sort((a, b) => b.length - a.length)
  if (words.length === 0) return [{ text, found: false }]
  const any = new RegExp(words.map((word) => word.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')).join('|'), 'gi')
  const pieces: Piece[] = []
  let done = 0
  for (let hit = any.exec(text); hit; hit = any.exec(text)) {
    const [word] = hit
    if (startsOnly(word) && WORD_CHAR.test(text.slice(0, hit.index))) {
      any.lastIndex = hit.index + 1
      continue
    }
    if (hit.index > done) pieces.push({ text: text.slice(done, hit.index), found: false })
    pieces.push({ text: word, found: true })
    done = hit.index + word.length
  }
  if (done < text.length || pieces.length === 0) pieces.push({ text: text.slice(done), found: false })
  return pieces
}
