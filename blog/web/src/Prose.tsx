import { useEffect, useRef } from 'react';

import { paintCode } from './highlight';

export function Prose({ html }: { html: string }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (ref.current) paintCode(ref.current);
  }, [html]);
  return <article ref={ref} className="prose" dangerouslySetInnerHTML={{ __html: html }} />;
}