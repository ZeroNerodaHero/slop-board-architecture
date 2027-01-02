import { useAtomValue } from 'jotai';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { AUDIO_BITS_PER_SECOND, MAX_AUDIO_BYTES, MAX_AUDIO_MS, micRefusal, peaksFrom, pickRecorderType, VOICE_CONSTRAINTS } from '@/infra/chat-audio';
import { leaveSeat, leaveVoice, leftVoicesAtom, type LeftVoice, type Seat, seatIs, takeSeat, takeVoice } from '@/infra/failed-lines';
import { type MicLevel, openMicLevel } from '@/infra/mic-level';
import { HERE } from '@/infra/here';

export type RecorderPhase = 'idle' | 'asking' | 'recording' | 'stopped';

export interface RecordedClip {
  blob: Blob;
  durationMs: number;
  url: string;
  peaks?: number[];
}

export interface VoiceRecorder {
  phase: RecorderPhase;
  elapsedMs: number;
  levels: number[];
  clip: RecordedClip | null;
  start: () => void;
  stop: () => void;
  stopThen: (done: (clip: RecordedClip) => boolean | void) => void;
  handOff: (done: (clip: RecordedClip) => void, lost?: () => void) => void;
  leave: (done: (clip: RecordedClip | null) => void) => void;
  busy: () => boolean;
  cancel: () => void;
  discard: () => void;
  restore: (clip: LeftVoice) => void;
}

const TICK_MS = 100;
export const LIVE_BARS = 34;
const SLICE_MS = 1000;
const BYTES_HEADROOM = 64 * 1024;

interface Take {
  stream: MediaStream;
  recorder: MediaRecorder | null;
  chunks: Blob[];
  bytes: number;
  startedAt: number;
  dropped: boolean;
  after: ((clip: RecordedClip) => boolean | void) | null;
  left: ((clip: RecordedClip) => void) | null;
  lost: (() => void) | null;
  meter: MicLevel | null;
  heard: number[];
}

function hush(now: Take) {
  now.meter?.close();
  now.meter = null;
}

function meterOf(stream: MediaStream): MicLevel | null {
  const track = stream.getAudioTracks()[0];
  if (!track) return null;
  try {
    return openMicLevel(track);
  } catch {
    return null;
  }
}

