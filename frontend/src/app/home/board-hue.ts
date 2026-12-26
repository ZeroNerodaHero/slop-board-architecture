import type { CSSProperties } from 'react'

export function boardHue(hue: number): CSSProperties {
  return {
    '--board-fill': `light-dark(hsl(${hue} 55% 88%), hsl(${hue} 33% 18%))`,
    '--board-ink': `light-dark(hsl(${hue} 60% 28%), hsl(${hue} 66% 65%))`,
    '--board-quiet': `light-dark(hsl(${hue} 60% 28% / 0.78), hsl(${hue} 66% 65% / 0.78))`,
    '--board-picture': `light-dark(hsl(${hue} 45% 70%), hsl(${hue} 40% 32%))`,
    '--board-row': `light-dark(hsl(${hue} 55% 88% / 0.6), hsl(${hue} 33% 18% / 0.55))`,
    '--board-veil': `light-dark(hsl(${hue} 55% 88% / 0.72), hsl(${hue} 33% 18% / 0.72))`
  } as CSSProperties
}
