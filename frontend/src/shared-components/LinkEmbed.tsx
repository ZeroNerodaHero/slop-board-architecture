import { RiCloseLine, RiGlobalLine } from '@remixicon/react';
import { useAtomValue } from 'jotai';

import { showEmbedsAtom } from '@/infra/atoms/settings-atoms';
import { codeFree } from '@/infra/code-text';
import { embedImageSrc, firstLink, type LinkEmbed as Embed } from '@/infra/link-embed';
import { embedOf } from '@/shared-components/ChatEmbeds';
import { ExternalLink, siteOf } from '@/shared-components/ExternalLink';
import { TALK_FROM } from '@/shared-components/LinkedText';
import { MediaBox } from '@/shared-components/MediaBox';
import { SiteAddress } from '@/shared-components/SiteAddress';
import { Tooltip } from '@/shared-components/Tooltip';
import { signPieces } from '@/shared-components/direction-marks';
import { cn } from '@/utils/cn';

const HIDE_BUTTON =
  'flex h-6 w-6 shrink-0 items-center justify-center rounded-control border border-primaryStroke bg-backgroundSecondary text-textTertiary transition-colors duration-100 hover:border-primaryBlue hover:text-textPrimary focus-visible:outline focus-visible:outline-1 focus-visible:outline-primaryBlue max-md:h-9 max-md:w-9';

function playsInline(text: string): boolean {
  const link = firstLink(text);
  return link !== null && embedOf(link) !== null;
}

const CARD = 'group/embed relative mt-1 block w-[360px] max-w-full overflow-hidden rounded-card border border-secondaryStroke bg-backgroundSecondary text-left';

const EDGE = 'px-[min(0.625rem,10px)]';

const CHIP = 'flex w-[clamp(30px,calc(100%-86px),64px)] max-w-max flex-[1_1_0%] items-center gap-1 rounded-control border border-primaryStroke bg-background px-1.5 py-0.5 text-[11px] leading-tight text-textSecondary';

const HIDE_SPOT =
  'absolute right-1.5 top-1.5 opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover/embed:opacity-100 [@media(hover:none)]:opacity-100';

export function LinkEmbed({ embed, text, onHide }: { embed: Embed | null | undefined; text: string; onHide?: () => void }) {
  const on = useAtomValue(showEmbedsAtom);
  const outside = codeFree(text);
  if (!on || !embed || playsInline(outside) || (outside !== text && firstLink(outside) === null)) return null;
  return <LinkCard embed={embed} from={TALK_FROM} onHide={onHide} />;
}

export function LinkCard({ embed, from, className, onHide }: { embed: Embed; from: string; className?: string; onHide?: () => void }) {
  const { url, site, title, image } = embed;
  const picture = image ?? null;
  if (!title && !picture) return null;
  const domain = siteOf(url);
  const besideHide = !!onHide && !picture;
  return (
    <span data-link-embed={domain} className={cn(CARD, className)}>
      <ExternalLink
        href={url}
        from={from}
        data-embed-link=""
        className="block text-left focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primaryBlue"
      >
        {picture ? (
          <span data-embed-image={picture.id} className="relative block aspect-video w-full overflow-hidden bg-backgroundTertiary">
            <MediaBox src={embedImageSrc(picture)} draggable={false} className="absolute inset-0" />
            {title && (
              <span className="absolute inset-x-0 bottom-0 flex min-h-12 items-end bg-gradient-to-t from-black/75 to-transparent p-2.5">
                <span data-embed-title="" className="line-clamp-2 text-[13px] font-semibold leading-snug text-white [overflow-wrap:anywhere]">
                  {signPieces(title)}
                </span>
              </span>
            )}
          </span>
        ) : (
          <span
            data-embed-title=""
            className={cn('line-clamp-2 pt-2 text-[13px] font-semibold leading-snug text-textPrimary [overflow-wrap:anywhere]', EDGE, besideHide && 'pr-9 max-md:pr-12')}
          >
            {signPieces(title ?? '')}
          </span>
        )}
        <span className={cn('flex items-center justify-between gap-[min(0.5rem,8px)] py-2', EDGE, besideHide && 'max-md:pr-12')}>
          <span data-embed-site="" className={CHIP}>
            <RiGlobalLine aria-hidden size={12} className="shrink-0" />
            <span className="truncate">{site || domain}</span>
          </span>
          <span data-embed-domain="" className="flex min-w-0">
            <SiteAddress site={domain} className="h-[1.25em] text-[11px] leading-tight text-textTertiary" />
          </span>
        </span>
      </ExternalLink>
      {onHide && (
        <span className={HIDE_SPOT}>
          <Tooltip content="hide embed">
            <button type="button" aria-label="hide embed" data-embed-hide="" onClick={onHide} className={HIDE_BUTTON}>
              <RiCloseLine aria-hidden size={14} />
            </button>
          </Tooltip>
        </span>
      )}
    </span>
  );
}
