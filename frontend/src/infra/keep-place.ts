export type Place = { id: string; top: number }[];

export function placeIn(el: HTMLElement): Place {
  const box = el.getBoundingClientRect();
  const rows = [...el.querySelectorAll<HTMLElement>('[data-id]')].map((row) => ({ id: row.dataset.id ?? '', top: row.getBoundingClientRect().top - box.top }));
  return rows.filter((row) => row.top >= 0 && row.top < box.height);
}

export function backTo(el: HTMLElement, place: Place): void {
  for (const { id, top } of place) {
    const row = el.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (!row) continue;
    const off = row.getBoundingClientRect().top - el.getBoundingClientRect().top - top;
    if (Math.abs(off) > 0.5) el.scrollTop += off;
    return;
  }
}
