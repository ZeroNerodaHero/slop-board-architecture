export type ThumbSide = 160 | 320 | 816;

const CHAT_IMAGE = /^\/api\/chat-images\/[^/?#]+$/;

export function thumbSrc(src: string, side: ThumbSide): string {
  return CHAT_IMAGE.test(src) ? `${src}?thumb=${side}` : src;
}

export function cardSide(ratio: number): ThumbSide {
  return ratio > 2 ? 816 : 320;
}
