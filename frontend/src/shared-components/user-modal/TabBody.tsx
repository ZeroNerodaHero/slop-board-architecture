import { Suspense } from 'react';

import type { UserTab } from '@/infra/atoms/user-modal-atoms';
import { lazyPart } from '@/shared-components/lazy-part';
import { AdvancedTab } from '@/shared-components/user-modal/AdvancedTab';
import { AppearanceTab } from '@/shared-components/user-modal/AppearanceTab';
import { ChatTab } from '@/shared-components/user-modal/ChatTab';
import { GroupsTab } from '@/shared-components/user-modal/GroupsTab';
import { NotificationsTab } from '@/shared-components/user-modal/NotificationsTab';
import { ProfileTab } from '@/shared-components/user-modal/ProfileTab';
import { SecurityTab } from '@/shared-components/user-modal/SecurityTab';
import { SidebarTab } from '@/shared-components/user-modal/SidebarTab';
const VoiceTab = lazyPart(() => import('@/shared-components/user-modal/VoiceTab').then((m) => ({ default: m.VoiceTab })));

export function TabBody({ tab }: { tab: UserTab }) {
  return (
    <div data-slim className="contents">
      {tab === 'profile' && <ProfileTab />}
      {tab === 'groups' && <GroupsTab />}
      {tab === 'security' && <SecurityTab />}
      {tab === 'notifications' && <NotificationsTab />}
      {tab === 'appearance' && <AppearanceTab />}
      {tab === 'chat' && <ChatTab />}
      {tab === 'voice' && (
        <Suspense fallback={null}>
          <VoiceTab />
        </Suspense>
      )}
      {tab === 'sidebar' && <SidebarTab />}
      {tab === 'advanced' && <AdvancedTab />}
    </div>
  );
}
