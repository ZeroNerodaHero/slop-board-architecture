import type { ReactNode, Ref } from 'react';

import { HEAD_LINE, POST_BOX, POST_TITLE, POST_TITLE_SMALL } from '@/app/home/bulletin-parts';
import { signPieces } from '@/shared-components/direction-marks';
import type { Room } from '@/shared-components/preview-size';
import { Tooltip, type TooltipAt } from '@/shared-components/Tooltip';
import { cn } from '@/utils/cn';

export function PreviewHead({ children }: { children: ReactNode }) {
  return (
    <span data-part="head" className={HEAD_LINE}>
      {children}
    </span>
  );
}

export function PreviewTitle({ children }: { children: string }) {
  return (
    <span data-part="title" className={cn(POST_TITLE, POST_TITLE_SMALL)}>
      {signPieces(children)}
    </span>
  );
}

export function PreviewBox({ ref, room, menu = false, children }: { ref?: Ref<HTMLSpanElement>; room: Room; menu?: boolean; children: ReactNode }) {
  return (
    <span ref={ref} data-preview="" data-line-menu={menu ? '' : undefined} className={cn(POST_BOX, 'text-xs font-normal')} style={room}>
      {children}
    </span>
  );
}

interface Props {
  content: false | ((row: HTMLElement) => ReactNode);
  sides: TooltipAt[];
  reach?: string;
  open?: boolean;
  onHide?: () => void;
  children: ReactNode;
}

export function PreviewCard({ children, ...tip }: Props) {
  return (
    <Tooltip {...tip} alone className="whitespace-normal border-0 p-0">
      {children}
    </Tooltip>
  );
}
