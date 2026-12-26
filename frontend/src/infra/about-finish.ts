import type { AboutPage } from "./about-blocks.ts";

export type FinishWord = "publish" | "done";

export const NOT_SAVED = "not saved";
export const NOT_PUBLISHED = "not published";
export const TOO_LONG = "too long";
export const TOO_LONG_WHY = "visitors see part of it";
export const NOT_LOADED = "could not load this page";
const UNREACHED = "could not reach the server";
const DROPPED = /^(failed to fetch|load failed|networkerror|network error|the network connection was lost|the internet connection appears to be offline)/i;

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

function reasonFor(err: unknown): string {
  if (!(err instanceof Error) || !err.message) return "could not publish";
  return err instanceof TypeError && DROPPED.test(err.message) ? UNREACHED : err.message;
}

export function notPublished(err: unknown): string {
  return `${NOT_PUBLISHED}: ${reasonFor(err)}`;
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
