import { cloneElement, createElement, type ReactNode } from 'react'

import type { Signs } from '../../shared-components/about/sign-font.ts'
import { markedPieces, type Pieces } from '../../shared-components/direction-marks.ts'

export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'bare'; href: string; text: string; host: string | null }
  | { kind: 'quote'; id: number; text: string }
  | { kind: 'link'; href: string; label: string; text: string; host: string | null }
  | { kind: 'em' | 'strong'; children: Inline[] }

export type LinkPart = Extract<Inline, { href: string }>

export type Line = { kind: 'plain' | 'green' | 'header'; parts: Inline[] }

export interface FormatParts {
  link: (href: string, label: string, key: string, host: string | null) => ReactNode
  quote?: (id: number, key: string) => ReactNode
  draw?: (text: string, key: string) => ReactNode
  signs?: Signs
}

export const POSTER_FROM = 'a poster put this link here.'
const LABEL_MAX = 120
const DEST_MAX = 500
const ACTING_PATHS = ['/api', '/chat/', '/rt', '/events', '/voice', '/_slot/', '/link', '/oauth']
const OPEN_BEFORE = new Set(['(', '[', '{', '"', "'", '>', '\u201c', '\u2018', '\u00ab'])
const OPEN_AFTER = new Set(['[', '(', '"', "'", '\u201c', '\u2018', '\u00ab'])
const LINK_OPENERS = new Set(['*', '(', '[', '{', '"', "'", '\u201c', '\u2018', '\u00ab'])
const BIDI = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/
const HOST_MAX = 80
const LOCAL_TLDS = new Set(['localhost', 'local', 'localdomain', 'internal', 'lan', 'home', 'arpa'])
const DEST_BAD = new Set(['<', '>', '"', '`', '\\', '[', ']'])
const BARE_STOPS = new Set('\u3001\u3002\uff0c\uff0e\uff01\uff1f\uff1a\uff1b\u2026\u2014\u201c\u201d\uff08\uff09\u300c\u300d\u300e\u300f\u3010\u3011\u300a\u300b\u3008\u3009\uff3b\uff3d\uff5b\uff5d')
const BARE_TRAIL = '.,!?:;\'"\u00bb\u2019'
const BARE_PAIRS: Record<string, string> = { ')': '(', '}': '{' }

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

function bareEnd(line: string, from: number, starOpen: boolean): number {
  const extra: Record<string, number> = { ')': 0, '}': 0 }
  let end = from
  for (; end < line.length; end++) {
    const ch = line.charAt(end)
    if (space(ch) || DEST_BAD.has(ch) || BARE_STOPS.has(ch)) break
    for (const close in BARE_PAIRS) {
      if (ch === close) extra[close]!++
      else if (ch === BARE_PAIRS[close]) extra[close]!--
    }
  }
  while (end > from) {
    const ch = line.charAt(end - 1)
    if (extra[ch]! > 0) extra[ch]!--
    else if (ch === '*' ? !starOpen || !/[\p{L}\p{N})*]/u.test(line.charAt(end - 2)) : !BARE_TRAIL.includes(ch)) break
    end--
  }
  return end
}

function gap(ch: string | undefined): boolean {
  return ch === undefined || ch === ' ' || ch === '\t'
}

function standsAlone(line: string, at: number, end: number): boolean {
  let left = at
  for (let n = 0; n < 4 && left > 0; n++) {
    const ch = line.charAt(left - 1)
    if (!LINK_OPENERS.has(ch) && !(ch === '>' && left - 1 === 0)) break
    left--
  }
  if (!gap(charBefore(line, left))) return false
  let right = end
  for (let n = 0; n < 6; n++) {
    const ch = charAt(line, right)
    if (ch === undefined || !PUNCT.test(ch)) break
    right += ch.length
  }
  return gap(charAt(line, right))
}

function startsHttp(text: string, at: number): number {
  const head = text.slice(at, at + 8).toLowerCase()
  if (head.startsWith('https://')) return 8
  if (head.startsWith('http://')) return 7
  return 0
}

function startsWww(text: string, at: number): boolean {
  return text.slice(at, at + 4).toLowerCase() === 'www.'
}

function bareHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, '')
}

function ipHost(host: string): boolean {
  return host.startsWith('[') || /^[\d.]+$/.test(host)
}

function pageOrigin(origin?: string): string {
  if (origin !== undefined) return origin
  return typeof location === 'undefined' ? '' : location.origin
}

function sitePathRefused(raw: string): boolean {
  let path = raw
  for (let round = 0; round < 3; round++) {
    let decoded: string
    try {
      decoded = decodeURIComponent(path)
    } catch {
      return true
    }
    if (decoded === path) break
    path = decoded
  }
  try {
    if (decodeURIComponent(path) !== path) return true
  } catch {
    return true
  }
  if (path.includes('\\')) return true
  path = path.toLowerCase().replace(/\/+/g, '/')
  if (path.split('/').some((segment) => segment === '.' || segment === '..')) return true
  return ACTING_PATHS.some((prefix) => path.startsWith(prefix))
}

