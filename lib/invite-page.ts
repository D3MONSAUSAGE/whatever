/**
 * PAN-48 Phase 2: what the /invite/[token] page shows, from the public preview and the browser session. Pure, so the
 * states are unit tested without a browser.
 */
import type { InvitableRole } from "@/lib/team-roles";

export type InvitePreviewBody = { valid: boolean; expired: boolean; accountName: string | null; role: InvitableRole | null; emailHint: string | null };
export type InviteViewState = "loading" | "invalid" | "expired" | "signedOut" | "ready" | "mismatch";

/**
 * - Unknown, used or revoked invite -> invalid; past its 7 days -> expired.
 * - Valid and nobody signed in -> signedOut (Sign in / Create account, both come back here).
 * - Valid and signed in -> ready, unless the masked email clearly can't be theirs (first letter or domain differ),
 *   which shows the mismatch state up front. The server still decides (403 team_invite_email_mismatch).
 */
export function invitePreviewState(preview: InvitePreviewBody | null, session: { email: string } | null | undefined): InviteViewState {
  if (!preview || session === undefined) return "loading";
  if (preview.expired) return "expired";
  if (!preview.valid) return "invalid";
  if (!session) return "signedOut";
  if (preview.emailHint && session.email && !normalizeHint(session.email, preview.emailHint)) return "mismatch";
  return "ready";
}

/** Where sign-in / sign-up / confirmation come back to (accepted by safeDashboardNext and safeAuthNext). */
export function inviteNextPath(token: string): string {
  return `/invite/${token}`;
}

/**
 * Does `email` fit a masked hint like "j***@example.com" (lib/team-roles.ts emailHint)? Same first character and the
 * same domain, case-insensitive. Only a UI hint: the server compares the full address.
 */
export function normalizeHint(email: string, hint: string): boolean {
  const at = email.lastIndexOf("@");
  const hintAt = hint.lastIndexOf("@");
  if (at <= 0 || hintAt <= 0) return true;
  return email[0].toLowerCase() === hint[0].toLowerCase() && email.slice(at).toLowerCase() === hint.slice(hintAt).toLowerCase();
}
