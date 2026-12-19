const SLUG_MAX = 80;

export function newsSlug(text: string): string {
  let out = '';
  for (const ch of text) {
    if (/^[a-zA-Z0-9]$/.test(ch)) out += ch.toLowerCase();
    else if (out && !out.endsWith('-')) out += '-';
    if (out.length >= SLUG_MAX) break;
  }
  return out.replace(/-+$/, '');
}
