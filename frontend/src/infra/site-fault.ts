const PORT_MAX = 65_535;

export type SiteFault = 'start' | 'user' | 'port' | 'space' | 'empty' | 'site';

export function siteFault(address: string): SiteFault {
  const site = /^https?:[\\/]*([^\\/?#]*)/i.exec(address.trim().replace(/[\t\n\r]/g, ''))?.[1];
  if (site === undefined) return 'start';
  const at = site.lastIndexOf('@');
  if (at > 0 && site.slice(0, at) !== ':') return 'user';
  const host = site.slice(at + 1);
  const port = /^(?:\[[^\]]*\]|[^:[]*):(.+)$/.exec(host)?.[1];
  if (port && !(/^\d+$/.test(port) && Number(port) <= PORT_MAX)) return 'port';
  if (/\s|%20/.test(host)) return 'space';
  return /^(?::|$)/.test(host) ? 'empty' : 'site';
}
