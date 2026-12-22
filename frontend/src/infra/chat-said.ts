import { type Attached, idsOf } from '@/infra/chat-attach';
import { audioOf } from '@/infra/chat-audio';
import { videoOf } from '@/infra/chat-video';
import { censoredAs, picturesOf } from '@/infra/chat-wire';
import { tokensAsTyped } from '@/infra/emotes';

interface SaidLine {
  text?: string;
  image?: string | null;
  images?: unknown;
  video?: unknown;
  audio?: unknown;
}

export function saidAs(sent: Attached & { text: string }, line: SaidLine): boolean {
  return (
    censoredAs(sent.text, tokensAsTyped(line.text ?? '')) &&
    samePictures(idsOf(sent.pictures), picturesOf(line)) &&
    (sent.video?.video?.id ?? null) === (videoOf(line.video)?.id ?? null) &&
    (sent.voice?.audio?.id ?? null) === (audioOf(line.audio)?.id ?? null)
  );
}

function samePictures(sent: string[], back: string[]): boolean {
  if (sent.length === back.length) return sent.every((id, i) => id === back[i]);
  return sent.length > 1 && back.length === 1 && back[0] === sent[0];
}
