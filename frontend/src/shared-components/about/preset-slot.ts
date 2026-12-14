import { presetWord } from '../../infra/about-presets.ts';

export function slotLabel(i: number, filled: boolean): string {
  return filled ? `replace ${presetWord(i)}` : `save to ${presetWord(i)}`;
}
