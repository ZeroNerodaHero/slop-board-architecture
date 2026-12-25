import type { AnchorHTMLAttributes } from 'react';
import { Link } from 'react-router-dom';

export function SiteLink({ href, ...rest }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { href: string }) {
  return <Link {...rest} to={href} />;
}
