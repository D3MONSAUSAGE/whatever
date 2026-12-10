import { clientIp, enforceLimit, fail, json } from "@/lib/server/http";
import { withLocalizedErrors } from "@/lib/server/locale";
import { previewInvite } from "@/lib/server/team";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PAN-48. Public (no sign-in): ?token=<raw invite token> -> { valid, expired, accountName, role, emailHint }.
 * Never returns ids or the full email. Unknown, used and revoked tokens all look the same ({ valid: false }).
 */
export const GET = withLocalizedErrors(async function GET(req: Request) {
  const limited = await enforceLimit(`team-invite-preview:${clientIp(req)}`, 900, 60, "Too many attempts. Wait 15 minutes, then try again.");
  if (limited) return limited;
  const token = new URL(req.url).searchParams.get("token") ?? "";
  const preview = await previewInvite(token.trim());
  if ("error" in preview) return fail(preview.error, preview.status);
  return json(preview);
});
