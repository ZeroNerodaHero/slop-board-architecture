export async function afterOauthDone(loggedIn: boolean, gone: () => Promise<boolean>): Promise<'back' | 'retry' | 'failed'> {
  if (loggedIn) return 'back';
  return (await gone()) ? 'failed' : 'retry';
}
