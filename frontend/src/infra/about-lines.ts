const CLOSERS = /(?:<\/[a-z0-9]+>)*$/;
const OPENERS = /^(?:<(?!br\b)[a-z][^>]*>)*/;
const TAG = /<(\/?)([a-z][a-z0-9]*)[^>]*>/g;

function openAt(html: string): string[] {
  const open: string[] = [];
  for (const [all, end, name] of html.matchAll(TAG)) {
    if (end) open.pop();
    else if (name !== 'br') open.push(all);
  }
  return open;
}

const TWINS: Record<string, string> = { b: 'strong', i: 'em', strike: 's', del: 's' };

function oneName(html: string): string {
  return html.replace(/<(\/?)(b|i|strike|del)(?=[ >])/g, (_, end: string, name: string) => `<${end}${TWINS[name]}`);
}

const kindOf = (opener: string) => opener.replace(/ style="[^"]*"/, '');

const isEmpty = (html: string) => !html.replace(/<(?!br\b)[^>]*>|<br>(?=(?:<\/[a-z0-9]+>)*$)|\u200b/g, '');

export function joinedLine(before: string, after: string): string {
  const head = oneName(before);
  const tail = oneName(after);
  if (isEmpty(head)) return tail;
  if (isEmpty(tail)) return head;
  const first = head.replace(/<br>(?=(?:<\/[a-z0-9]+>)*$)/, '');
  const words = first.replace(CLOSERS, '');
  const open = openAt(words);
  const next = OPENERS.exec(tail)?.[0].match(/<[^>]*>/g) ?? [];
  let same = 0;
  while (same < open.length && same < next.length && kindOf(open[same] ?? '') === kindOf(next[same] ?? '')) same += 1;
  const closed = first.slice(words.length).match(/<[^>]*>/g) ?? [];
  return words + closed.slice(0, closed.length - same).join('') + tail.slice(next.slice(0, same).join('').length);
}
