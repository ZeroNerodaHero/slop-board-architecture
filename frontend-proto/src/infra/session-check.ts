export type ChatErrorAction = 'none' | 'hang-up' | 'recheck';

export const chatErrorAction = (error: string, modeWords: Record<string, string>): ChatErrorAction => {
  if (/nick|account/.test(error) && !(error in modeWords)) return 'recheck';
  if (/no such channel|not a server|that name is reserved|bad name/.test(error)) return 'hang-up';
  return 'none';
};

export const sessionGoneWith = async (ask: () => Promise<unknown>, statusOf: (err: unknown) => number | null): Promise<boolean> => {
  try {
    await ask();
    return false;
  } catch (err) {
    return statusOf(err) === 401;
  }
};

export const shieldAuthLost = async (status: number | null, gone: () => Promise<boolean>): Promise<boolean> => status === 401 && (await gone());
