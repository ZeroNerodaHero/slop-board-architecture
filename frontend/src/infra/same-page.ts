export function samePage(): () => boolean {
  const at = window.location.pathname;
  return () => window.location.pathname === at;
}
