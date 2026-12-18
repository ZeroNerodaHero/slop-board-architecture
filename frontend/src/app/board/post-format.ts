import { createElement, type ReactNode } from 'react'

export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'bare'; text: string }
  | { kind: 'quote'; id: number; text: string }
  | { kind: 'link'; href: string; label: string; text: string }
  | { kind: 'em' | 'strong'; children: Inline[] }

export type Line = { kind: 'plain' | 'green' | 'header'; parts: Inline[] }

export interface FormatParts {
  link: (href: string, label: string, key: string) => ReactNode
  quote?: (id: number, key: string) => ReactNode
  bare?: (text: string, key: string) => ReactNode
}

const LABEL_MAX = 120
const DEST_MAX = 500
const BLOCKED_PATHS = ['/api/', '/chat/', '/rt', '/events', '/voice', '/_slot/', '/link', '/oauth']
const OPEN_BEFORE = new Set(['(', '[', '{', '"', "'", '>'])
const OPEN_AFTER = new Set(['[', '(', '"', "'"])
const DEST_BAD = new Set(['<', '>', '"', '`', '\\', '[', ']'])

function hidden(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0xad ||
    code === 0x61c ||
    code === 0x200b ||
    code === 0x200e ||
    code === 0x200f ||
    (code >= 0x2028 && code <= 0x202e) ||
    (code >= 0x2060 && code <= 0x2064) ||
    (code >= 0x2066 && code <= 0x2069) ||
    code === 0xfeff ||
    (code >= 0xe0000 && code <= 0xe007f)
  )
}

function hasHidden(text: string): boolean {
  for (const ch of text) if (hidden(ch.codePointAt(0) ?? 0)) return true
  return false
}

function wordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}]/u.test(ch)
}

function space(ch: string | undefined): boolean {
  return ch !== undefined && /\s/u.test(ch)
}

function charBefore(line: string, at: number): string | undefined {
  if (at <= 0) return undefined
  const code = line.charCodeAt(at - 1)
  if (code >= 0xdc00 && code <= 0xdfff && at >= 2) return line.slice(at - 2, at)
  return line.charAt(at - 1)
}

function charAt(line: string, at: number): string | undefined {
  if (at >= line.length) return undefined
  return String.fromCodePoint(line.codePointAt(at) ?? 0)
}

function bareEnd(line: string, from: number, to: number): number {
  let open = 0
  let close = 0
  for (let i = from; i < to; i++) {
    const ch = line.charAt(i)
    if (ch === '(') open++
    else if (ch === ')') close++
  }
  let end = to
  while (end > from) {
    const ch = line.charAt(end - 1)
    if (ch === ')' && close > open) close--
    else if (!'*.,!?:;\'"'.includes(ch)) break
    end--
  }
  return end
}

function quoteAt(line: string, at: number): boolean {
  const digit = line.charAt(at + 2)
  return line.charAt(at) === '>' && line.charAt(at + 1) === '>' && digit >= '0' && digit <= '9'
}

function startsHttp(text: string, at: number): number {
  const head = text.slice(at, at + 8).toLowerCase()
  if (head.startsWith('https://')) return 8
  if (head.startsWith('http://')) return 7
  return 0
}

function bareHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, '')
}

function ipHost(host: string): boolean {
  return host.startsWith('[') || /^[\d.]+$/.test(host)
}

export function safeHref(dest: string, origin?: string): string | null {
  if (dest.length === 0 || dest.length > DEST_MAX || startsHttp(dest, 0) === 0) return null
  for (const ch of dest) {
    const code = ch.codePointAt(0) ?? 0
    if (code <= 0x20 || hidden(code) || DEST_BAD.has(ch)) return null
  }
  let url: URL
  try {
    url = new URL(dest)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.username || url.password) return null
  const host = url.hostname
  if (!host.includes('.') || host.split('.').some((label) => !label) || ipHost(host)) return null
  if (url.href.length > DEST_MAX) return null
  if (origin && url.origin === origin && BLOCKED_PATHS.some((path) => url.pathname.startsWith(path))) return null
  return url.href
}

