import { type ChatVideo, pictureSrc, posterSrc, shownSrc } from '@/infra/chat-video';
import { embedImageSrc, type LinkEmbed } from '@/infra/link-embed';
import { forgetLoaded } from '@/infra/media-cache';
import { thumbSrc } from '@/infra/thumb';

export interface Pictured {
  images?: readonly string[] | null;
  video?: ChatVideo | null;
  embed?: LinkEmbed | null;
}

export function forgetPictures(lines: readonly Pictured[]) {
  for (const { images, video, embed } of lines) {
    const srcs = [...(images ?? []).map(pictureSrc), ...(video ? [posterSrc(video.poster)] : []), ...(embed?.image ? [embedImageSrc(embed.image)] : [])];
    for (const src of srcs) {
      forgetLoaded(src);
      forgetLoaded(shownSrc(src));
      forgetLoaded(thumbSrc(src, 320));
      forgetLoaded(thumbSrc(src, 816));
    }
  }
}
