export type Change<L> = (lines: L[], place?: string) => L[];

export interface Late<L> {
  redo: Change<L>;
  crossed: () => boolean;
  close: () => void;
}

export class LateChanges<L> {
  private readonly loads = new Set<{ heard: Change<L>[]; crossed: boolean }>();

  hear(change: Change<L>) {
    for (const load of this.loads) load.heard.push(change);
  }

  cross() {
    for (const load of this.loads) load.crossed = true;
  }

  open(owed: Iterable<Change<L>> = []): Late<L> {
    const load = { heard: [...owed], crossed: false };
    this.loads.add(load);
    return {
      redo: (lines, place) => load.heard.reduce((now, change) => change(now, place), lines),
      crossed: () => load.crossed,
      close: () => void this.loads.delete(load)
    };
  }
}
