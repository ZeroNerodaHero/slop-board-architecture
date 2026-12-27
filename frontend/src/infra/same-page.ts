export const isAt = (pathname: string): boolean => window.location.pathname === pathname;

export function samePage(): () => boolean {
  const at = window.location.pathname;
  return () => isAt(at);
}
