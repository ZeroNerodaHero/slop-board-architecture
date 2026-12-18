export type InviteError = 'missing' | 'login' | 'failed';

export function inviteError(status: number | undefined): InviteError {
  if (status === 404) return 'missing';
  if (status === 401) return 'login';
  return 'failed';
}
