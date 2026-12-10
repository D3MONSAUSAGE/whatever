import { requireUser } from "@/lib/server/auth";
import { enforceLimit, fail, json, readJson } from "@/lib/server/http";
import { withLocalizedErrors } from "@/lib/server/locale";
import { acceptInvite } from "@/lib/server/team";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PAN-48. Signed-in user accepts { token } -> { accountId, accountName, role }.
 * Uses the session only (no account lookup), so a brand-new teammate never gets an empty business of their own.
 * The invite's email must match the signed-in email. Re-accepting an already accepted link returns the same answer.
 * Clients then send X-Account-Id: <accountId> to act on that business.
 */
export const POST = withLocalizedErrors(async function POST(req: Request) {
  const user = await requireUser(req);
  if (user instanceof Response) return user;
  const limited = await enforceLimit(`team-invite-accept:${user.userId}`, 900, 20, "Too many attempts. Wait 15 minutes, then try again.");
  if (limited) return limited;
  const body = await readJson(req);
  const token = typeof body.token === "string" ? body.token.trim() : "";
  if (!token) return fail("This invite link isn't valid.", 404);
  const accepted = await acceptInvite(user, token);
  if ("error" in accepted) return fail(accepted.error, accepted.status);
  return json(accepted);
});
