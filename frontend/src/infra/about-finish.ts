import type { AboutPage } from "./about-blocks.ts";
import { readable } from "./unreached.ts";

export type FinishWord = "publish" | "done";

export const NOT_SAVED = "not saved";
export const NOT_PUBLISHED = "not published";
export const TOO_LONG = "too long";
export const TOO_LONG_WHY = "visitors see part of it";
export const BOX_FULL = "box is full";
export const END_LEFT_OUT = `${BOX_FULL}, the end was left out`;
export const NOT_LOADED = "could not load this page";

export type Finished =
  { close: true; live: AboutPage | null; draft?: true } | { close: false; status: string };

export type FinishSteps = {
  meant?: FinishWord;
  again?: boolean;
  uploads?: () => Promise<boolean>;
  flush: (again: boolean) => Promise<void>;
  changed: () => boolean;
  publish: () => Promise<AboutPage>;
  live: AboutPage | null;
};

export function finishWord(changed: boolean): FinishWord {
  return changed ? "publish" : "done";
}

export function notPublished(err: unknown): string {
  return `${NOT_PUBLISHED}: ${err instanceof Error && err.message ? readable(err) : "could not publish"}`;
}

export function notSaved(why: string): string {
  return why ? `${NOT_SAVED}: ${why}` : NOT_SAVED;
}

export function whyRefused(err: unknown): string {
  if (!(err instanceof Error) || !("status" in err) || err.status !== 400 || !("data" in err)) return "";
  const { data } = err;
  return data && typeof data === "object" && "error" in data && typeof data.error === "string" ? data.error.trim() : "";
}

export function refusedFor(status: string, reason: unknown): string {
  if (status.startsWith(NOT_PUBLISHED)) return status;
  return reason instanceof Error && reason.message ? notPublished(reason) : NOT_PUBLISHED;
}

export async function finish(steps: FinishSteps): Promise<Finished> {
  const asked = steps.meant !== "done" && steps.changed();
  let landed = false;
  try {
    if (steps.again) await steps.flush(asked);
  } catch {
    return { close: false, status: NOT_SAVED };
  }
  try {
    landed = (await steps.uploads?.()) ?? false;
  } catch (err: unknown) {
    return { close: false, status: notPublished(err) };
  }
  try {
    if (!steps.again || landed) await steps.flush(asked);
  } catch {
    return { close: false, status: NOT_SAVED };
  }
  if (!asked) {
    if (!steps.changed()) return { close: true, live: steps.live };
    return landed ? { close: true, live: steps.live, draft: true } : { close: false, status: "" };
  }
  try {
    return { close: true, live: await steps.publish() };
  } catch (err: unknown) {
    return { close: false, status: notPublished(err) };
  }
}
