import { cn } from '@/utils/cn';

const LINE = 'flex min-h-[1lh] min-w-0 flex-wrap content-start overflow-hidden whitespace-nowrap supports-[overflow:clip]:overflow-clip';

const CUT = "pointer-events-none flex h-full w-0 min-w-0 shrink-0 grow overflow-hidden before:shrink-0 before:content-['…']";

const END =
  'flex min-w-0 flex-1 justify-end overflow-hidden [-webkit-mask-image:linear-gradient(to_right,transparent,black_6px)] [mask-image:linear-gradient(to_right,transparent,black_6px)] before:shrink-0 before:content-[attr(data-site-end)]';

export function SiteAddress({ site, className }: { site: string; className: string }) {
  return (
    <span data-site-address="" className={cn(LINE, className)}>
      <span aria-hidden data-site-cut="" className={CUT}>
        <span data-site-end={site} className={END} />
      </span>
      <span className="shrink-0">{site}</span>
    </span>
  );
}
