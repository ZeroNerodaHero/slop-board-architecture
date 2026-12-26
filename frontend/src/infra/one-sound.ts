let playing: HTMLAudioElement | null = null;

export const sounding = (audio: HTMLAudioElement) => !audio.paused && !audio.ended && !audio.error;

export function claimSound(audio: HTMLAudioElement) {
  if (playing && playing !== audio) playing.pause();
  playing = audio;
}

export function freeSound(audio: HTMLAudioElement | null) {
  if (playing === audio) playing = null;
}
