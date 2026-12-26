export type Spot = { id: string; top: number };

export const blocksOf = (name: string, editing: boolean): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(editing ? '#about-canvas [data-block]' : `[id^="profile-${name}-"][data-kind]`)];
export const idOf = (el: HTMLElement, name: string) => el.dataset.block ?? el.id.slice(`profile-${name}-`.length);

export function spotUnder(name: string, line: number, editing = false): Spot | null {
  for (const el of blocksOf(name, editing)) {
    const { top, bottom } = el.getBoundingClientRect();
    if (bottom > line) return { id: idOf(el, name), top };
  }
  return null;
}
