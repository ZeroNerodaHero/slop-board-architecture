try {
  window.__bootMe = fetch('/api/me', { cache: 'no-store' });
  window.__bootMe.catch(function () {});
} catch {}
