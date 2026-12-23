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

export type Spot = { id: number; into: number; below: number };

export function spotIn(el: HTMLElement): Spot | null {
  const edge = el.getBoundingClientRect().top;
  const rows = el.children;
  let [from, to] = [0, rows.length];
  while (from < to) {
    const mid = (from + to) >> 1;
    if (rows[mid]!.getBoundingClientRect().bottom > edge + 1) to = mid;
    else from = mid + 1;
  }
  for (const row of [...rows].slice(from)) {
    if (!(row instanceof HTMLElement) || !row.dataset.id) continue;
    const { top, height } = row.getBoundingClientRect();
    return { id: Number(row.dataset.id), into: height > 0 ? Math.max(0, edge - top) / height : 0, below: Math.max(0, top - edge) };
  }
  return null;
}

export function showSpot(el: HTMLElement, { id, into, below }: Spot): boolean {
  const row = [...el.children].find((one) => one instanceof HTMLElement && Number(one.dataset.id) >= id);
  if (!(row instanceof HTMLElement)) return false;
  const { top, height } = row.getBoundingClientRect();
  const same = Number(row.dataset.id) === id;
  el.scrollTop += top - el.getBoundingClientRect().top + (same ? into * height - below : 0);
  return true;
}