function release(stream: MediaStream | null) {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

export function useVoiceRecorder(onError: (words: string) => void): VoiceRecorder {
  const [phase, setPhase] = useState<RecorderPhase>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const [clip, setClip] = useState<RecordedClip | null>(null);
  const said = useRef(onError);
  useEffect(() => {
    said.current = onError;
  }, [onError]);
  const fail = useCallback((words: string) => said.current(words), []);
  const take = useRef<Take | null>(null);
  const asking = useRef(0);
  const clipRef = useRef<RecordedClip | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopTimer = useCallback(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
  }, []);

  const keepClip = useCallback((next: RecordedClip | null) => {
    if (clipRef.current && clipRef.current !== next) URL.revokeObjectURL(clipRef.current.url);
    clipRef.current = next;
    setClip(next);
  }, []);

  const end = useCallback(
    (dropped: boolean) => {
      asking.current += 1;
      stopTimer();
      const now = take.current;
      if (!now) return;
      hush(now);
      now.dropped = now.dropped || dropped;
      if (now.recorder && now.recorder.state !== 'inactive') {
        try {
          now.recorder.stop();
        } catch {
          release(now.stream);
          take.current = null;
          now.lost?.();
        }
      } else {
        release(now.stream);
        take.current = null;
      }
      if (dropped) {
        release(now.stream);
        take.current = null;
        setPhase('idle');
        setElapsedMs(0);
      }
    },
    [stopTimer]
  );

  const start = useCallback(() => {
    if (take.current || phase === 'asking') return;
    keepClip(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      fail(`${HERE} cannot record`);
      return;
    }
    const ask = ++asking.current;
    setPhase('asking');
    setElapsedMs(0);
    setLevels([]);
    navigator.mediaDevices.getUserMedia(VOICE_CONSTRAINTS).then(
      (stream) => {
        if (ask !== asking.current) {
          release(stream);
          return;
        }
        const type = pickRecorderType((t) => MediaRecorder.isTypeSupported(t));
        let recorder: MediaRecorder;
        try {
          recorder = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: AUDIO_BITS_PER_SECOND } : { audioBitsPerSecond: AUDIO_BITS_PER_SECOND });
        } catch {
          release(stream);
          setPhase('idle');
          fail(`${HERE} cannot record`);
          return;
        }
        const now: Take = {
          stream,
          recorder,
          chunks: [],
          bytes: 0,
          startedAt: Date.now(),
          dropped: false,
          after: null,
          left: null,
          lost: null,
          meter: meterOf(stream),
          heard: []
        };
        take.current = now;
        recorder.ondataavailable = (e) => {
          if (e.data.size === 0) return;
          now.chunks.push(e.data);
          now.bytes += e.data.size;
          if (now.bytes >= MAX_AUDIO_BYTES - BYTES_HEADROOM && recorder.state === 'recording') recorder.stop();
        };
        recorder.onerror = () => {
          now.dropped = true;
          hush(now);
          if (!now.left) fail('recording stopped');
          if (recorder.state !== 'inactive') recorder.stop();
          else {
            release(stream);
            if (take.current === now) take.current = null;
            if (!now.left) setPhase('idle');
            now.lost?.();
          }
        };
        recorder.onstop = () => {
          hush(now);
          release(stream);
          if (take.current === now) take.current = null;
          if (!now.left) stopTimer();
          const durationMs = Math.min(MAX_AUDIO_MS, Date.now() - now.startedAt);
          const blob = new Blob(now.chunks, { type: recorder.mimeType || type || now.chunks[0]?.type || 'audio/webm' });
          if (now.left) {
            if (!now.dropped && blob.size > 0) now.left({ blob, durationMs, url: '', peaks: peaksFrom(now.heard) });
            else now.lost?.();
            return;
          }
          if (now.dropped || blob.size === 0) {
            if (!now.dropped) fail('nothing was recorded');
            setPhase('idle');
            setElapsedMs(0);
            return;
          }
          const peaks = peaksFrom(now.heard);
          const kept: RecordedClip = peaks ? { blob, durationMs, url: URL.createObjectURL(blob), peaks } : { blob, durationMs, url: URL.createObjectURL(blob) };
          setElapsedMs(durationMs);
          if (now.after) {
            URL.revokeObjectURL(kept.url);
            keepClip(null);
            setPhase('idle');
            setElapsedMs(0);
            now.after(kept);
            return;
          }
          keepClip(kept);
          setPhase('stopped');
        };
        try {
          recorder.start(SLICE_MS);
        } catch {
          release(stream);
          take.current = null;
          setPhase('idle');
          fail(`${HERE} cannot record`);
          return;
        }
        setPhase('recording');
        stopTimer();
        timer.current = setInterval(() => {
          const ms = Date.now() - now.startedAt;
          setElapsedMs(ms);
          if (now.meter) {
            now.heard.push(now.meter.read(performance.now()));
            setLevels(now.heard.slice(-LIVE_BARS));
          }
          if (ms >= MAX_AUDIO_MS && recorder.state === 'recording') recorder.stop();
        }, TICK_MS);
      },
      (err: unknown) => {
        if (ask !== asking.current) return;
        setPhase('idle');
        fail(micRefusal(err));
      }
    );
  }, [phase, keepClip, stopTimer, fail]);

  const stop = useCallback(() => end(false), [end]);

  const stopThen = useCallback(
    (done: (clip: RecordedClip) => boolean | void) => {
      if (take.current) take.current.after = done;
      end(false);
    },
    [end]
  );

  const handOff = useCallback(
    (done: (clip: RecordedClip) => void, lost?: () => void) => {
      if (take.current) Object.assign(take.current, { left: done, lost: lost ?? null });
      else lost?.();
      end(false);
      take.current = null;
      keepClip(null);
      setPhase('idle');
      setElapsedMs(0);
    },
    [end, keepClip]
  );

  const leave = useCallback(
    (done: (clip: RecordedClip | null) => void) => {
      const send = take.current?.after;
      const kept = clipRef.current;
      handOff(
        (clip) => done(!send || send(clip) === false ? clip : null),
        () => done(kept)
      );
    },
    [handOff]
  );

  const cancel = useCallback(() => {
    end(true);
    keepClip(null);
    setPhase('idle');
    setElapsedMs(0);
  }, [end, keepClip]);

  const discard = useCallback(() => {
    keepClip(null);
    setPhase('idle');
    setElapsedMs(0);
  }, [keepClip]);

  useEffect(
    () => () => {
      asking.current += 1;
      if (timer.current) clearInterval(timer.current);
      const now = take.current;
      take.current = null;
      if (now) {
        now.dropped = true;
        hush(now);
        if (now.recorder && now.recorder.state !== 'inactive') {
          try {
            now.recorder.stop();
          } catch {
            release(now.stream);
          }
        }
        release(now.stream);
      }
      if (clipRef.current) URL.revokeObjectURL(clipRef.current.url);
      clipRef.current = null;
    },
    []
  );

  const restore = useCallback(
    (back: LeftVoice) => {
      if (take.current || clipRef.current) return;
      keepClip({ ...back, url: URL.createObjectURL(back.blob) });
      setPhase('stopped');
      setElapsedMs(back.durationMs);
    },
    [keepClip]
  );

  const busy = useCallback(() => take.current !== null || clipRef.current !== null, []);

  return { phase, elapsedMs, levels, clip, start, stop, stopThen, handOff, leave, busy, cancel, discard, restore };
}

export function useChatRecorder(who: string | null | undefined, place: string | null, onError: (words: string) => void, boxHasVoice = false, uid?: string): VoiceRecorder {
  const recorder = useVoiceRecorder(onError);
  const { phase, leave, busy, restore } = recorder;
  const left = useAtomValue(leftVoicesAtom);
  const seat = useRef<Seat | null>(null);

  const getUp = useCallback(() => {
    const was = seat.current;
    seat.current = null;
    if (!was) return;
    leave(busy() ? leaveVoice(was) : () => undefined);
    leaveSeat(was);
  }, [leave, busy]);

  useLayoutEffect(() => {
    if (seat.current && who && place && seatIs(seat.current, who, place)) return;
    getUp();
    if (who && place) seat.current = takeSeat(who, place, uid);
  }, [who, place, uid, getUp]);

  useLayoutEffect(() => {
    if (phase !== 'idle' || boxHasVoice || !who || !place) return;
    const back = takeVoice(who, place);
    if (back) restore(back);
  }, [phase, boxHasVoice, who, place, left, restore]);

  useLayoutEffect(() => getUp, [getUp]);

  return recorder;
}
