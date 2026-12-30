const UNREACHED = 'could not reach the server';
const DROPPED = /^(failed to fetch(?! dynamically)|load failed|networkerror|network error|the network connection was lost|the internet connection appears to be offline)/i;
const ONLY_A_STATUS = /^(?:http )?([1-5]\d\d)$/;

function statusWords(status: number): string {
  if (status === 429) return 'too many tries, wait a bit';
  if (status === 413) return 'too big';
  if ((status >= 502 && status <= 504) || (status >= 520 && status <= 524)) return UNREACHED;
  return status >= 400 && status < 500 ? 'the server said no' : 'server trouble';
}

export function plainWords(text: string): string {
  const status = ONLY_A_STATUS.exec(text)?.[1];
  return status ? statusWords(Number(status)) : text;
}

export function readable(err: Error): string {
  return err instanceof TypeError && DROPPED.test(err.message) ? UNREACHED : plainWords(err.message);
}
