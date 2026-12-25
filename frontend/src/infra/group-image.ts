export function groupImage(name: string, kind: 'icon' | 'banner', version?: number | null): string | null {
  if (version == null) return null;
  return `/api/groups/${encodeURIComponent(name)}/${kind}?v=${version}`;
}

export function heardBanner(heard: ReadonlyMap<string, number | null>, group: { name: string; banner?: number | null }): number | null | undefined {
  return heard.has(group.name) ? heard.get(group.name) : group.banner;
}

export function bannerless(version: number | null | undefined, group: { members?: number | null }, listed: boolean): boolean {
  return version === null || (version === undefined && listed && typeof group.members === 'number');
}
