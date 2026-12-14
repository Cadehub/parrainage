export const SITE_LAUNCH_AT = Date.parse('2026-12-15T00:00:00+01:00');

export function isSiteOpen(now = Date.now()): boolean {
  return now >= SITE_LAUNCH_AT;
}
