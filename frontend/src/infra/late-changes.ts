type Change<L> = (lines: L[], place?: string) => L[];

export interface Late<L> {
  redo: Change<L>;
  close: () => void;
}

export class LateChanges<L> {
  private readonly loads = new Set<Change<L>[]>();

  hear(change: Change<L>) {
    for (const heard of this.loads) heard.push(change);
  }

  open(): Late<L> {
    const heard: Change<L>[] = [];
    this.loads.add(heard);
    return {
      redo: (lines, place) => heard.reduce((now, change) => change(now, place), lines),
      close: () => void this.loads.delete(heard)
    };
  }
}
