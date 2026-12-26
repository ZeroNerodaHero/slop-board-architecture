export interface Piece {
  text: string
  found: boolean
}

const ANYWHERE_FROM = 3
const WORD_CHAR = /[\p{L}\p{N}]$/u
const PLAIN = /^[a-z0-9]+$/i
const LINE_LEAD = 24
const LINE_MOST = 200

export function wordsOf(query: string): string[] {
  return [...new Set(query.trim().split(/\s+/).filter(Boolean))]
}

export function enoughToSearch(query: string): boolean {
  return wordsOf(query).some((word) => [...word].length >= 2)
}

const BOARD_NAMED = /(?:^|\s)\/([a-z0-9]{1,32})\/(?=\s)/gi

export function namedBoard(typed: string, known: (slug: string) => boolean): { slug: string; rest: string } | null {
  for (const hit of typed.matchAll(BOARD_NAMED)) {
    const slug = (hit[1] ?? '').toLowerCase()
    if (known(slug)) return { slug, rest: `${typed.slice(0, hit.index)} ${typed.slice(hit.index + hit[0].length + 1)}`.trimStart() }
  }
  return null
}

const startsOnly = (word: string) => word.length < ANYWHERE_FROM && PLAIN.test(word)

function* hitsOf(text: string, words: string[], anywhere = false): Generator<{ at: number; word: string }> {
  if (words.length === 0) return
  const any = new RegExp(words.map((word) => word.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')).join('|'), 'gi')
  for (let hit = any.exec(text); hit; hit = any.exec(text)) {
    const [word] = hit
    if (!anywhere && startsOnly(word) && WORD_CHAR.test(text.slice(Math.max(0, hit.index - 2), hit.index))) any.lastIndex = hit.index + 1
    else yield { at: hit.index, word }
  }
}

export function holdsWords(text: string, query: string): boolean {
  const words = wordsOf(query)
  return words.length > 0 && words.every((word) => !hitsOf(text, [word]).next().done)
}

export function foundLine(text: string, query: string, lead = LINE_LEAD, anywhere = false): string {
  const letters = [...text]
  const first = hitsOf(text, wordsOf(query), anywhere).next()
  const at = first.done ? 0 : Array.from(text.slice(0, first.value.at)).length
  let from = Math.max(0, at - lead)
  const gap = from > 0 ? letters.indexOf(' ', from) : -1
  if (gap >= 0 && gap < at) from = gap + 1
  const to = from + LINE_MOST
  return `${from > 0 ? '\u2026' : ''}${letters.slice(from, to).join('')}${to < letters.length ? '\u2026' : ''}`
}

export function foundPieces(text: string, query: string, anywhere = false): Piece[] {
  const pieces: Piece[] = []
  let done = 0
  for (const { at, word } of hitsOf(text, wordsOf(query).sort((a, b) => b.length - a.length), anywhere)) {
    if (at > done) pieces.push({ text: text.slice(done, at), found: false })
    pieces.push({ text: word, found: true })
    done = at + word.length
  }
  if (done < text.length || pieces.length === 0) pieces.push({ text: text.slice(done), found: false })
  return pieces
}
