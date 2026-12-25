import { type RefObject, useEffect } from 'react';

function stopLoading(video: HTMLVideoElement) {
  video.pause();
  video.removeAttribute('src');
  video.load();
}

export function useLeftVideo(ref: RefObject<HTMLVideoElement | null>) {
  useEffect(() => {
    const video = ref.current;
    return () => {
      if (!video || video.isConnected) return;
      if (video.ownerDocument.pictureInPictureElement === video) video.addEventListener('leavepictureinpicture', () => stopLoading(video), { once: true });
      else stopLoading(video);
    };
  });
}
