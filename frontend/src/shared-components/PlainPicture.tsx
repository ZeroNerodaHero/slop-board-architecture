import { type ImgHTMLAttributes, type ReactNode, useState } from 'react';

import { onAccountLeft } from '@/infra/atoms/auth-atoms';
import { usePictureBack } from '@/infra/lost-pictures';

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

interface PlainPictureProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'onError'> {
  src: string;
  instead?: ReactNode;
  forAnyone?: boolean;
  keepsShape?: boolean;
}

export function PlainPicture({ src, instead, forAnyone, keepsShape, loading, decoding, style, ...rest }: PlainPictureProps) {
  const { round, lost, back, shape, onLost, waiting } = usePlainPicture(src, { forAnyone, keepsShape });
  return (
    <>
      {lost && instead ? (
        instead
      ) : (
        <img
          alt=""
          {...rest}
          key={round}
          src={src}
          loading={back ? 'eager' : loading}
          decoding={back ? 'sync' : decoding}
          style={shape ? { ...style, aspectRatio: shape } : style}
          onError={(e) => onLost(e.currentTarget)}
        />
      )}
      {waiting}
    </>
  );
}
