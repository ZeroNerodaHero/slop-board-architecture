import { type ImgHTMLAttributes, type ReactNode, useState } from 'react';

import { onAccountLeft } from '@/infra/atoms/auth-atoms';
import { usePictureBack } from '@/infra/lost-pictures';

interface Loss {
  src: string;
  asked: string;
  waits: boolean;
  back: boolean;
  round: number;
}

const refused = new Set<string>();
onAccountLeft(() => refused.clear());

function Waiting({ src, back }: { src: string; back: () => void }) {
  usePictureBack(src, back, () => refused.add(src), true);
  return null;
}

export function usePlainPicture(src: string | null) {
  const [loss, setLoss] = useState<Loss | null>(null);
  const own = loss !== null && loss.src === src ? loss : null;
  const round = loss?.round ?? 0;
  return {
    round,
    lost: own !== null && !own.back,
    back: own !== null && own.back,
    onLost: (img: HTMLImageElement) => {
      if (!src) return;
      const asked = (img.srcset && img.currentSrc.replace(window.location.origin, '')) || src;
      setLoss({ src, asked, waits: !refused.has(asked), back: false, round });
    },
    waiting: own && own.waits && !own.back && <Waiting src={own.asked} back={() => setLoss({ ...own, back: true, round: round + 1 })} />
  };
}

interface PlainPictureProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'onError'> {
  src: string;
  instead?: ReactNode;
}

export function PlainPicture({ src, instead, loading, decoding, ...rest }: PlainPictureProps) {
  const { round, lost, back, onLost, waiting } = usePlainPicture(src);
  return (
    <>
      {lost && instead ? (
        instead
      ) : (
        <img alt="" {...rest} key={round} src={src} loading={back ? 'eager' : loading} decoding={back ? 'sync' : decoding} onError={(e) => onLost(e.currentTarget)} />
      )}
      {waiting}
    </>
  );
}
