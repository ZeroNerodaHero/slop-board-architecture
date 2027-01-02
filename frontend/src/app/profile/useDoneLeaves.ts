import { useEffect, useLayoutEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';

import { guardLanding } from '@/app/profile/useSwapGuard';
import type { DeskPress } from '@/infra/about-desk';
import { toastAtom } from '@/infra/atoms/toast-atom';
import type { PhoneBack } from '@/infra/back-trail';
import { bringPage } from '@/infra/prefetch';
import { stepOut } from '@/infra/sheet-back';
import { store } from '@/infra/store';
import { TYPING } from '@/shared-components/about/useFocusAcross';

const PAGE_WAIT_MS = 4000;
const STEP_WAIT_MS = 1500;

const OVER_PAGE = '[data-drawer-open], #friend-chat, #notifications-panel, #user-modal';

const inHand = () => document.querySelector(OVER_PAGE) !== null || document.activeElement?.matches(TYPING) === true;

const comes = (path: string) =>
  Promise.race([
    bringPage(path).then(
      () => true,
      () => false
    ),
    new Promise<boolean>((done) => setTimeout(() => done(false), PAGE_WAIT_MS))
  ]);

export function useDoneLeaves(back: PhoneBack, ahead: boolean, shut: () => void): (press: DeskPress) => void {
  const navigate = useNavigate();
  const going = useRef<DeskPress | null>(null);
  const late = useRef(0);
  const { to, steps } = back;

  useEffect(() => {
    if (ahead) void bringPage(to).catch(() => undefined);
  }, [ahead, to]);

  useLayoutEffect(
    () => () => {
      const press = going.current;
      going.current = null;
      window.clearTimeout(late.current);
      if (!press) return;
      guardLanding();
      if (press.published) store.set(toastAtom, 'published');
    },
    []
  );

  const stay = () => {
    going.current = null;
    shut();
  };

  return (press) => {
    if (going.current) return;
    if (!press.phone || inHand()) return shut();
    going.current = press;
    void comes(to).then((here) => {
      if (going.current !== press) return;
      if (!here || inHand()) return stay();
      const at = window.location.pathname;
      late.current = window.setTimeout(() => window.location.pathname === at && stay(), STEP_WAIT_MS);
      if (steps) stepOut(steps);
      else void navigate(to, { replace: true });
    });
  };
}
