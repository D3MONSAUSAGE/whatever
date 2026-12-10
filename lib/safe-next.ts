/** Only same-site dashboard paths, including a query such as ?screen=, or a team invite link (PAN-48 Phase 2). */
export function safeDashboardNext(raw: string) {
  if (/^\/dashboard(\/[A-Za-z0-9/_-]*)?(\?[^#]*)?$/.test(raw)) return raw;
  return isInvitePath(raw) ? raw : "/dashboard";
}

/** /invite/<token>: the token is base64url (lib/server/crypto.ts randomToken), never a slash, dot or query. */
export function isInvitePath(raw: string): boolean {
  return /^\/invite\/[A-Za-z0-9_-]{16,200}$/.test(raw);
}
