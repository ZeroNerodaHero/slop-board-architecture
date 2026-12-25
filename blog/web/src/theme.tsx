import { RiMoonLine, RiSunLine } from '@remixicon/react';
import { useState } from 'react';

import { readSaved, save } from './saved';
import { buttonClass, Tooltip } from './ui';

const KEY = 'blog-theme';

export function applySavedTheme() {
  document.documentElement.dataset.theme = readSaved(KEY) === 'paper' ? 'paper' : 'dark';
}

export function ThemeToggle() {
  const [paper, setPaper] = useState(() => document.documentElement.dataset.theme === 'paper');
  const flip = () => {
    const next = !paper;
    setPaper(next);
    document.documentElement.dataset.theme = next ? 'paper' : 'dark';
    save(KEY, next ? 'paper' : 'dark');
  };
  const label = paper ? 'dark theme' : 'paper theme';
  return (
    <Tooltip content={label}>
      <button id="blog-theme" type="button" aria-label={label} onClick={flip} className={buttonClass('h-9 w-9 max-md:h-11 max-md:w-11')}>
        {paper ? <RiMoonLine aria-hidden size={16} /> : <RiSunLine aria-hidden size={16} />}
      </button>
    </Tooltip>
  );
}
