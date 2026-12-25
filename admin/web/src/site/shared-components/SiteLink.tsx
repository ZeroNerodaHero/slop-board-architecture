import type { AnchorHTMLAttributes } from 'react';

import { MAIN_SITE } from '../../api';

export function SiteLink({ href, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return <a {...rest} href={MAIN_SITE + href} target="_blank" rel="noopener noreferrer" />;
}
