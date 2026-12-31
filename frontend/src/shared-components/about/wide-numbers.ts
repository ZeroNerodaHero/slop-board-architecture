import { listStart } from '../../infra/markdown.ts';

const placeOf = (el: Element) => Array.prototype.indexOf.call(el.parentElement!.children, el) + 1;

export function numberRules(box: HTMLElement): string {
  return Array.from(box.querySelectorAll('ol[start]'), (list) => {
    const from = listStart(list.getAttribute('start'));
    const last = from + list.children.length - 1;
    if (from === 1 || last < 10) return '';
    let path = '';
    for (let at: Element = list; at !== box; at = at.parentElement!) path = `>:nth-child(${placeOf(at)})${path}`;
    return `#${CSS.escape(box.id)}${path}>li::marker{font-size:min(1em,calc((20px + var(--side,12px))/(${`${last}`.length}*0.6 + var(--dot,0.46))))}`;
  }).join('');
}
