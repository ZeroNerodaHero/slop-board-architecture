export type NearBar = 'tray' | 'reply' | null

export function nearBar(last: NearBar, tray: boolean, reply: boolean): NearBar {
  if (reply && (last === 'reply' || !tray)) return 'reply'
  return tray ? 'tray' : null
}
