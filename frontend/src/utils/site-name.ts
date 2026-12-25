export const WHOLE_SITES: readonly string[] = ['example.com'];

export interface SiteName {
  sub: string;
  main: string;
}

export function siteName(href: string): SiteName {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return { sub: '', main: href };
  }
  const { host, hostname } = url;
  if (!hostname) return { sub: '', main: href };
  const site = WHOLE_SITES.find((known) => hostname.endsWith(`.${known}`));
  if (!site) return { sub: '', main: host };
  const at = hostname.length - site.length;
  return { sub: host.slice(0, at), main: host.slice(at) };
}
