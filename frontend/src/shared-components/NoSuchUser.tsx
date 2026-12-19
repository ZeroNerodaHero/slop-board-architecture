import { RiUserUnfollowLine } from '@remixicon/react';
import { Link } from 'react-router-dom';

import { buttonClassName } from '@/shared-components/Button';

export function NoSuchUser({ id, onHome }: { id: string; onHome?: () => void }) {
  return (
    <div id={id} data-no-such-user="" className="flex flex-col items-center gap-3 py-16 text-center">
      <RiUserUnfollowLine aria-hidden size={40} className="text-textTertiary" />
      <p className="text-sm text-textSecondary">no such user</p>
      <Link id={`${id}-home`} to="/" onClick={onHome} draggable={false} className={buttonClassName('secondary', undefined, 'sm')}>
        go home
      </Link>
    </div>
  );
}
