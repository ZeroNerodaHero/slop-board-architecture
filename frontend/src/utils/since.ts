export function since(iso: string | null, now: number): string {
  if (!iso) return '';
  const mins = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
  if (mins < 1) return 'just started';
  if (mins < 60) return `live for ${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `live for ${hours} hr`;
  const days = Math.floor(hours / 24);
  return `live for ${days} ${days === 1 ? 'day' : 'days'}`;
}

export function ago(iso: string, now: number): string {
  const mins = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}

export function agoShort(iso: string, now: number): string {
  const mins = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

export function agoBrief(iso: string, now: number): string {
  return agoShort(iso, now).replace('just now', 'now');
}

export function agoLine(iso: string, now: number): string {
  const short = agoShort(iso, now);
  return short === 'just now' ? short : `${short} ago`;
}

const SPOKEN = new Intl.RelativeTimeFormat('en');

export function agoSpoken(iso: string, now: number): string {
  const mins = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return SPOKEN.format(-mins, 'minute');
  const hours = Math.floor(mins / 60);
  if (hours < 24) return SPOKEN.format(-hours, 'hour');
  return SPOKEN.format(-Math.floor(hours / 24), 'day');
}

const DAY_MS = 86400000;

function two(n: number): string {
  return String(n).padStart(2, '0');
}

export function postedParts(at: number, now: number): [string] | [string, string] {
  const past = Math.max(0, now - at);
  if (past < DAY_MS) {
    const mins = Math.floor(past / 60000);
    if (mins < 1) return ['now'];
    return [mins < 60 ? `${mins}m ago` : `${Math.floor(mins / 60)}h ago`];
  }
  const d = new Date(at);
  return [`${d.getMonth() + 1}/${d.getDate()}/${two(d.getFullYear() % 100)}`, `${two(d.getHours())}:${two(d.getMinutes())}`];
}
