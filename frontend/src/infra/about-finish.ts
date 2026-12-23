import type { AboutPage } from "./about-blocks.ts";

export type FinishWord = "publish" | "done";

export const NOT_SAVED = "not saved";
export const NOT_PUBLISHED = "not published";
export const NOT_LOADED = "could not load this page";

export type Finished =
  { close: true; live: AboutPage | null; draft?: true } | { close: false; status: string };

export type FinishSteps = {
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
  return `${NOT_PUBLISHED}: ${err instanceof Error && err.message ? err.message : "could not publish"}`;
}

export async function finish(steps: FinishSteps): Promise<Finished> {
  const asked = steps.changed();
  let landed = false;
  try {
    landed = (await steps.uploads?.()) ?? false;
  } catch (err: unknown) {
    return { close: false, status: notPublished(err) };
  }
  try {
    await steps.flush(asked);
  } catch {
    return { close: false, status: NOT_SAVED };
  }
  if (!asked && !steps.changed()) return { close: true, live: steps.live };
  if (landed && !asked) return { close: true, live: steps.live, draft: true };
  try {
    return { close: true, live: await steps.publish() };
  } catch (err: unknown) {
    return { close: false, status: notPublished(err) };
  }
}
