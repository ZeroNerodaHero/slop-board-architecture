import { useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import { type AuthMode, openAuthDialog } from '@/infra/atoms/auth-atoms';
import { useTabTitle } from '@/infra/use-tab-title';
import { useWhoWait } from '@/infra/use-who-wait';

interface AuthPageProps {
  mode: AuthMode;
}

function nextFrom(params: URLSearchParams): string {
  const next = params.get('next') ?? '/';
  if (!/^\/(?![/\\])/.test(next)) return '/';
  try {
    return new URL(next, location.origin).origin === location.origin ? next : '/';
  } catch {
    return '/';
  }
}

export function AuthPage({ mode }: AuthPageProps) {
  useTabTitle(mode === 'login' ? 'log in' : 'sign up');
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const next = nextFrom(params);
  const waiting = useWhoWait();

  useEffect(() => {
    if (waiting) return;
    openAuthDialog(mode);
    navigate(next, { replace: true });
  }, [waiting, mode, next, navigate]);

  return null;
}
