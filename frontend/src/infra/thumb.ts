export type ThumbSide = 160 | 320;

const CHAT_IMAGE = /^\/api\/chat-images\/[^/?#]+$/;

export function thumbSrc(src: string, side: ThumbSide): string {
  return CHAT_IMAGE.test(src) ? `${src}?thumb=${side}` : src;
}
