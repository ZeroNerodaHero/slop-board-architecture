import { useLayoutEffect, useRef, useState } from 'react';

import { paintCode } from './highlight';
import { groupImages, rowOf } from './images';
import { Lightbox, type LightboxState } from './Lightbox';

export function Prose({ html }: { html: string }) {
  const ref = useRef<HTMLElement>(null);
  const [view, setView] = useState<LightboxState | null>(null);

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    paintCode(root);
    groupImages(root);
    for (const img of root.querySelectorAll('img')) {
      img.classList.add('blog-image');
      img.tabIndex = 0;
      img.setAttribute('role', 'button');
      img.setAttribute('aria-label', img.alt ? 'enlarge ' + img.alt : 'enlarge image');
    }
  }, [html]);

  const openFrom = (target: EventTarget) => {
    if (!(target instanceof HTMLImageElement) || !ref.current?.contains(target)) return false;
    const row = rowOf(target);
    const at = Math.max(0, row.indexOf(target));
    setView({ images: row.map((img) => ({ src: img.getAttribute('src') ?? '', alt: img.alt })), at });
    return true;
  };

  return (
    <>
      <article
        ref={ref}
        className="prose"
        onClick={(e) => {
          if (openFrom(e.target)) e.preventDefault();
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          if (openFrom(e.target)) e.preventDefault();
        }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {view && <Lightbox state={view} onClose={() => setView(null)} />}
    </>
  );
}
