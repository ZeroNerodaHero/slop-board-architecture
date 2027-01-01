import { type ImgHTMLAttributes, type ReactNode, useRef, useState } from 'react';

import { onAccountLeft } from '@/infra/atoms/auth-atoms';
import { usePictureBack } from '@/infra/lost-pictures';
import type { PictureSize } from '@/infra/picture-size';
import { useBox, useSmallCopy } from '@/infra/small-copy';
import type { Shape } from '@/infra/thumb';

interface Loss {
  src: string;
  asked: string;
  waits: boolean;
  back: boolean;
  round: number;
  img: HTMLImageElement;
  shape?: number;
}

function shapeOf(img: HTMLImageElement): number | undefined {
  const { width, height } = img.getBoundingClientRect();
  return width > 0 && height > 0 ? width / height : undefined;
}

const refused = new Set<string>();
onAccountLeft(() => refused.clear());

function Waiting({ src, back, forAnyone }: { src: string; back: () => void; forAnyone: boolean }) {
  usePictureBack(src, back, () => refused.add(src), forAnyone);
  return null;
}

export function usePlainPicture(src: string | null, { forAnyone = true, keepsShape = false } = {}) {
  const [loss, setLoss] = useState<Loss | null>(null);
  const own = loss !== null && loss.src === src ? loss : null;
  const round = loss?.round ?? 0;
  return {
    round,
    lost: own !== null && !own.back,
    back: own !== null && own.back,
    shape: own?.shape,
    onLost: (img: HTMLImageElement) => {
      if (!src) return;
      const asked = (img.srcset && img.currentSrc.replace(window.location.origin, '')) || src;
      setLoss({ src, asked, waits: !refused.has(asked), back: false, round, img });
    },
    waiting: own && own.waits && !own.back && (
      <Waiting src={own.asked} forAnyone={forAnyone} back={() => setLoss({ ...own, back: true, round: round + 1, shape: keepsShape ? shapeOf(own.img) : undefined })} />
    )
  };
}

const OUT_OF_SIGHT = { objectPosition: '-9999px 0' };

interface PlainPictureProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'onError'> {
  src: string;
  instead?: ReactNode;
  forAnyone?: boolean;
  keepsShape?: boolean;
  box?: PictureSize | 'own';
  hint?: Shape;
}

export function PlainPicture({ src, instead, forAnyone, keepsShape, box, hint, loading, decoding, style, ...rest }: PlainPictureProps) {
  const drawn = useRef<HTMLImageElement>(null);
  const measured = useBox(drawn, box === 'own');
  const copy = useSmallCopy(src, box === 'own' ? measured : box, null, false, hint);
  const { round, lost, back, shape, onLost, waiting } = usePlainPicture(copy.src ?? src, { forAnyone, keepsShape });
  return (
    <>
      {lost && instead ? (
        instead
      ) : (
        <img
          alt=""
          {...rest}
          key={round}
          ref={drawn}
          src={copy.src ?? copy.asking ?? undefined}
          loading={back ? 'eager' : loading}
          decoding={back ? 'sync' : decoding}
          style={{ ...style, ...(keepsShape && Array.isArray(hint) && { aspectRatio: `auto ${hint[0]} / ${hint[1]}` }), ...(shape && { aspectRatio: shape }), ...(!copy.src && OUT_OF_SIGHT) }}
          onError={(e) => {
            if (copy.src && !copy.lost()) onLost(e.currentTarget);
          }}
        />
      )}
      {waiting}
    </>
  );
}
