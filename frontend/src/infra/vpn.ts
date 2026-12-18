export const VPN = 'vpn';
export const VPN_WORDS = 'turn off your vpn to post. you can still read.';
export const VPN_SHORT = 'turn off vpn to post';

export type UploadKind = 'dm' | 'group';

export function withKind(path: string, kind: UploadKind): string {
  return `${path}${path.includes('?') ? '&' : '?'}kind=${kind}`;
}

export function isVpnData(data: unknown): boolean {
  return !!data && typeof data === 'object' && 'code' in data && (data as { code: unknown }).code === VPN;
}

export function isVpn(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  if ('data' in err && isVpnData((err as { data: unknown }).data)) return true;
  return err instanceof Error && err.message === VPN_WORDS;
}

const listeners = new Set<() => void>();

export function onVpn(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let taker: (() => void) | null = null;

export function takeVpn(fn: () => void): () => void {
  taker = fn;
  return () => {
    if (taker === fn) taker = null;
  };
}

export function noticeVpn(data: unknown): boolean {
  if (!isVpnData(data)) return false;
  if (taker) taker();
  else for (const listener of listeners) listener();
  return true;
}
