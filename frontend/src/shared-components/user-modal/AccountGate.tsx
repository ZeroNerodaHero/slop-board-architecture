import { openAuthDialog } from '@/infra/atoms/auth-atoms';
import { Button } from '@/shared-components/Button';
import { BUTTON } from '@/shared-components/user-modal/parts';
import { TAB_ICONS } from '@/shared-components/user-modal/tab-icons';
import { cn } from '@/utils/cn';

export type GatedTab = 'stats' | 'groups' | 'security' | 'notifications';

export function AccountGate({ tab }: { tab: GatedTab }) {
  const Icon = TAB_ICONS[tab];
  return (
    <div id="account-gate" data-tab={tab} className="flex min-h-0 flex-1 flex-col items-center justify-center py-8 text-center">
      <Icon aria-hidden size={48} className="shrink-0 text-textTertiary" />
      <p id="account-gate-line" className="mt-4 text-textSecondary">
        to access {tab}, make an account
      </p>
      <Button id="account-gate-auth" variant="primary" className={cn('mt-4', BUTTON)} onClick={() => openAuthDialog('login')}>
        log in or sign up
      </Button>
    </div>
  );
}
