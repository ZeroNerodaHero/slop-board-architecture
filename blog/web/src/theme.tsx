import { useEffect, useState } from 'react';

const KEY = 'blog-theme';

export function ThemeToggle() {
  const [paper, setPaper] = useState(false);
  useEffect(() => {
    const saved = localStorage.getItem(KEY);
    const p = saved === 'paper';
    setPaper(p);
    document.documentElement.dataset.theme = p ? 'paper' : 'dark';
  }, []);
  const flip = () => {
    const next = !paper;
    setPaper(next);
    document.documentElement.dataset.theme = next ? 'paper' : 'dark';
    localStorage.setItem(KEY, next ? 'paper' : 'dark');
  };
  return (
    <button
      type="button"
      onClick={flip}
      className="rounded-control border border-primaryStroke px-3 py-1.5 text-xs font-semibold text-textSecondary hover:bg-backgroundTertiary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primaryBlue"
    >
      {paper ? 'dark' : 'paper'}
    </button>
  );
}