import { useAtomValue } from 'jotai';
import { type CSSProperties, useRef } from 'react';

import { paletteAtom } from '@/infra/atoms/settings-atoms';
import type { Mascot as MascotKind } from '@/infra/mascot';
import { isDark } from '@/infra/theme';
import { colorOf } from '@/shared-components/GeneratedAvatar';
import { type ArtNode, MOOD_ART, MOOD_BODY } from '@/shared-components/mood-art';
import { useUnseen } from '@/shared-components/useUnseen';
import { cn } from '@/utils/cn';

const OUTLINE = '#241631';
const BODY: readonly [string, string][] = [
  [OUTLINE, MOOD_BODY.outline],
  ['#ffdbba', MOOD_BODY.skin],
  ['var(--u)', MOOD_BODY.hair],
  ['#fafafa', MOOD_BODY.white],
  ['#c8143a', MOOD_BODY.bow],
  [`color-mix(in srgb, var(--u) 70%, ${OUTLINE})`, MOOD_BODY.clothes]
];

export function useMascotColor(name: string): string {
  const palette = useAtomValue(paletteAtom);
  return colorOf(name, isDark(palette.background) ? 0.7 : 0.55);
}

function Art({ nodes }: { nodes: readonly ArtNode[] }) {
  return nodes.map((node, i) =>
    'k' in node ? (
      <g key={i} className={node.c} transform={node.t}>
        <Art nodes={node.k} />
      </g>
    ) : (
      <path key={i} style={{ fill: node[0] }} d={node[1]} />
    )
  );
}

export function Mascot({ kind, color, size = 64, still = false, className }: { kind: MascotKind; color: string; size?: number | string; still?: boolean; className?: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const off = useUnseen(ref, !still);
  const art = MOOD_ART[kind];
  return (
    <svg
      ref={ref}
      viewBox="-8 -24 288 288"
      shapeRendering="crispEdges"
      aria-hidden
      data-mascot={kind}
      data-off={off || undefined}
      className={cn('mood shrink-0', `mood-${kind}`, still && 'still', className)}
      style={{ '--u': color, width: size, height: size } as CSSProperties}
    >
      <g className="body">
        {BODY.map(([fill, d]) => (
          <path key={fill} style={{ fill }} d={d} />
        ))}
        <Art nodes={art.face} />
      </g>
      <g className="fx">
        <Art nodes={art.fx} />
      </g>
    </svg>
  );
}
