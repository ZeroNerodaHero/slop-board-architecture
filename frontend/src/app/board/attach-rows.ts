export interface TileWidth {
  px: number;
  rem: number;
}

export const GAP_REM = 0.375;
const SLACK_PX = 0.25;

const round = (value: number) => Math.round(value * 1000) / 1000;

function lineWidth(tiles: readonly TileWidth[]): string {
  const px = tiles.reduce((sum, tile) => sum + tile.px, SLACK_PX);
  const rem = tiles.reduce((sum, tile) => sum + tile.rem, GAP_REM * (tiles.length - 1));
  return `${round(px)}px + ${round(rem)}rem`;
}

export function twoRowWidth(tiles: readonly TileWidth[]): string {
  if (tiles.length < 2) return `calc(${lineWidth(tiles)})`;
  const splits = tiles.slice(1).map((_, i) => `max(${lineWidth(tiles.slice(0, i + 1))}, ${lineWidth(tiles.slice(i + 1))})`);
  return `min(${splits.join(', ')})`;
}
