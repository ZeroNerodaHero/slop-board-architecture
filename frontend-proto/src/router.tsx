import { Navigate, createBrowserRouter, useParams } from 'react-router-dom'

import { Shell } from '@/components/Shell'
import { AnonChatPage } from '@/pages/AnonChatPage'
import { BoardPage } from '@/pages/BoardPage'
import { DmsPage } from '@/pages/DmsPage'
import { GroupPage } from '@/pages/GroupPage'
import { GroupsPage } from '@/pages/GroupsPage'
import { HomePage } from '@/pages/HomePage'
import { InboxPage } from '@/pages/InboxPage'
import { NotFoundPage, NotificationsPage, SettingsPage, WatchedPage } from '@/pages/MorePages'
import { ProfilePage } from '@/pages/ProfilePage'
import { ThreadPage } from '@/pages/ThreadPage'

function ProfileRedirect() {
  const { name = '' } = useParams()
  return <Navigate to={`/profile/${encodeURIComponent(name)}`} replace />
}

export const router = createBrowserRouter([
  {
    element: <Shell />,
    children: [
      { path: '/', element: <HomePage /> },
      { path: '/live', element: <Navigate to="/" replace /> },
      { path: '/active', element: <Navigate to="/" replace /> },
      { path: '/board/:board', element: <BoardPage /> },
      { path: '/board/:board/:slug', element: <ThreadPage /> },
      { path: '/groups', element: <GroupsPage /> },
      { path: '/groups/:name', element: <GroupPage /> },
      { path: '/groups/:name/:channel', element: <GroupPage /> },
      { path: '/explore', element: <Navigate to="/groups" replace /> },
      { path: '/profile/:name', element: <ProfilePage /> },
      { path: '/watch/:name', element: <ProfileRedirect /> },
      { path: '/about-me/:name', element: <ProfileRedirect /> },
      { path: '/inbox', element: <InboxPage /> },
      { path: '/anon/:id', element: <AnonChatPage /> },
      { path: '/notifications', element: <NotificationsPage /> },
      { path: '/dms', element: <DmsPage /> },
      { path: '/dms/:name', element: <DmsPage /> },
      { path: '/settings', element: <SettingsPage /> },
      { path: '/watched', element: <WatchedPage /> },
      { path: '*', element: <NotFoundPage /> }
    ]
  }
])
