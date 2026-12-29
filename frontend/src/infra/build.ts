type Page = { querySelector?: (selector: string) => unknown };

export function buildOf(page: Page | undefined): string {
  const meta = page?.querySelector?.('meta[name="build"]') as { content?: string } | null | undefined;
  return meta?.content?.trim() || 'dev';
}

export const BUILD = buildOf(globalThis.document);

const WORKER_NAME = 'rt-';

export const workerNameOf = (build: string): string => WORKER_NAME + build;

export const buildOfWorker = (name: string): string => name.slice(WORKER_NAME.length);
