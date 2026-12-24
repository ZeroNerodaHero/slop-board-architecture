export const WHOLE_SITES: readonly string[] = [
  'apple.com',
  'archive.org',
  'bbc.com',
  'debian.org',
  'discord.com',
  'example.com',
  'example.net',
  'example.org',
  'facebook.com',
  'github.com',
  'google.com',
  'imdb.com',
  'instagram.com',
  'kernel.org',
  'linkedin.com',
  'microsoft.com',
  'mozilla.org',
  'npmjs.com',
  'openstreetmap.org',
  'paypal.com',
  'pinterest.com',
  'python.org',
  'reddit.com',
  'soundcloud.com',
  'spotify.com',
  'stackoverflow.com',
  'steampowered.com',
  'tiktok.com',
  'twitch.tv',
  'twitter.com',
  'vimeo.com',
  'wikimedia.org',
  'wikipedia.org',
  'x.com',
  'youtube.com'
];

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
