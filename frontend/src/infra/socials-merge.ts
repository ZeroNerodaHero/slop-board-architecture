import { hostOf, type SocialLink, type Socials, socialsKey } from '@/infra/socials';

export interface LinkRow extends SocialLink {
  row: number;
  guess?: true;
}
export interface SocialsRows extends Socials {
  links: LinkRow[];
}

let rows = 0;

export const newRow = (link: SocialLink): LinkRow => ({ ...link, row: ++rows });

export const rowsOf = (doc: Socials): SocialsRows => ({ ...doc, links: doc.links.map(newRow) });

const plain = ({ kind, url, label }: SocialLink): SocialLink => ({ kind, url, label });
const same = (a: SocialLink, b: SocialLink) => a.kind === b.kind && a.url === b.url && a.label === b.label;
const sameUrl = (a: SocialLink, b: SocialLink) => a.url === b.url;
const alike = (a: SocialLink, b: SocialLink) => a.kind === b.kind && a.label === b.label && (a.kind !== 'web' || a.label !== '' || hostOf(a.url) === hostOf(b.url));

function weave<T>(main: T[], other: T[]): T[] {
  const out = [...main];
  const held = new Set(main);
  const last = other.findLastIndex((one) => held.has(one));
  let at = 0;
  other.forEach((one, i) => {
    if (held.has(one)) at = out.indexOf(one) + 1;
    else if (i > last) out.push(one);
    else out.splice(at++, 0, one);
  });
  return out;
}

const count = ({ links }: Socials, link: SocialLink) => links.filter((one) => same(one, link)).length;

function shared(links: SocialLink[], others: SocialLink[]): SocialLink[] {
  const left = [...others];
  return links.filter((link) => {
    const at = left.findIndex((one) => same(one, link));
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  });
}

function sameOrder(a: Socials, b: Socials): boolean {
  const theirs = shared(b.links, a.links);
  return shared(a.links, b.links).every((link, i) => same(link, theirs[i]!));
}

function linksLanded(sent: Socials, before: Socials, now: Socials): boolean {
  const changed = [...before.links, ...sent.links].filter((link) => count(before, link) !== count(sent, link));
  return changed.every((link) => count(now, link) === count(sent, link)) && (sameOrder(before, sent) || sameOrder(sent, now));
}

export function hasLanded(sent: Socials, before: Socials, now: Socials): boolean {
  if (socialsKey(now) === socialsKey(sent)) return true;
  if (socialsKey(before) === socialsKey(sent)) return false;
  return now.layout === sent.layout && now.size === sent.size && linksLanded(sent, before, now);
}

export interface Unsure {
  words: SocialsRows;
  sent: Socials;
  before: Socials;
}

function groundAfter(ground: SocialsRows, { words, sent, before }: Unsure, mine: Socials, now: Socials): SocialsRows {
  const lost = (part: 'layout' | 'size') => mine[part] === words[part] && now[part] !== words[part];
  const look = { layout: (lost('layout') ? ground : words).layout, size: (lost('size') ? ground : words).size };
  if (linksLanded(sent, before, now)) return { ...look, links: words.links };
  const left = now.links.map(plain);
  const found = new Set<number>();
  const claim = (link: LinkRow, fits = same) => {
    const at = found.has(link.row) ? -1 : left.findIndex((one) => fits(link, one));
    if (at < 0) return false;
    left.splice(at, 1);
    found.add(link.row);
    return true;
  };
  const was = new Map(ground.links.map((link) => [link.row, link]));
  const typed = words.links.filter((link) => {
    const had = was.get(link.row);
    if (!had || !same(had, link)) return true;
    claim(link);
    return false;
  });
  let refused = false;
  for (const link of typed) {
    const had = was.get(link.row);
    if (had && claim(had)) refused = true;
    else if (claim(link)) was.set(link.row, link);
  }
  for (const link of ground.links) if (claim(link)) refused = true;
  for (const fits of [sameUrl, alike]) for (const link of ground.links) claim(link, fits);
  for (const link of typed) if (!refused && claim(link, sameUrl)) was.set(link.row, { ...link, guess: true });
  const sentRows = words.links.map((link) => link.row).filter((row) => was.has(row));
  const old = ground.links.map((link) => link.row);
  const order = sameOrder(words, now) && !sameOrder(ground, now) ? weave(sentRows, old) : weave(old, sentRows);
  return { ...look, links: order.map((row) => was.get(row)!) };
}

