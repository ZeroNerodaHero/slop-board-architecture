import type { Hand, Step } from './media-steps.ts';

const STIFF = 0.024;
const FRAME_MS = 12;
const LONGEST_MS = 480;
const NEAR_PX = 0.5;
const CAUGHT_PX = 8;
const GIVE_PX = 120;
const GIVE = 0.55;

export const PITCH = 'var(--pitch, calc(97% + 2px))';
export const pitchOf = (width: number) => Math.round(width * 0.97) + 2;

const given = (over: number) => Math.sign(over) * GIVE_PX * (1 - 1 / ((Math.abs(over) * GIVE) / GIVE_PX + 1));
const pulled = (over: number) => {
  const far = Math.min(Math.abs(over), GIVE_PX - 1);
  return (Math.sign(over) * (GIVE_PX / GIVE) * far) / (GIVE_PX - far);
};

export function followed(to: number, low: number, high: number): number {
  return to < low ? low + given(to - low) : to > high ? high + given(to - high) : to;
}

export function reachOf(at: number, low: number, high: number): number {
  return at < low ? low + pulled(at - low) : at > high ? high + pulled(at - high) : at;
}

export interface Glide {
  ms: number;
  at: (ms: number) => number;
}

export function glideTo(from: number, to: number, speed: number): Glide {
  const gap = from - to;
  const far = Math.abs(gap);
  if (far < NEAR_PX) return { ms: 0, at: () => to };
  const rate = Math.max(STIFF, (-speed * Math.sign(gap)) / far);
  const drift = speed + rate * gap;
  const at = (ms: number) => to + (gap + drift * ms) * Math.exp(-rate * ms);
  let ms = FRAME_MS;
  while (ms < LONGEST_MS && Math.abs(at(ms) - to) >= NEAR_PX) ms += FRAME_MS;
  return { ms, at: (now) => (now >= ms ? to : at(now)) };
}

export type Lean = -1 | 0 | 1;

export function leanOf(place: number, seen: number): Lean {
  const behind = place - seen;
  return behind > 1 ? -1 : behind < -1 ? 1 : 0;
}

export interface Motion {
  place: number;
  origin: number;
  goal: number;
  moving: boolean;
  lean: Lean;
}

export const restAt = (place: number): Motion => ({ place, origin: place, goal: place, moving: false, lean: 0 });

export function motionAt(was: Motion, place: number): Motion {
  if (was.place === place) return was;
  return was.moving && was.goal === place ? { ...was, place } : restAt(place);
}

export const placesOf = ({ place, lean }: Motion): number[] => [-1, 0, 1].map((by) => place + by + lean);

interface GlideHooks {
  has: (by: Step) => boolean;
  still: () => boolean;
  touched: () => void;
  away: () => void;
  ask: (by: Step) => void;
  go: (by: Step, lean: Lean, glides: boolean) => void;
  back: () => void;
  lean: (lean: Lean) => void;
  land: () => void;
}

export interface MediaGlide extends Hand {
  placed: (place: number) => void;
  end: () => void;
}

export function mediaGlide(track: HTMLElement, hooks: GlideHooks): MediaGlide {
  let place = 0;
  let origin = 0;
  let goal = 0;
  let width = 0;
  let pitch = 0;
  let pos = 0;
  let reach = 0;
  let lean: Lean = 0;
  let held = false;
  let left = false;
  let away = false;
  let frame = 0;
  let run: { path: Glide; animation: Animation; timers: ReturnType<typeof setTimeout>[] } | null = null;

  const moveTo = (at: number) => `translate3d(${origin * pitch - at}px, 0, 0)`;
  const draw = () => {
    frame = 0;
    track.style.transform = moveTo(pos);
  };
  const unframe = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };
  const stop = () => {
    const was = run;
    run = null;
    for (const timer of was?.timers ?? []) clearTimeout(timer);
    return was;
  };
  const bounds = () => {
    const before = lean < 0 ? 2 : hooks.has(-1) ? 1 : 0;
    const after = lean > 0 ? 2 : hooks.has(1) ? 1 : 0;
    return [(place - before) * pitch, (place + after) * pitch] as const;
  };
  const leans = () => {
    const now = lean && leanOf(place, pos / pitch);
    if (now === lean) return;
    lean = now;
    hooks.lean(now);
  };
  const rest = () => {
    const was = stop();
    unframe();
    held = false;
    left = false;
    lean = 0;
    origin = place;
    goal = place;
    track.style.transform = '';
    track.style.willChange = '';
    was?.animation.cancel();
  };
  const land = () => {
    if (left) hooks.land();
    rest();
  };
  const arrive = (path: Glide, again: boolean) => {
    const short = path.ms - Number(run?.animation.currentTime ?? path.ms);
    if (again && short > FRAME_MS) run?.timers.push(setTimeout(() => arrive(path, false), short));
    else land();
  };

  const hold = () => {
    hooks.touched();
    const was = stop();
    if (was) {
      pos = was.path.at(Number(was.animation.currentTime ?? 0));
      draw();
      was.animation.cancel();
    } else if (!held) {
      width = track.clientWidth;
      pitch = pitchOf(width);
      track.style.setProperty('--pitch', `${pitch}px`);
      pos = place * pitch;
    }
    held = true;
    away = false;
    reach = reachOf(pos, ...bounds());
    return was !== null && Math.abs(pos - goal * pitch) > CAUGHT_PX;
  };

  const follow = (dx: number) => {
    if (!held) return;
    if (!away) hooks.away();
    if (!left) track.style.willChange = 'transform';
    away = true;
    left = true;
    pos = followed(reach - dx, ...bounds());
    frame ||= requestAnimationFrame(draw);
    leans();
  };

  const leave = (by: Step | 0, speed: number) => {
    if (!held) return;
    held = false;
    unframe();
    const to = by && hooks.has(by) ? by : 0;
    if (by && !to) hooks.ask(by);
    if (!left) return rest();
    goal = place + to;
    if (hooks.still()) {
      if (to) hooks.go(to, 0, false);
      else hooks.back();
      return land();
    }
    pos = Math.max((goal - 2) * pitch, Math.min((goal + 2) * pitch, pos));
    lean = leanOf(goal, pos / pitch);
    if (to) hooks.go(to, lean, true);
    else hooks.back();
    const path = glideTo(pos, goal * pitch, -speed);
    if (path.ms === 0) return land();
    const frames = Array.from({ length: Math.round(path.ms / FRAME_MS) + 1 }, (_, i) => ({ transform: moveTo(path.at(i * FRAME_MS)) }));
    const timers = [setTimeout(() => arrive(path, true), path.ms)];
    if (lean) {
      const near = frames.findIndex((_, i) => leanOf(goal, path.at(i * FRAME_MS) / pitch) === 0);
      timers.push(
        setTimeout(
          () => {
            lean = 0;
            hooks.lean(0);
          },
          (near + 1) * FRAME_MS
        )
      );
    }
    run = { path, timers, animation: track.animate(frames, { duration: path.ms, fill: 'forwards' }) };
  };

  const resized = () => {
    if (track.clientWidth === width) return;
    track.style.removeProperty('--pitch');
    if (held || run) land();
  };
  window.addEventListener('resize', resized);

  return {
    hold,
    follow,
    leave,
    placed: (to) => {
      if (to === place) return;
      place = to;
      if (to !== goal || (!run && !held && !left)) rest();
    },
    end: () => {
      window.removeEventListener('resize', resized);
      rest();
    }
  };
}
