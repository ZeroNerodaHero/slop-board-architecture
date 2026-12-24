import { useAtomValue } from 'jotai';
import { lazy, Suspense, useEffect, useSyncExternalStore } from 'react';
import { Navigate, Outlet, createBrowserRouter, useLocation, useParams } from 'react-router-dom';

import { CrashPage } from '@/app/CrashPage';
import { NotFoundPage } from '@/app/NotFoundPage';
import { authDialogAtom } from '@/infra/atoms/auth-atoms';
import { cropRequestAtom } from '@/infra/atoms/crop-atoms';
import { dmOpenAtom } from '@/infra/atoms/dm-atoms';
import { dmCallAtom, dmRingAtom } from '@/infra/atoms/dm-call-atoms';
import { inspectorOpenAtom, timingsOpenAtom } from '@/infra/atoms/inspector-atoms';
import { notificationsOpenAtom } from '@/infra/atoms/notification-atoms';
import { profilePopupAtom } from '@/infra/atoms/profile-popup-atoms';
import { panelSideAtom, perfModeAtom } from '@/infra/atoms/settings-atoms';
import { logoutToastAtom, shieldSetupAtom, unlockSheetAtom } from '@/infra/atoms/shield-state';
import { userModalOpenAtom } from '@/infra/atoms/user-modal-atoms';
import { voiceCallAtom } from '@/infra/atoms/voice-state';
import { keyIn, pathIn, slugIn } from '@/infra/group-slug-map';
import { groupSlugsAtom } from '@/infra/group-slugs';
import { useIsMobile } from '@/infra/mobile';
import { cleanName } from '@/infra/names';
import { loadHomePage, loadServerPage } from '@/infra/prefetch';
import { trackBackTrails } from '@/infra/back-trail';
import { trackScroll, useScrollMemory } from '@/infra/scroll-memory';
import { IpBannedDialog } from '@/shared-components/IpBannedDialog';
import { UpdateBanner } from '@/shared-components/UpdateBanner';
import { UserPanel } from '@/shared-components/UserPanel';
import { FriendManager } from '@/shared-components/FriendManager';
import { VpnDialog } from '@/shared-components/VpnDialog';
import { WhenUsed } from '@/shared-components/WhenUsed';
import { strandedNotice, subscribeStranded } from '@/app/board/post-as';
import { cn } from '@/utils/cn';

