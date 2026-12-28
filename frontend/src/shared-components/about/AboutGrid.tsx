import { type CSSProperties, type HTMLAttributes, type ReactNode, type Ref, useLayoutEffect, useState } from 'react';

import { type AboutBlock, gapFor } from '@/infra/about-blocks';
import { SLOW_CONTAINER_UNIT } from '@/infra/container-unit';
import { cn } from '@/utils/cn';

export { gapFor };

export const PHONE_AT = 560;

export function cellSize(cols: number, width?: number): string {
  return `calc((${width ? `${width}px` : '100cqw'} - ${(cols - 1) * gapFor(cols)}px) / ${cols})`;
}

export function useWidth(el: HTMLElement | null): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    const check = () => setWidth(el.getBoundingClientRect().width);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return width;
}

export function useLocalWidth(el: HTMLElement | null): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    const check = () => setWidth(el.clientWidth);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return width;
}

export function cellStyle(b: AboutBlock): CSSProperties {
  return { gridColumn: `${b.col} / span ${b.w}`, gridRow: `${b.row} / span ${b.h}` };
}

export function GridFrame({
  rows,
  cols,
  width,
  fixed = false,
  children,
  className,
  gridRef,
  ...rest
}: {
  rows: number;
  cols: number;
  width?: number;
  fixed?: boolean;
  children: ReactNode;
  className?: string;
  gridRef?: Ref<HTMLDivElement>;
} & Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'className'>) {
  const cell = cellSize(cols, SLOW_CONTAINER_UNIT ? width : undefined);
  return (
    <div className="[container-type:inline-size]">
      <div
        ref={gridRef}
        {...rest}
        style={{
          gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${Math.max(1, rows)}, ${fixed ? cell : `minmax(${cell}, auto)`})`,
          gap: gapFor(cols)
        }}
        className={cn('grid', className)}
      >
        {children}
      </div>
    </div>
  );
}
