import { createContext, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';

import type { ChatLine } from '@/infra/atoms/chat-atoms';
import { claimSound, freeSound, sounding } from '@/infra/one-sound';
import { SealedMedia } from '@/shared-components/shield/SealedMedia';

const QUIET = ['pause', 'ended', 'error'] as const;

interface Kept {
  scope: string;
  line: ChatLine;
  audio: HTMLAudioElement;
}

export interface VoiceKeeper {
  take: (id: string) => HTMLAudioElement | null;
  leave: (line: ChatLine, audio: HTMLAudioElement) => void;
}

export const KeepVoices = createContext<VoiceKeeper | null>(null);

export function useKeptVoice(scope: string, stays: (line: ChatLine) => boolean) {
  const held = useRef<Kept | null>(null);
  const [kept, setKept] = useState<Kept | null>(null);
  const hold = useCallback((next: Kept | null) => {
    held.current = next;
    setKept(next);
  }, []);
  const quiet = useCallback(() => hold(null), [hold]);
  const keeper = useMemo<VoiceKeeper>(
    () => ({
      take: (id) => {
        const now = held.current;
        if (now?.scope !== scope || now.line.audio?.id !== id || !sounding(now.audio)) return null;
        hold(null);
        return now.audio;
      },
      leave: (line, audio) => hold({ scope, line, audio })
    }),
    [scope, hold]
  );
  const lost = kept !== null && (kept.scope !== scope || !stays(kept.line));
  if (lost) setKept(null);
  useLayoutEffect(() => {
    if (!kept) held.current = null;
  }, [kept]);
  const host = kept?.line.audio && !lost && (
    <div hidden aria-hidden data-put-away={kept.line.id}>
      <SealedMedia media={kept.line.sealedMedia} ids={[kept.line.audio.id]}>
        <KeptSound audio={kept.audio} onQuiet={quiet} />
      </SealedMedia>
    </div>
  );
  return { keeper, host };
}

function KeptSound({ audio, onQuiet }: { audio: HTMLAudioElement; onQuiet: () => void }) {
  const box = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const here = box.current;
    if (!here) return;
    here.appendChild(audio);
    claimSound(audio);
    const off = new AbortController();
    for (const name of QUIET) audio.addEventListener(name, onQuiet, { signal: off.signal });
    return () => {
      off.abort();
      if (here.contains(audio)) freeSound(audio);
    };
  }, [audio, onQuiet]);
  return <span ref={box} />;
}
