import type { PictureSize } from './picture-size.ts';

export type ThumbSide = 160 | 320 | 816;
export type Shape = PictureSize | number | null;

export interface Copy {
  src: string;
  side: number;
  sure: boolean;
}

const HAS_COPIES = /^\/api\/(chat-images\/[^/?#]+|users\/[^/?#]+\/about-file\/\d+)$/;
const WORTH_A_LOOK = /^\/api\/chat-images\//;
const CHOICES: readonly ThumbSide[] = [320, 816];
const CHOICES_SHARP: readonly ThumbSide[] = [816];
const LOST_IN_SUMS = 0.01;

export function thumbSrc(src: string, side: ThumbSide): string {
  return HAS_COPIES.test(src) ? `${src}?thumb=${side}` : src;
}

export function cardSide(ratio: number): ThumbSide {
  return ratio > 2 ? 816 : 320;
}

export function fills(picture: PictureSize, box: PictureSize, dots: number): boolean {
  return picture[0] + LOST_IN_SUMS >= box[0] * dots && picture[1] + LOST_IN_SUMS >= box[1] * dots;
}

function copySize(side: number, shape: PictureSize | number): PictureSize {
  const ratio = typeof shape === 'number' ? shape : shape[0] / shape[1];
  return ratio >= 1 ? [Math.floor(side * ratio), side] : [side, Math.floor(side / ratio)];
}

export function copyOf(src: string, box: PictureSize, dots: number, shape: Shape = null, hint: Shape = null): Copy {
  const whole = { src, side: Infinity, sure: true };
  if (!HAS_COPIES.test(src) || (!shape && !hint && !WORTH_A_LOOK.test(src))) return whole;
  const sides = (dots > 1 ? CHOICES_SHARP : CHOICES).filter((side) => !Array.isArray(shape) || Math.min(...shape) > side);
  const enough = sides.find((side) => fills(shape ? copySize(side, shape as PictureSize | number) : [side, side], box, dots));
  if (enough) return { src: thumbSrc(src, enough), side: enough, sure: true };
  const largest = sides.at(-1);
  if (shape || !largest || Math.min(...box) * dots > largest) return whole;
  const copy = { src: thumbSrc(src, largest), side: largest };
  if (!hint) return { ...copy, sure: false };
  const smaller = Array.isArray(hint) && Math.min(...hint) <= largest;
  return !smaller && fills(copySize(largest, hint as PictureSize | number), box, dots) ? { ...copy, sure: true } : whole;
}
