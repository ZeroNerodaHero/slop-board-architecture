import { type AboutBlock, blockPx, dropLines, markdownToHtml, sideOf } from '@/infra/about-blocks';
import { onAccountLeft } from '@/infra/atoms/auth-atoms';

import { calm, costOf, DESIGN_WIDTH, dropWeights, type Limits, NO_LIMITS, roomOf, type Weight, weightOf } from './drawing-cost.ts';

const CALM: Limits = { ...NO_LIMITS, calm: true };

let weights = new Map<string, Weight>();

onAccountLeft(() => {
  weights.clear();
  dropWeights();
  dropLines();
});

export const editorWidth = (docked: boolean): number => (docked ? DESIGN_WIDTH : Math.min(window.innerWidth, 1000));

export function editorLimits(blocks: readonly AboutBlock[], cols: number, docked: boolean): Limits {
  weights = new Map(blocks.map(({ md }) => [md, weights.get(md) ?? weightOf(markdownToHtml(md))]));
  return calm(blocks.map((b) => costOf(weights.get(b.md)!, roomOf(editorWidth(docked), b.w / cols, sideOf(b, blockPx(editorWidth(docked), cols, b.w))).wide))) ? CALM : NO_LIMITS;
}