const FriendChat = lazy(() => import('@/shared-components/FriendChat').then((m) => ({ default: m.FriendChat })));
const Notifications = lazy(() => import('@/shared-components/Notifications').then((m) => ({ default: m.Notifications })));
const Inspector = lazy(() => import('@/shared-components/Inspector').then((m) => ({ default: m.Inspector })));
const TimingsWindow = lazy(() => import('@/shared-components/debug/TimingsWindow').then((m) => ({ default: m.TimingsWindow })));
const PerfHud = lazy(() => import('@/shared-components/debug/PerfHud').then((m) => ({ default: m.PerfHud })));
const UserModal = lazy(() => import('@/shared-components/UserModal').then((m) => ({ default: m.UserModal })));
const AuthDialog = lazy(() => import('@/shared-components/AuthDialog').then((m) => ({ default: m.AuthDialog })));
const ProfilePopup = lazy(() => import('@/shared-components/ProfilePopup').then((m) => ({ default: m.ProfilePopup })));
const VoicePip = lazy(() => import('@/app/explore/VoicePip').then((m) => ({ default: m.VoicePip })));
const CallRing = lazy(() => import('@/shared-components/CallRing').then((m) => ({ default: m.CallRing })));
const ShieldUnlockSheet = lazy(() => import('@/shared-components/shield/ShieldUnlockSheet').then((m) => ({ default: m.ShieldUnlockSheet })));
const ShieldSetupModal = lazy(() => import('@/shared-components/shield/ShieldSetupModal').then((m) => ({ default: m.ShieldSetupModal })));
const ShieldToast = lazy(() => import('@/shared-components/shield/ShieldToast').then((m) => ({ default: m.ShieldToast })));
const StrandedNotice = lazy(() => import('@/app/board/stranded-notice').then((m) => ({ default: m.StrandedNotice })));
const CropDialog = lazy(() => import('@/shared-components/CropDialog').then((m) => ({ default: m.CropDialog })));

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
  const toast = useAtomValue(logoutToastAtom);
  const setup = useAtomValue(shieldSetupAtom);
  return (
    <>
      <WhenUsed on={open}>
        <ShieldUnlockSheet />
      </WhenUsed>
      <WhenUsed on={setup !== null}>
        <ShieldSetupModal />
      </WhenUsed>
      <WhenUsed on={!!toast}>
        <ShieldToast />
      </WhenUsed>
    </>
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
          <Suspense fallback={null}>
            <Outlet />
          </Suspense>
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
        <ShieldUnlockWhenUsed />
        <IpBannedDialog />
        <VpnDialog />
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

const HomePage = lazy(() => loadHomePage().then((m) => ({ default: m.HomePage })));
const BoardStage = lazy(() => import('@/app/board/stage').then((m) => ({ default: m.BoardStage })));
const BoardIndex = lazy(() => import('@/app/board/index-page').then((m) => ({ default: m.BoardIndex })));
const NewsPage = lazy(() => import('@/app/home/NewsPage').then((m) => ({ default: m.NewsPage })));
const NewsPostPage = lazy(() => import('@/app/home/NewsPostPage').then((m) => ({ default: m.NewsPostPage })));
const ExplorePage = lazy(() => import('@/app/explore/ExplorePage').then((m) => ({ default: m.ExplorePage })));
const ServerPage = lazy(() => loadServerPage().then((m) => ({ default: m.ServerPage })));
const AuthPage = lazy(() => import('@/app/auth/AuthPage').then((m) => ({ default: m.AuthPage })));
const OAuthPage = lazy(() => import('@/app/auth/OAuthPage').then((m) => ({ default: m.OAuthPage })));
const PeoplePage = lazy(() => import('@/app/people/PeoplePage').then((m) => ({ default: m.PeoplePage })));
const AdminPage = lazy(() => import('@/app/admin/AdminPage').then((m) => ({ default: m.AdminPage })));
const JoinPage = lazy(() => import('@/app/join/JoinPage').then((m) => ({ default: m.JoinPage })));
const LinkPage = lazy(() => import('@/app/link/LinkPage').then((m) => ({ default: m.LinkPage })));
const AboutMePage = lazy(() => import('@/app/about-me/AboutMePage').then((m) => ({ default: m.AboutMePage })));
const FleetPage = lazy(() => import('@/app/fleet/FleetPage').then((m) => ({ default: m.FleetPage })));
const ProfilePage = lazy(() => import('@/app/profile/ProfilePage').then((m) => ({ default: m.ProfilePage })));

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
  const { search, hash } = useLocation();
  const slugs = useAtomValue(groupSlugsAtom);
  const asked = cleanName(server);
  const key = keyIn(slugs, asked);
  const canonical = slugIn(slugs, key);
  useDesktopScrollSnap();
  if (canonical !== asked) return <Navigate to={`${pathIn(slugs, key, channel)}${search}${hash}`} replace />;
  return <ServerPage key={key} server={key} />;
}

export const router = createBrowserRouter([
  {
    path: '/fleet',
    errorElement: <CrashPage />,
    element: (
      <Suspense fallback={null}>
        <FleetPage />
      </Suspense>
    )
  },
  {
    path: '/about-me/:name',
    errorElement: <CrashPage />,
    element: (
      <Suspense fallback={null}>
        <AboutMePage />
      </Suspense>
    )
  },
  {
    element: <Shell />,
    errorElement: <CrashPage />,
    children: [
      { path: '/', element: <HomePage /> },
      { path: '/news', element: <NewsPage /> },
      { path: '/news/:slug', element: <NewsPostPage /> },
      { path: '/board', element: <BoardIndex /> },
      {
        path: '/board/:board',
        element: <BoardRoute />,
        children: [
          { index: true, element: null },
          { path: 'archive', element: null },
          { path: ':slug', element: null }
        ]
      },
      { path: '/groups', element: <ExplorePage /> },
      { path: '/groups/:server/:channel?', element: <ServerRoute /> },
      { path: '/login', element: <AuthPage mode="login" /> },
      { path: '/signup', element: <AuthPage mode="signup" /> },
      { path: '/oauth', element: <OAuthPage /> },
      { path: '/people', element: <PeoplePage /> },
      { path: '/profile/:name', element: <ProfilePage /> },
      { path: '/join/:code', element: <JoinPage /> },
      { path: '/link', element: <LinkPage /> },
      { path: '/admin', element: <AdminPage /> },
      { path: '*', element: <NotFoundPage /> }
    ]
  }
]);
trackBackTrails(router);
trackScroll(router);
