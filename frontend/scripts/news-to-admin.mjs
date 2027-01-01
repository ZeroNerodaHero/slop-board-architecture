import { cpSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SHARED = [
  'app/home/gallery-boxes.ts',
  'app/home/news-gallery.tsx',
  'app/home/news-text.tsx',
  'infra/about-letters.ts',
  'infra/font-arrivals.ts',
  'infra/markdown.ts',
  'infra/signed-fonts.ts',
  'shared-components/RemovedTile.tsx',
  'shared-components/about/HtmlView.tsx',
  'shared-components/about/cut-words.ts',
  'shared-components/about/directions.ts',
  'shared-components/about/cheap-drawing.ts',
  'shared-components/about/drawing-cost.ts',
  'shared-components/about/room.tsx',
  'shared-components/about/sign-font.ts',
  'shared-components/about/size-boxes.ts',
  'shared-components/direction-marks.ts',
  'shared-components/few-turns.ts',
  'shared-components/removed-face.webp',
  'shared-components/short-pieces.ts',
  'shared-components/text-bound.ts'
];

export const here = (file) => fileURLToPath(new URL(`../src/${file}`, import.meta.url));
export const there = (file) => fileURLToPath(new URL(`../../admin/web/src/site/${file}`, import.meta.url));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const file of SHARED) {
    mkdirSync(dirname(there(file)), { recursive: true });
    cpSync(here(file), there(file));
  }
}
