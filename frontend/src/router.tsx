import { useAtomValue } from 'jotai';
import { type ComponentType, Suspense, use, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { type Location, Navigate, Outlet, createBrowserRouter, matchRoutes, redirect, useLocation, useMatch, useNavigate, useParams } from 'react-router-dom';

import { CrashPage } from '@/app/CrashPage';
import { NotFoundPage } from '@/app/NotFoundPage';
import '@/app/board/seen-filters';
import { type AccountOver, overArrived } from '@/infra/atoms/account-over';
import { authDialogAtom, closeAuthDialog, onAccountLeft } from '@/infra/atoms/auth-atoms';
import { cropRequestAtom, dropCrop } from '@/infra/atoms/crop-atoms';
import { dmOpenAtom, hideDms } from '@/infra/atoms/dm-atoms';
import { dmCallAtom, dmRingAtom } from '@/infra/atoms/dm-call-atoms';
import { closeInspector, closeTimings, inspectorOpenAtom, timingsOpenAtom } from '@/infra/atoms/inspector-atoms';
import { closeNotifications, notificationsOpenAtom } from '@/infra/atoms/notification-atoms';
import { closeProfilePopup, profilePopupAtom } from '@/infra/atoms/profile-popup-atoms';
import { channelRenamesAtom } from '@/infra/atoms/room-atoms';
import { panelSideAtom, perfModeAtom } from '@/infra/atoms/settings-atoms';
import { closeShieldSetup, closeUnlockSheet, shieldSetupAtom, unlockSheetAtom } from '@/infra/atoms/shield-state';
import { toastAtom } from '@/infra/atoms/toast-atom';
import { closeUserModal, userModalOpenAtom } from '@/infra/atoms/user-modal-atoms';
import { voiceCallAtom } from '@/infra/atoms/voice-state';
import { keyIn, pathIn, slugIn } from '@/infra/group-slug-map';
import { groupSlugsAtom } from '@/infra/group-slugs';
import { useIsMobile } from '@/infra/mobile';
import { onBackOnline, pageBusy, pageShown, pageWaits, retryPages, stepsBackTo, subscribePages, trackHeldPages } from '@/infra/lazy-load';
import { cleanName } from '@/infra/names';
import { openAtPost, threadAtPost } from '@/infra/post-link';
import { loadHomePage, loadNewsWindow, loadServerPage, onBringPage } from '@/infra/prefetch';
import { pressOnce } from '@/infra/press-once';
import { leaveTrails, trackBackTrails } from '@/infra/back-trail';
import { trackScroll, useScrollMemory } from '@/infra/scroll-memory';
import { RENAMED } from '@/infra/page-turns';
import { isAt } from '@/infra/same-page';
import { movesAfterSheets, trackSheetPages, watchSheetPages } from '@/infra/sheet-back';
import { ProfileNotices } from '@/shared-components/ProfileNotices';
import { RefusalsAway } from '@/shared-components/RefusalNotice';
import { IpBannedDialog } from '@/shared-components/IpBannedDialog';
import { lazyPage, lazyPart, OfflineDialog, PartGate } from '@/shared-components/lazy-part';
import { UpdateBanner } from '@/shared-components/UpdateBanner';
import { loadFriends, UserPanel } from '@/shared-components/UserPanel';
import { FriendManager } from '@/shared-components/FriendManager';
import { VpnDialog } from '@/shared-components/VpnDialog';
import { WhenUsed } from '@/shared-components/WhenUsed';
import { strandedNotice, subscribeStranded } from '@/app/board/post-as';
import { cn } from '@/utils/cn';

function arriving(name: AccountOver, Sheet: ComponentType) {
  return function Arriving() {
    useLayoutEffect(() => overArrived(name), []);
    return <Sheet />;
  };
}

const FriendChat = lazyPart(() => import('@/shared-components/FriendChat').then((m) => ({ default: arriving('chat', m.FriendChat) })), hideDms);
const Notifications = lazyPart(() => import('@/shared-components/Notifications').then((m) => ({ default: arriving('notifications', m.Notifications) })), closeNotifications);
const Inspector = lazyPart(() => import('@/shared-components/Inspector').then((m) => ({ default: m.Inspector })), closeInspector);
const TimingsWindow = lazyPart(() => import('@/shared-components/debug/TimingsWindow').then((m) => ({ default: m.TimingsWindow })), closeTimings);
const PerfHud = lazyPart(() => import('@/shared-components/debug/PerfHud').then((m) => ({ default: m.PerfHud })), 'quiet');
const UserModal = lazyPart(() => import('@/shared-components/UserModal').then((m) => ({ default: arriving('settings', m.UserModal) })), closeUserModal);
const AuthDialog = lazyPart(() => import('@/shared-components/AuthDialog').then((m) => ({ default: arriving('login', m.AuthDialog) })), closeAuthDialog);
const ProfilePopup = lazyPart(() => import('@/shared-components/ProfilePopup').then((m) => ({ default: m.ProfilePopup })), closeProfilePopup);
const VoicePip = lazyPart(() => import('@/app/explore/VoicePip').then((m) => ({ default: m.VoicePip })), 'quiet');
const CallRing = lazyPart(() => import('@/shared-components/CallRing').then((m) => ({ default: m.CallRing })), 'quiet');
const ShieldUnlockSheet = lazyPart(() => import('@/shared-components/shield/ShieldUnlockSheet').then((m) => ({ default: m.ShieldUnlockSheet })), closeUnlockSheet);
const ShieldSetupModal = lazyPart(() => import('@/shared-components/shield/ShieldSetupModal').then((m) => ({ default: m.ShieldSetupModal })), closeShieldSetup);
const Toast = lazyPart(() => import('@/shared-components/Toast').then((m) => ({ default: m.Toast })), 'quiet');
const StrandedNotice = lazyPart(() => import('@/app/board/stranded-notice').then((m) => ({ default: m.StrandedNotice })), 'quiet');
const CropDialog = lazyPart(() => import('@/shared-components/CropDialog').then((m) => ({ default: m.CropDialog })), dropCrop);

function FriendChatWhenUsed() {
  const open = useAtomValue(dmOpenAtom);
  return (
    <WhenUsed on={open}>
      <FriendChat />
    </WhenUsed>
  );
}

function NotificationsWhenUsed() {
  const open = useAtomValue(notificationsOpenAtom);
  return (
    <WhenUsed on={open}>
      <Notifications />
    </WhenUsed>
  );
}

function InspectorWhenUsed() {
  const open = useAtomValue(inspectorOpenAtom);
  return (
    <WhenUsed on={open}>
      <Inspector />
    </WhenUsed>
  );
}

function TimingsWhenUsed() {
  const open = useAtomValue(timingsOpenAtom);
  return (
    <WhenUsed on={open}>
      <TimingsWindow />
    </WhenUsed>
  );
}

function UserModalWhenUsed() {
  const open = useAtomValue(userModalOpenAtom);
  return (
    <WhenUsed on={open}>
      <UserModal />
    </WhenUsed>
  );
}

function AuthDialogWhenUsed() {
  const mode = useAtomValue(authDialogAtom);
  return (
    <WhenUsed on={mode !== null}>
      <AuthDialog />
    </WhenUsed>
  );
}

function ProfilePopupWhenUsed() {
  const target = useAtomValue(profilePopupAtom);
  return (
    <WhenUsed on={target !== null}>
      <ProfilePopup />
    </WhenUsed>
  );
}

function CropDialogWhenUsed() {
  const request = useAtomValue(cropRequestAtom);
  const { pathname } = useLocation();
  const slugs = useAtomValue(groupSlugsAtom);
  const group = useMatch('/groups/:server/:channel?')?.params.server;
  const page = group ? `/groups/${keyIn(slugs, cleanName(group))}` : pathname;
  useLayoutEffect(() => dropCrop, [page]);
  return (
    <WhenUsed on={request !== null}>
      <CropDialog />
    </WhenUsed>
  );
}

function StrandedNoticeWhenUsed() {
  const words = useSyncExternalStore(subscribeStranded, strandedNotice, () => null);
  return (
    <WhenUsed on={words !== null}>
      <StrandedNotice />
    </WhenUsed>
  );
}

function VoicePipWhenUsed() {
  const call = useAtomValue(voiceCallAtom);
  const dm = useAtomValue(dmCallAtom);
  return (
    <WhenUsed on={call.phase !== 'idle' || dm !== null}>
      <VoicePip />
    </WhenUsed>
  );
}

function ShieldUnlockWhenUsed() {
  const open = useAtomValue(unlockSheetAtom);
  const setup = useAtomValue(shieldSetupAtom);
  return (
    <>
      <WhenUsed on={open}>
        <ShieldUnlockSheet />
      </WhenUsed>
      <WhenUsed on={setup !== null}>
        <ShieldSetupModal />
      </WhenUsed>
    </>
  );
}

function ToastWhenUsed() {
  const text = useAtomValue(toastAtom);
  return (
    <WhenUsed on={text !== ''}>
      <Toast />
    </WhenUsed>
  );
}

function CallRingWhenUsed() {
  const ring = useAtomValue(dmRingAtom);
  return (
    <WhenUsed on={ring !== null}>
      <CallRing />
    </WhenUsed>
  );
}

function HeldPage() {
  const here = useLocation();
  const navigate = useNavigate();
  const waits = useSyncExternalStore(subscribePages, pageWaits);
  const busy = useSyncExternalStore(subscribePages, pageBusy);
  const shown = useSyncExternalStore(subscribePages, pageShown);
  const settled = useRef<Location | null>(null);
  const [refused, setRefused] = useState(0);
  const kept = router.state.location.key !== here.key;
  const on = waits && (kept || !shown);
  useEffect(() => {
    if (pageShown()) settled.current = here;
  }, [here, shown]);
  useLayoutEffect(() => pressOnce(router, here), [here]);
  useEffect(() => (on ? onBackOnline(retryPages) : undefined), [on]);
  if (!on) return null;
  const close = () => {
    if (!pageWaits()) return;
    const from = settled.current;
    if (!from || from.key === router.state.location.key) return setRefused((n) => n + 1);
    const steps = stepsBackTo(from.key);
    if (steps === null) void navigate(from, { replace: true });
    else void navigate(steps);
  };
  return <OfflineDialog key={refused} busy={busy} onRetry={retryPages} onClose={close} />;
}

const never = new Promise<never>(() => {});

function PageGap() {
  if (pageShown() && arrival.historyAction !== 'POP') use(never);
  return null;
}

function Pages() {
  return (
    <>
      <PartGate fallback={<PageGap />}>
        <Outlet />
      </PartGate>
      <HeldPage />
      <RefusalsAway />
    </>
  );
}

function Shell() {
  const side = useAtomValue(panelSideAtom);
  const perf = useAtomValue(perfModeAtom);
  useScrollMemory();
  return (
    <>
      <UpdateBanner />
      <div
        className={cn(
          'flex min-h-[calc(100vh-var(--banner-h,0px))] items-start max-md:min-h-[calc(100dvh-var(--banner-h,0px))] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]',
          side === 'right' && 'flex-row-reverse'
        )}
      >
        <UserPanel />
        <div id="page" className="relative min-w-0 flex-1">
          <PartGate fallback={<PageGap />}>
            <Outlet />
          </PartGate>
        </div>
        <FriendChatWhenUsed />
        <NotificationsWhenUsed />
        <UserModalWhenUsed />
        <AuthDialogWhenUsed />
        <ProfilePopupWhenUsed />
        <CropDialogWhenUsed />
        <StrandedNoticeWhenUsed />
        <VoicePipWhenUsed />
        <CallRingWhenUsed />
        <ToastWhenUsed />
        <ShieldUnlockWhenUsed />
        <IpBannedDialog />
        <VpnDialog />
        <ProfileNotices />
        <FriendManager />
        <InspectorWhenUsed />
        <TimingsWhenUsed />
        {perf !== 'off' && (
          <Suspense fallback={null}>
            <PerfHud mode={perf} />
          </Suspense>
        )}
      </div>
    </>
  );
}

const HomePage = lazyPage(() => loadHomePage().then((m) => ({ default: m.HomePage })));
const BoardStage = lazyPage(() => import('@/app/board/stage').then((m) => ({ default: m.BoardStage })));
const BoardIndex = lazyPage(() => import('@/app/board/index-page').then((m) => ({ default: m.BoardIndex })));
const ExplorePage = lazyPage(() => import('@/app/explore/ExplorePage').then((m) => ({ default: m.ExplorePage })));
const ServerPage = lazyPage(() => loadServerPage().then((m) => ({ default: m.ServerPage })));
const AuthPage = lazyPage(() => import('@/app/auth/AuthPage').then((m) => ({ default: m.AuthPage })));
const OAuthPage = lazyPage(() => import('@/app/auth/OAuthPage').then((m) => ({ default: m.OAuthPage })));
const PeoplePage = lazyPage(() => import('@/app/people/PeoplePage').then((m) => ({ default: m.PeoplePage })));
const AdminPage = lazyPage(() => import('@/app/admin/AdminPage').then((m) => ({ default: m.AdminPage })));
const JoinPage = lazyPage(() => import('@/app/join/JoinPage').then((m) => ({ default: m.JoinPage })));
const LinkPage = lazyPage(() => import('@/app/link/LinkPage').then((m) => ({ default: m.LinkPage })));
const AboutMePage = lazyPage(() => import('@/app/about-me/AboutMePage').then((m) => ({ default: m.AboutMePage })));
const FleetPage = lazyPage(() => import('@/app/fleet/FleetPage').then((m) => ({ default: m.FleetPage })));
const ProfilePage = lazyPage(() => import('@/app/profile/ProfilePage').then((m) => ({ default: m.ProfilePage })));

function useDesktopScrollSnap() {
  const mobile = useIsMobile();
  useEffect(() => {
    if (mobile) return;
    const root = document.documentElement;
    root.style.scrollSnapType = 'y mandatory';
    return () => {
      root.style.scrollSnapType = '';
    };
  }, [mobile]);
}

function BoardRoute() {
  useDesktopScrollSnap();
  return <BoardStage />;
}

function ServerRoute() {
  const { server, channel } = useParams<{ server: string; channel?: string }>();
  const { pathname, search, hash } = useLocation();
  const slugs = useAtomValue(groupSlugsAtom);
  const asked = cleanName(server);
  const key = keyIn(slugs, asked);
  const canonical = slugIn(slugs, key);
  useDesktopScrollSnap();
  const told = useAtomValue(channelRenamesAtom);
  const moved = canonical !== asked && isAt(pathname) && told?.server !== key;
  return (
    <>
      {moved && <Navigate to={`${pathIn(slugs, key, channel)}${search}${hash}`} state={RENAMED} replace />}
      <ServerPage key={key} server={key} />
    </>
  );
}

const toPost = ({ request }: { request: Request }) => {
  const to = threadAtPost(new URL(request.url).pathname);
  return to ? redirect(to) : null;
};

openAtPost(window.location, window.history);
watchSheetPages();
export const router = createBrowserRouter([
  {
    element: <Pages />,
    errorElement: <CrashPage />,
    children: [
      {
        path: '/fleet',
        handle: FleetPage.load,
        errorElement: <CrashPage />,
        element: <FleetPage />
      },
      {
        path: '/about-me/:name',
        handle: AboutMePage.load,
        errorElement: <CrashPage />,
        element: <AboutMePage />
      },
      {
        handle: loadFriends,
        element: <Shell />,
        errorElement: <CrashPage />,
        children: [
          {
            handle: HomePage.load,
            element: <HomePage />,
            children: [
              { path: '/', element: null },
              { path: '/news/:slug?', handle: loadNewsWindow, element: null }
            ]
          },
          { path: '/board', handle: BoardIndex.load, element: <BoardIndex /> },
          {
            path: '/board/:board',
            handle: BoardStage.load,
            element: <BoardRoute />,
            children: [
              { index: true, element: null },
              { path: 'archive', element: null },
              { path: ':slug', element: null }
            ]
          },
          { path: '/board/:board/:slug/:no', loader: toPost, element: <NotFoundPage /> },
          { path: '/groups', handle: ExplorePage.load, element: <ExplorePage /> },
          { path: '/groups/:server/:channel?', handle: ServerPage.load, element: <ServerRoute /> },
          { path: '/login', handle: AuthPage.load, element: <AuthPage mode="login" /> },
          { path: '/signup', handle: AuthPage.load, element: <AuthPage mode="signup" /> },
          { path: '/oauth', handle: OAuthPage.load, element: <OAuthPage /> },
          { path: '/people', handle: PeoplePage.load, element: <PeoplePage /> },
          { path: '/profile/:name', handle: ProfilePage.load, element: <ProfilePage /> },
          { path: '/join/:code', handle: JoinPage.load, element: <JoinPage /> },
          { path: '/link', handle: LinkPage.load, element: <LinkPage /> },
          { path: '/admin', handle: AdminPage.load, element: <AdminPage /> },
          { path: '*', element: <NotFoundPage /> }
        ]
      }
    ]
  }
]);
trackSheetPages(router);
movesAfterSheets(router);
trackBackTrails(router);
onAccountLeft(leaveTrails);
trackScroll(router);
trackHeldPages(router);
let arrival = router.state;
router.subscribe((state) => {
  if (state.location.key !== arrival.location.key) arrival = state;
});

const viewsProfile = (path: string, search: string) => path === '/' && new URLSearchParams(search).get('view') === 'profile';

const partsOf = (matches: readonly { route: { handle?: unknown } }[]) => matches.flatMap(({ route }) => (route.handle as (() => Promise<unknown>) | undefined)?.() ?? []);

export function loadFirstParts(): void {
  for (const part of partsOf(router.state.matches)) part.catch(() => undefined);
}

onBringPage((path) => {
  const { pathname, search } = new URL(path, window.location.origin);
  const tab = viewsProfile(pathname, search) ? import('@/app/home/phone-profile-tab').then((m) => m.bringProfileTab()) : null;
  return Promise.all([tab, ...partsOf(matchRoutes(router.routes, pathname) ?? [])]);
});
