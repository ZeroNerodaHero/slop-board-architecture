import { Fragment, useMemo } from 'react';
import { Link } from 'react-router-dom';

import { isSameOrigin, linkHref } from '@/infra/about';
import { hasCode, splitCode } from '@/infra/code-text';
import { onlyEmotes, plainEmotes, splitEmotes, useEmotes } from '@/infra/emotes';
import { splitMentions } from '@/infra/mention-text';
import { type Signs, signsIn } from '@/shared-components/about/sign-font';
import { CodeBlock, InlineCode } from '@/shared-components/ChatCode';
import { ClosedText } from '@/shared-components/ClosedText';
import { hasMarks, markedPieces } from '@/shared-components/direction-marks';
import { Emote } from '@/shared-components/Emote';
import { ExternalLink, siteOf } from '@/shared-components/ExternalLink';
import { LinkWords } from '@/shared-components/LinkWords';
import { Mention } from '@/shared-components/Mention';
import { drawnWhole, textBound } from '@/shared-components/text-bound';
import { cn } from '@/utils/cn';
import { realHost } from '@/utils/real-host';

const LINK_RE =
  /(^|[^\p{L}\p{N}])((?:https?:\/\/|www\.)[^\s\u3001\u3002\uff0c\uff0e\uff01\uff1f\uff1a\uff1b\u2026\u2014\u201c\u201d\uff08\uff09\u300c\u300d\u300e\u300f\u3010\u3011\u300a\u300b\u3008\u3009\uff3b\uff3d\uff5b\uff5d]+)/giu;
const TRAIL = /[.,;:!?'"\u00bb\u201d\u2019]+$/;
const BRACKETS: readonly (readonly [open: string, close: string])[] = [
  ['(', ')'],
  ['[', ']'],
  ['{', '}'],
  ['<', '>']
];
const LINK = 'text-primaryBlue underline-offset-2 hover:underline';
export const TALK_FROM = 'a chatter posted this link.';

type Part = string | { text: string; href: string };

function count(s: string, c: string): number {
  let n = 0;
  for (const ch of s) if (ch === c) n += 1;
  return n;
}

function trimLink(raw: string): string {
  let link = raw;
  for (;;) {
    const before = link;
    link = link.replace(TRAIL, '');
    for (const [open, close] of BRACKETS) {
      if (link.endsWith(close) && count(link, open) < count(link, close)) link = link.slice(0, -1);
    }
    if (link === before) return link;
  }
}

export function hrefOf(link: string): string | null {
  if (!/^(https?:\/\/|www\.)/i.test(link)) return null;
  const href = linkHref(/^www\./i.test(link) ? `https://${link}` : link);
  if (href && isSameOrigin(href) && !/^\/(?![/\\])/.test(new URL(href).pathname)) return null;
  return href;
}

export function splitLinks(text: string): Part[] {
  const parts: Part[] = [];
  let at = 0;
  for (const m of text.matchAll(LINK_RE)) {
    const lead = m[1] ?? '';
    const raw = m[2] ?? '';
    const start = m.index + lead.length;
    const link = trimLink(raw);
    const href = link ? hrefOf(link) : null;
    if (!href) continue;
    if (start > at) parts.push(text.slice(at, start));
    parts.push({ text: link, href });
    at = start + link.length;
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}

function withoutLinks(text: string): string {
  const words = splitCode(text).flatMap((piece) => (typeof piece === 'string' ? splitEmotes(piece).flatMap((part) => (typeof part === 'string' ? splitLinks(part) : [])) : [piece.code]));
  return words.filter((part) => typeof part === 'string').join('');
}

export function LinkedText({ text, mentions }: { text: string; mentions?: readonly string[] }) {
  const drawn = useMemo(() => drawnWhole(text), [text]);
  const bound = useMemo(() => textBound(text), [text]);
  const signs = useMemo(() => signsIn(text), [text]);
  const apart = useMemo(() => hasMarks(text), [text]);
  const left = useMemo(() => (apart ? withoutLinks(text) : ''), [apart, text]);
  if (!bound)
    return (
      <ClosedText text={left}>
        <LineText text={text} mentions={mentions} apart={apart} signs={signs} />
      </ClosedText>
    );
  return (
    <span ref={drawn} className={cn('block', bound.className)} style={bound.style}>
      <LineText text={bound.text} mentions={mentions} apart={apart} signs={signs} />
    </span>
  );
}

function LineText({ text, mentions, apart, signs }: { text: string; mentions?: readonly string[]; apart: boolean; signs: Signs }) {
  const pieces = splitCode(text);
  const coded = hasCode(pieces);
  const words = pieces.map((piece) => (typeof piece === 'string' ? splitEmotes(piece) : null));
  const emotes = useEmotes(words.flatMap((parts) => (parts ? parts.flatMap((p) => (typeof p === 'string' ? [] : [p.id])) : [])));
  const jumbo = !coded && words[0] ? onlyEmotes(words[0]) : false;
  return (
    <>
      {pieces.map((piece, n) => {
        if (typeof piece !== 'string') {
          const code = plainEmotes(piece.code);
          return piece.block ? <CodeBlock key={n} code={code} lang={piece.lang} signs={signs} /> : <InlineCode key={n} code={code} signs={signs} />;
        }
        const parts = words[n] ?? [];
        return (
          <Fragment key={n}>
            {parts.map((part, i) =>
              typeof part === 'string' ? (
                <Links key={i} text={part} mentions={mentions} apart={apart} signs={signs} />
              ) : (
                <Emote key={i} id={part.id} name={part.name} info={emotes.get(part.id)} jumbo={jumbo} />
              )
            )}
          </Fragment>
        );
      })}
    </>
  );
}

function Links({ text, mentions, apart, signs }: { text: string; mentions?: readonly string[]; apart: boolean; signs: Signs }) {
  const parts = splitLinks(text);
  return (
    <>
      {parts.map((part, i) =>
        typeof part !== 'string' ? (
          <TalkLink key={i} text={part.text} href={part.href} apart={apart} signs={signs} />
        ) : mentions && mentions.length > 0 ? (
          <Mentioned key={i} text={part} mentions={mentions} signs={signs} />
        ) : (
          <Fragment key={i}>{markedPieces(part, signs)}</Fragment>
        )
      )}
    </>
  );
}

function Mentioned({ text, mentions, signs }: { text: string; mentions: readonly string[]; signs: Signs }) {
  const parts = splitMentions(text, mentions);
  return (
    <>
      {parts.map((part, i) =>
        typeof part === 'string' ? <Fragment key={i}>{markedPieces(part, signs)}</Fragment> : <Mention key={i} name={part.mention} text={part.text} />
      )}
    </>
  );
}

function TalkLink({ text, href, apart, signs }: { text: string; href: string; apart: boolean; signs: Signs }) {
  const plain = (
    <LinkWords text={text} host={realHost(text, href)} apart={apart}>
      {markedPieces(text, signs)}
    </LinkWords>
  );
  const words = apart ? <bdi dir="ltr">{plain}</bdi> : plain;
  if (isSameOrigin(href)) {
    const url = new URL(href);
    return (
      <Link to={url.pathname + url.search + url.hash} className={LINK}>
        {words}
      </Link>
    );
  }
  return (
    <ExternalLink href={href} from={TALK_FROM} title={siteOf(href)} data-site={siteOf(href)} className={LINK}>
      {words}
    </ExternalLink>
  );
}
