document.documentElement.dataset.theme = 'dark';
try {
  if (localStorage.getItem('blog-theme') === 'paper') document.documentElement.dataset.theme = 'paper';
} catch {}
