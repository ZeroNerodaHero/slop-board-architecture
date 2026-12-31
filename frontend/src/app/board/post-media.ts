import { rowOf } from '@/app/board/attach-order';
import type { Post, PostFile } from '@/contracts/model';
import type { ChatVideo } from '@/infra/chat-video';
import type { MediaItem, VideoLeft } from '@/infra/media-gallery';

export function chatVideoOf(file: PostFile): ChatVideo {
  return { id: file.videoId ?? '', poster: file.posterId ?? '', duration_ms: file.durationMs, width: file.w, height: file.h, bytes: file.size };
}

export function postMedia(post: Pick<Post, 'images' | 'file' | 'fileAt' | 'audio' | 'author' | 'at'>): MediaItem[] {
  const sender = { from: post.author?.name ?? 'anonymous', avatar: post.author?.avatar ?? null, at: post.at };
  return rowOf(post).flatMap((entry): MediaItem[] => {
    if (entry.kind === 'image') {
      const { id, aspect } = entry.image;
      return [{ kind: 'picture', id, ...(aspect && Number.isFinite(aspect) ? { ratio: aspect } : {}), sender }];
    }
    if (entry.kind === 'file' && entry.file.kind === 'video' && entry.file.videoId) return [{ kind: 'video', video: chatVideoOf(entry.file), sender }];
    return [];
  });
}

export interface ThreadShot {
  key: string;
  post: number;
  item: MediaItem;
}

export interface GallerySpot {
  at: number;
  key?: string;
  post?: number;
  left?: VideoLeft;
}

export function spotAt(shots: readonly ThreadShot[], at: number, left?: VideoLeft): GallerySpot {
  return { at, key: shots[at]?.key, post: shots[at]?.post, left };
}

export function keptSpot(shots: readonly ThreadShot[], kept: GallerySpot): GallerySpot {
  const found = shots.findIndex((shot) => shot.key === kept.key);
  if (found >= 0) return spotAt(shots, found, kept.left);
  const next = shots.findIndex((shot) => shot.post > (kept.post ?? -Infinity));
  return spotAt(shots, next < 0 ? shots.length - 1 : next);
}

export function threadMedia(posts: readonly Post[]): ThreadShot[] {
  return posts.flatMap((post) => postMedia(post).map((item, i) => ({ key: `${post.id}:${i}`, post: post.id, item })));
}
