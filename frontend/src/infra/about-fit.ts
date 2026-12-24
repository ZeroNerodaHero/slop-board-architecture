import { type AboutBlock, biggest, rescaled, type Round, sizeIn } from './about-blocks.ts';

export type Taller = ReadonlyMap<string, number>;

export const NONE_TALLER: Taller = new Map();

export function drawnOf(saved: AboutBlock[], cols: number, taller: Taller): AboutBlock[] {
  if (taller.size === 0) return saved;
  let grew = false;
  const drawn = saved.map((b) => {
    const want = taller.get(b.id) ?? 0;
    if (want <= b.h) return b;
    const h = Math.min(want, biggest(saved, b, cols).h);
    if (h <= b.h) return b;
    grew = true;
    return { ...b, h };
  });
  return grew ? drawn : saved;
}

export function asSaved(taller: Taller, id: string): Taller {
  return taller.has(id) ? new Map([...taller].filter(([key]) => key !== id)) : taller;
}

export function sameTaller(a: Taller, b: Taller): boolean {
  return a.size === b.size && [...a].every(([id, h]) => b.get(id) === h);
}

export function sameLayout(a: readonly AboutBlock[], b: readonly AboutBlock[]): boolean {
  const same = (x: AboutBlock, y: AboutBlock | undefined) => y?.id === x.id && y.col === x.col && y.row === x.row && y.w === x.w && y.h === x.h;
  return a === b || (a.length === b.length && a.every((x, i) => same(x, b[i])));
}

export function clips(b: Pick<AboutBlock, 'kind' | 'fill'>): boolean {
  return b.fill === 'accent' || b.fill === 'image' || b.kind === 'panel' || b.kind === 'schedule';
}

export function growsHereOnly(b: Pick<AboutBlock, 'kind' | 'fill'>): boolean {
  return b.kind === 'heading' && (b.fill === 'accent' || b.fill === 'image');
}

export function savedHeight(b: AboutBlock, shown: number, asked: number): number {
  return growsHereOnly(b) && asked <= shown ? Math.max(1, b.h - (shown - asked)) : asked;
}

export function split(taller: Taller, mine: ReadonlySet<string>): { saved: Taller; drawn: Taller } {
  const all = [...taller];
  return { saved: new Map(all.filter(([id]) => mine.has(id))), drawn: new Map(all.filter(([id]) => !mine.has(id))) };
}

export function onlyMoves(part: Partial<AboutBlock>): boolean {
  return Object.keys(part).every((key) => key === 'col' || key === 'row');
}

const ROUNDS: Round[] = [
  { w: Math.round, h: Math.round },
  { w: Math.round, h: Math.floor },
  { w: Math.floor, h: Math.floor }
];

function whole(list: AboutBlock[], from: number, to: number, round?: Round): AboutBlock[] | null {
  const blocks = rescaled(list, from, to, round);
  const at = new Map(blocks.map((b) => [b.id, b]));
  const kept = list.every((b) => {
    const now = at.get(b.id);
    const { w, h } = sizeIn(b, from, to, round);
    return now !== undefined && now.w === w && now.h === h;
  });
  return kept ? blocks : null;
}

export function regridded(saved: AboutBlock[], drawn: AboutBlock[], from: number, to: number): { blocks: AboutBlock[]; fitted: boolean } {
  const fitted = whole(drawn, from, to);
  if (fitted) return { blocks: fitted, fitted: true };
  for (const round of ROUNDS) {
    const blocks = whole(saved, from, to, round);
    if (blocks) return { blocks, fitted: false };
  }
  return { blocks: rescaled(saved, from, to), fitted: false };
}