function withoutList(url: URL): string {
  if (!url.search) return url.href
  const kept = url.search
    .slice(1)
    .split('&')
    .filter((pair) => {
      const name = pair.split('=', 1)[0] ?? ''
      try {
        return decodeURIComponent(name.replace(/\+/g, ' ')) !== 'list'
      } catch {
        return true
      }
    })
  url.search = kept.length ? `?${kept.join('&')}` : ''
  return url.href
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
  if (host.length > HOST_MAX) return null
  const top = host.slice(host.lastIndexOf('.') + 1)
  if (!(/^[a-z]{2,}$/.test(top) || top.startsWith('xn--')) || LOCAL_TLDS.has(top)) return null
  if (url.href.length > DEST_MAX) return null
  const site = pageOrigin(origin)
  if (!site || bareHost(host) !== bareHost(new URL(site).hostname)) return url.href
  if (sitePathRefused(url.pathname)) return null
  return withoutList(url)
}

const SCRIPTS = [
  /\p{Script=Latin}/u,
  /\p{Script=Cyrillic}/u,
  /\p{Script=Greek}/u,
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u,
  /\p{Script=Hangul}/u,
  /\p{Script=Arabic}/u,
  /\p{Script=Hebrew}/u,
  /\p{Script=Devanagari}/u,
  /\p{Script=Thai}/u
]
const WORD = /[\p{L}\p{N}\p{M}]/u
const LETTER = /\p{L}/u
const PUNCT = /\p{P}/u

function oneScript(word: string[]): boolean {
  let script: RegExp | null = null
  for (const ch of word) {
    if (!LETTER.test(ch)) continue
    if (script) {
      if (!script.test(ch)) return false
      continue
    }
    script = SCRIPTS.find((each) => each.test(ch)) ?? null
    if (!script) return false
  }
  return true
}

const UNSEEN = /[^\S ]|[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u

const NOT_PLAIN = /[\p{Lm}\ua78f]|(?![0-9])\p{N}|>>[0-9]/u
const MARK = /\p{M}/u
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u

function plainLabel(label: string): boolean {
  if (UNSEEN.test(label)) return false
  const normal = label.normalize('NFKC')
  if (NOT_PLAIN.test(normal) || !LETTER_OR_DIGIT.test(normal)) return false
  const chars = Array.from(normal)
  let word: string[] = []
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i] ?? ''
    if (WORD.test(ch)) {
      if (word.length === 0 && MARK.test(ch)) return false
      word.push(ch)
      continue
    }
    if (!oneScript(word)) return false
    word = []
    if (ch === ' ') {
      if (i === 0 || i === chars.length - 1 || chars[i - 1] === ' ') return false
      continue
    }
    if (!PUNCT.test(ch)) return false
    if (WORD.test(chars[i - 1] ?? '') && WORD.test(chars[i + 1] ?? '')) return false
  }
  return oneScript(word)
}

function sameAddress(label: string, href: string): boolean {
  return /^[\x21-\x7e]+$/.test(label) && safeHref(label) === href
}

export function shownHost(href: string): string {
  return bareHost(new URL(href).hostname)
}

function labelHost(label: string, href: string): string | null {
  if (sameAddress(label, href) || plainLabel(label)) return null
  return shownHost(href)
}

