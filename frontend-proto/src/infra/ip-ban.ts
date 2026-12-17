export const IP_BANNED = 'ip_banned';

export function errorCodeOf(err: unknown): string | null {
  if (!err || typeof err !== 'object' || !('data' in err)) return null;
  const data = (err as { data: unknown }).data;
  if (!data || typeof data !== 'object' || !('code' in data)) return null;
  const code = (data as { code: unknown }).code;
  return typeof code === 'string' ? code : null;
}

export function isIpBanned(err: unknown): boolean {
  return errorCodeOf(err) === IP_BANNED;
}

export function routeIpBan(err: unknown, group: string, open: (group: string) => void): boolean {
  if (!isIpBanned(err)) return false;
  open(group);
  return true;
}