export function groundNow(ground: SocialsRows, unsure: Unsure, mine: SocialsRows, now: Socials): SocialsRows {
  const next = hasLanded(unsure.sent, unsure.before, now) ? unsure.words : groundAfter(ground, unsure, mine, now);
  const guessed = new Set([...ground.links, ...next.links].filter((link) => link.guess).map((link) => link.row));
  const stands = (link: LinkRow) => mine.links.some((one) => one.row === link.row && sameUrl(one, link)) && now.links.some((one) => sameUrl(one, link));
  const links = next.links.map((link): LinkRow => (guessed.has(link.row) ? { ...link, guess: true } : link));
  return { ...next, links: links.filter((link) => !link.guess || stands(link)) };
}

export function mergeSocials(base: SocialsRows, mine: SocialsRows, newest: Socials): Socials {
  const theirs = newest.links.map(plain);
  const was = new Map(base.links.map((link, i) => [link.row, i]));
  const typed = new Set(
    mine.links.filter((link) => {
      const i = was.get(link.row);
      return i === undefined || !same(link, base.links[i]!);
    })
  );

  const places = new Map<number, number>();
  const taken = new Set<number>();
  const find = (fits: (now: SocialLink, at: number) => boolean) => {
    const at = theirs.findIndex((now, n) => !taken.has(n) && fits(now, n));
    if (at >= 0) taken.add(at);
    return at;
  };
  const here = new Set(mine.links.map((link) => link.row));
  const keptFirst = [...base.links.keys()].sort((a, b) => Number(here.has(base.links[b]!.row)) - Number(here.has(base.links[a]!.row)));
  const place = (fits: (link: SocialLink, now: SocialLink, i: number, at: number) => boolean) => {
    for (const i of keptFirst) {
      if (places.has(i)) continue;
      const at = find((now, n) => fits(base.links[i]!, now, i, n));
      if (at >= 0) places.set(i, at);
    }
  };

  const still = theirs.length === base.links.length && theirs.every((now, n) => same(now, base.links[n]!));
  place((link, now, i, at) => same(link, now) && (!still || i === at));
  const gone = new Set<number>();
  const twins = new Map<LinkRow, SocialLink>();
  for (const link of typed) {
    const at = find((now) => same(link, now));
    if (at < 0) continue;
    twins.set(link, theirs[at]!);
    const i = was.get(link.row);
    if (i === undefined) continue;
    if (places.has(i)) gone.add(places.get(i)!);
    places.set(i, at);
  }
  place(sameUrl);
  base.links.forEach((link, i) => {
    if (!here.has(link.row) && places.has(i)) gone.add(places.get(i)!);
  });
  place((link, now, i, at) => alike(link, now) && [...places].every(([had, n]) => had < i === n < at));

  const put = new Map<number, SocialLink>();
  const own = mine.links.flatMap((link) => {
    const at = places.get(was.get(link.row) ?? -1);
    if (!typed.has(link)) return at === undefined ? [] : [theirs[at]!];
    const words = twins.get(link) ?? plain(link);
    if (at !== undefined) put.set(at, words);
    return [words];
  });
  const there = theirs.flatMap((link, n) => (gone.has(n) ? [] : [put.get(n) ?? link]));
  const order = mine.links.flatMap((link) => was.get(link.row) ?? []);
  const moved = order.some((i, n) => n > 0 && i < order[n - 1]!);
  return {
    layout: mine.layout === base.layout ? newest.layout : mine.layout,
    size: mine.size === base.size ? newest.size : mine.size,
    links: moved ? weave(own, there) : weave(there, own)
  };
}
