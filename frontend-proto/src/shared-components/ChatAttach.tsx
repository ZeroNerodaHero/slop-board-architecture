import { type ClipboardEvent } from 'react';

import { isVideoFile } from '@/infra/chat-video';
import { mediaFiles } from '@/infra/file-drop';

export const ATTACH_ACCEPT = 'image/*,video/mp4,video/webm,video/*';

export const STREAM_CHAT_VIDEO = false;
export const STREAM_VIDEO_OFF = 'videos are off in stream chat';
export const PICTURE_ACCEPT = 'image/*';

export function filesOf(data: DataTransfer | null): File[] {
  return data ? [...data.files] : [];
}

export function splitFiles(files: File[]): { pictures: File[]; videos: File[] } {
  return { pictures: files.filter((f) => !isVideoFile(f)), videos: files.filter(isVideoFile) };
}

export function pasteFiles(e: ClipboardEvent, take: (files: File[]) => void) {
  const files = mediaFiles(filesOf(e.clipboardData));
  if (files.length === 0) return;
  e.preventDefault();
  take(files);
}