function addressHost(token: string): string | null {
  const word = token
    .normalize('NFKC')
    .replace(/[\u3002\uff0e\uff61]/g, '.')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
  if (!word) return null
  const scheme = startsHttp(word, 0)
  const rest = scheme ? word.slice(scheme) : word
  const host = (rest.split(/[/?#\\]/, 1)[0] ?? '')
    .replace(/^.*@/, '')
    .replace(/:\d*$/, '')
    .toLowerCase()
  const labels = host.split('.')
  if (!scheme && (labels.length < 2 || !/^\p{L}{2,}$/u.test(labels[labels.length - 1] ?? ''))) return null
  try {
    return new URL(`http://${host}`).hostname
  } catch {
    return host
  }
}

function labelOk(label: string, href: string): boolean {
  if (label.length === 0 || label.length > LABEL_MAX || !label.trim() || hasHidden(label)) return false
  const real = bareHost(new URL(href).hostname)
  for (const token of label.split(/\s+/)) {
    if (!token) continue
    const shown = addressHost(token)
    if (shown !== null && bareHost(shown) !== real) return false
  }
  return true
}

function readLink(line: string, at: number, origin?: string): { end: number; href: string; label: string } | null {
  let close = -1
  const labelLimit = Math.min(line.length, at + 1 + LABEL_MAX + 1)
  for (let i = at + 1; i < labelLimit; i++) {
    const ch = line.charAt(i)
    if (ch === '[') return null
    if (ch === ']') {
      close = i
      break
    }
  }
  if (close < 0 || line.charAt(close + 1) !== '(') return null
  const start = close + 2
  if (startsHttp(line, start) === 0) return null
  let depth = 0
  let end = -1
  const destLimit = Math.min(line.length, start + DEST_MAX + 1)
  for (let i = start; i < destLimit; i++) {
    const ch = line.charAt(i)
    if (ch === '(') depth++
    else if (ch === ')') {
      if (depth === 0) {
        end = i
        break
      }
      depth--
    } else if (DEST_BAD.has(ch) || space(ch)) return null
  }
  if (end < 0) return null
  const href = safeHref(line.slice(start, end), origin)
  if (!href) return null
  const label = line.slice(at + 1, close)
  if (!labelOk(label, href)) return null
  return { end: end + 1, href, label }
}

type Stars = { kind: 'stars'; text: string; open: boolean; close: boolean; pair: number; opened: boolean }
type Token = Inline | Stars

function tokens(line: string, origin?: string): Token[] {
  const out: Token[] = []
  let from = 0
  const flush = (to: number) => {
    if (to > from) {
      const last = out[out.length - 1]
      const text = line.slice(from, to)
      if (last && last.kind === 'text') last.text += text
      else out.push({ kind: 'text', text })
    }
  }
  let i = 0
  while (i < line.length) {
    const ch = line.charAt(i)
    if (ch === '>' && line.charAt(i + 1) === '>' && line.charAt(i + 2) >= '0' && line.charAt(i + 2) <= '9') {
      let j = i + 2
      while (j < line.length && line.charAt(j) >= '0' && line.charAt(j) <= '9') j++
      flush(i)
      const text = line.slice(i, j)
      out.push({ kind: 'quote', id: Number(text.slice(2)), text })
      from = i = j
      continue
    }
    if ((ch === 'h' || ch === 'H') && startsHttp(line, i) && !wordChar(charBefore(line, i))) {
      let j = i
      while (j < line.length && !space(line.charAt(j)) && !quoteAt(line, j)) j++
      j = bareEnd(line, i, j)
      flush(i)
      out.push({ kind: 'bare', text: line.slice(i, j) })
      from = i = j
      continue
    }
    if (ch === '[') {
      const link = readLink(line, i, origin)
      if (link) {
        flush(i)
        out.push({ kind: 'link', href: link.href, label: link.label, text: line.slice(i, link.end) })
        from = i = link.end
        continue
      }
    }
    if (ch === '*') {
      let j = i
      while (line.charAt(j) === '*') j++
      if (j - i <= 3) {
        const before = charBefore(line, i)
        const after = charAt(line, j)
        const open = (before === undefined || space(before) || OPEN_BEFORE.has(before)) && (wordChar(after) || (after !== undefined && OPEN_AFTER.has(after)))
        const close = before !== undefined && !space(before) && !wordChar(after)
        if (open || close) {
          flush(i)
          const parts = j - i === 3 ? (close ? ['*', '**'] : ['**', '*']) : [line.slice(i, j)]
          for (const part of parts) out.push({ kind: 'stars', text: part, open, close, pair: -1, opened: false })
          from = j
        }
      }
      i = j
      continue
    }
    i++
  }
  flush(line.length)
  return out
}

function pairStars(list: Token[]) {
  const stack: { tok: Stars; at: number; kind: 'em' | 'strong' }[] = []
  list.forEach((tok, i) => {
    if (tok.kind !== 'stars') return
    const kind = tok.text.length === 2 ? 'strong' : 'em'
    const top = stack[stack.length - 1]
    if (tok.close && top && top.kind === kind) {
      stack.pop()
      top.tok.pair = i
      tok.pair = top.at
    } else if (tok.open && !stack.some((s) => s.kind === kind)) {
      tok.opened = true
      stack.push({ tok, at: i, kind })
    }
  })
}

function build(list: Token[], from: number, to: number, dropOpen: boolean): Inline[] {
  const out: Inline[] = []
  const text = (value: string) => {
    const last = out[out.length - 1]
    if (last && last.kind === 'text') last.text += value
    else out.push({ kind: 'text', text: value })
  }
  let i = from
  while (i < to) {
    const tok = list[i]
    if (!tok) break
    if (tok.kind === 'stars') {
      if (tok.pair > i && tok.pair < to) {
        out.push({ kind: tok.text.length === 2 ? 'strong' : 'em', children: build(list, i + 1, tok.pair, dropOpen) })
        i = tok.pair + 1
        continue
      }
      if (!(dropOpen && tok.opened)) text(tok.text)
    } else if (tok.kind === 'text') text(tok.text)
    else out.push(tok)
    i++
  }
  return out
}

export function parseInline(line: string, origin?: string, dropOpen = false): Inline[] {
  const list = tokens(line, origin)
  pairStars(list)
  return build(list, 0, list.length, dropOpen)
}

function headerRest(line: string): string | null {
  if (line.charAt(0) !== '#') return null
  let i = 1
  while (line.charAt(i) === ' ' || line.charAt(i) === '\t') i++
  if (i === 1) return null
  const rest = line.slice(i).trim()
  return rest ? rest : null
}

export function greenLine(line: string): boolean {
  return line.startsWith('>') && !/^>>\d/.test(line)
}

export function parseLine(line: string, origin?: string, dropOpen = false): Line {
  if (greenLine(line)) return { kind: 'green', parts: parseInline(line, origin, dropOpen) }
  const rest = headerRest(line)
  if (rest !== null) return { kind: 'header', parts: parseInline(rest, origin, dropOpen) }
  return { kind: 'plain', parts: parseInline(line, origin, dropOpen) }
}

export function normalize(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

export function parsePost(text: string, origin?: string): Line[][] {
  return normalize(text)
    .split(/\n\n+/)
    .map((para) => para.split('\n').map((line) => parseLine(line, origin)))
}

function plainParts(parts: Inline[]): string {
  let out = ''
  for (const part of parts) {
    if ('children' in part) out += plainParts(part.children)
    else if (part.kind === 'link') out += part.label
    else out += part.text
  }
  return out
}

export function plainLine(line: string): string {
  return plainParts(parseLine(line).parts)
}

const CUT_LINK = /\[([^[\]\n]{1,120})\]\((?:h[^\s)]*)?$/i
const CUT_LABEL = /\[([^[\]\n]{1,120})$/

function trimCut(line: string): string {
  const link = CUT_LINK.exec(line.slice(-LABEL_MAX - 3 - DEST_MAX))
  if (link) return line.slice(0, line.length - link[0].length) + (link[1] ?? '')
  const label = CUT_LABEL.exec(line.slice(-LABEL_MAX - 2))
  if (label?.[1]?.trim()) return line.slice(0, line.length - label[0].length) + label[1]
  return line
}

export function plainPost(text: string, cut = false): string {
  const lines = normalize(text).split('\n')
  return lines
    .map((line, i) => {
      if (!cut || i !== lines.length - 1) return plainLine(line)
      return plainParts(parseLine(trimCut(line), undefined, true).parts)
    })
    .join('\n')
}

export function plainSnippet(text: string, max: number): string {
  let length = 0
  for (const _ of text) if (++length >= max) break
  return plainPost(text, length >= max)
}

export function quoteIds(text: string): number[] {
  const ids: number[] = []
  const walk = (parts: Inline[]) => {
    for (const part of parts) {
      if (part.kind === 'quote') ids.push(part.id)
      else if (part.kind === 'em' || part.kind === 'strong') walk(part.children)
    }
  }
  for (const line of normalize(text).split('\n')) walk(parseLine(line).parts)
  return ids
}

export function renderInline(parts: Inline[], with_: FormatParts, key = ''): ReactNode[] {
  return parts.map((part, i) => {
    const k = `${key}${i}`
    switch (part.kind) {
      case 'text':
        return part.text
      case 'bare':
        return with_.bare ? with_.bare(part.text, k) : part.text
      case 'quote':
        return with_.quote ? with_.quote(part.id, k) : part.text
      case 'link':
        return with_.link(part.href, part.label, k)
      case 'em':
        return createElement('em', { key: k, className: 'italic' }, ...renderInline(part.children, with_, `${k}.`))
      case 'strong':
        return createElement('strong', { key: k, className: 'font-bold' }, ...renderInline(part.children, with_, `${k}.`))
    }
  })
}

export function lineClass(line: Line): string {
  if (line.kind === 'green') return 'text-increase'
  if (line.kind === 'header') return 'font-semibold'
  return ''
}
