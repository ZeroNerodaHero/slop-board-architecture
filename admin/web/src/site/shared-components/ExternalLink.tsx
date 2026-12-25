import type { AnchorHTMLAttributes } from 'react';

export function ExternalLink({ from: _from, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; from?: string }) {
  return <a {...rest} target="_blank" rel="noopener noreferrer nofollow" />;
}
