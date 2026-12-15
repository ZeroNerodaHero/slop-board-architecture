import {
  RiBarChart2Line,
  RiChat1Line,
  RiGroupLine,
  RiMicLine,
  RiNotification3Line,
  RiPaletteLine,
  type RemixiconComponentType,
  RiShieldKeyholeLine,
  RiSideBarLine,
  RiToolsLine,
  RiUserLine
} from '@remixicon/react';

import type { UserTab } from '@/infra/atoms/user-modal-atoms';

export const TAB_ICONS: Record<UserTab, RemixiconComponentType> = {
  profile: RiUserLine,
  stats: RiBarChart2Line,
  groups: RiGroupLine,
  security: RiShieldKeyholeLine,
  notifications: RiNotification3Line,
  appearance: RiPaletteLine,
  chat: RiChat1Line,
  voice: RiMicLine,
  sidebar: RiSideBarLine,
  advanced: RiToolsLine
};
