const UNREACHED = 'could not reach the server';
const DROPPED = /^(failed to fetch(?! dynamically)|load failed|networkerror|network error|the network connection was lost|the internet connection appears to be offline)/i;

export function readable(err: Error): string {
  return err instanceof TypeError && DROPPED.test(err.message) ? UNREACHED : err.message;
}