function typedHost(text: string, href: string): string | null {
  const host = text.slice(startsHttp(text, 0)).split(/[/?#]/, 1)[0] ?? ''
  return /^[\x21-\x7e]+$/.test(host) ? null : shownHost(href)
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
  if (label.length === 0 || !label.trim()) return null
  return { end: end + 1, href, label }
}

type Stars = { kind: 'stars'; text: string; open: boolean; close: boolean; pair: number; opened: boolean }
type Token = Inline | Stars

function tokens(line: string, origin?: string): Token[] {
  const out: Token[] = []
  const bidi = BIDI.test(line)
  let starOpen = false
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
    const www = (ch === 'w' || ch === 'W') && startsWww(line, i)
    if ((www || ((ch === 'h' || ch === 'H') && startsHttp(line, i))) && !wordChar(charBefore(line, i))) {
      const end = bareEnd(line, i, starOpen)
      const text = line.slice(i, end)
      const href = safeHref(www ? `https://${text}` : text, origin)
      if (href) {
        flush(i)
        out.push({ kind: 'bare', href, text, host: typedHost(text, href) })
        from = end
      }
      i = end
      continue
    }
    if (ch === '[') {
      const link = readLink(line, i, origin)
      if (link) {
        flush(i)
        const alone = !bidi && standsAlone(line, i, link.end)
        const host = alone ? labelHost(link.label, link.href) : shownHost(link.href)
        out.push({ kind: 'link', href: link.href, label: link.label, text: line.slice(i, link.end), host })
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
        const close = before !== undefined && before !== '\\' && !space(before) && !wordChar(after)
        const open = !close && (before === undefined || space(before) || OPEN_BEFORE.has(before)) && ((wordChar(after) && !/\p{Lm}/u.test(after ?? '')) || (after !== undefined && OPEN_AFTER.has(after)))
        if (open || close) {
          flush(i)
          starOpen ||= open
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

function dropCutStars(list: Token[]) {
  const last = list[list.length - 1]
  if (!last || last.kind !== 'stars' || last.pair !== -1) return
  last.text = ''
  for (let i = list.length - 2; i >= 0; i--) {
    const tok = list[i]
    if (tok?.kind === 'stars' && tok.opened && tok.pair === -1) {
      tok.text = ''
      return
    }
  }
}

function build(list: Token[], from: number, to: number): Inline[] {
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
        out.push({ kind: tok.text.length === 2 ? 'strong' : 'em', children: build(list, i + 1, tok.pair) })
        i = tok.pair + 1
        continue
      }
      if (tok.text) text(tok.text)
    } else if (tok.kind === 'text') text(tok.text)
    else out.push(tok)
    i++
  }
  return out
}

export function parseInline(line: string, origin?: string, cutEnd = false): Inline[] {
  const list = tokens(line, origin)
  pairStars(list)
  if (cutEnd) dropCutStars(list)
  return build(list, 0, list.length)
}

function headerRest(line: string): string | null {
  if (line.charAt(0) !== '#') return null
  let i = 1
  while (line.charAt(i) === ' ') i++
  if (i === 1) return null
  const rest = line.slice(i).trim()
  return rest ? rest : null
}

export function greenLine(line: string): boolean {
  return line.startsWith('>') && !/^>>\d/.test(line)
}

export function parseLine(line: string, origin?: string, cutEnd = false): Line {
  if (greenLine(line)) return { kind: 'green', parts: parseInline(line, origin, cutEnd) }
  const rest = headerRest(line)
  if (rest !== null) return { kind: 'header', parts: parseInline(rest, origin, cutEnd) }
  return { kind: 'plain', parts: parseInline(line, origin, cutEnd) }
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

function httpPrefix(dest: string): boolean {
  const lower = dest.toLowerCase()
  return lower.startsWith('http://') || lower.startsWith('https://') || 'http://'.startsWith(lower) || 'https://'.startsWith(lower)
}

function trimCut(line: string): string {
  const open = line.lastIndexOf('[')
  if (open < 0 || line.length - open > LABEL_MAX + DEST_MAX + 3) return line
  const close = line.indexOf('](', open)
  if (close < 0) return line
  const label = line.slice(open + 1, close)
  if (!label.trim() || label.length > LABEL_MAX || label.includes(']')) return line
  const dest = line.slice(close + 2)
  if (!httpPrefix(dest)) return line
  let depth = 0
  for (const ch of dest) {
    if (space(ch) || DEST_BAD.has(ch)) return line
    if (ch === '(') depth++
    else if (ch === ')' && --depth < 0) return line
  }
  return line.slice(0, open) + label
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

export function flatPost(text: string): string {
  return plainPost(text).replace(/\s+/g, ' ').trim()
}

export function plainSnippet(text: string, max: number): string {
  let length = 0
  for (const _ of text) if (++length >= max) break
  return plainPost(text, length >= max)
}

const URLS = /(?:https?:\/\/|www\.)\S+/gi

function stripUrls(text: string): string {
  return text.replace(URLS, '').replace(/[ \t]{2,}/g, ' ').trim()
}

export function opLines(text: string, most = 140): string[] {
  return stripUrls(plainSnippet(text, most))
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}

const QUOTE_CACHE_MAX = 4000
const quoteCache = new Map<string, number[]>()

export function quoteIdsOf(text: string): number[] {
  const hit = quoteCache.get(text)
  if (hit) return hit
  const ids = quoteIds(text)
  if (quoteCache.size >= QUOTE_CACHE_MAX) quoteCache.clear()
  quoteCache.set(text, ids)
  return ids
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

export function postLinks(text: string, origin?: string): LinkPart[] {
  const found: LinkPart[] = []
  const walk = (parts: Inline[]) => {
    for (const part of parts) {
      if (part.kind === 'link' || part.kind === 'bare') found.push(part)
      else if (part.kind === 'em' || part.kind === 'strong') walk(part.children)
    }
  }
  for (const line of normalize(text).split('\n')) walk(parseLine(line, origin).parts)
  return found
}

const keyed = (pieces: Pieces, key: string) => (typeof pieces === 'string' || Array.isArray(pieces) ? pieces : cloneElement(pieces, { key }))

export function renderInline(parts: Inline[], with_: FormatParts, key = ''): ReactNode[] {
  return parts.map((part, i) => {
    const k = `${key}${i}`
    switch (part.kind) {
      case 'text':
        return with_.draw ? with_.draw(part.text, k) : keyed(markedPieces(part.text, with_.signs), k)
      case 'bare':
        return with_.link(part.href, part.text, k, part.host)
      case 'quote':
        return with_.quote ? with_.quote(part.id, k) : part.text
      case 'link':
        return with_.link(part.href, part.label, k, part.host)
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
