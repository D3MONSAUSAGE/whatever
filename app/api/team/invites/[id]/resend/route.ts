import { ROLE_FORBIDDEN, requireAdmin, requireRole } from "@/lib/server/auth";
import { isUuid } from "@/lib/server/crypto";
import { enforceLimit, fail, json } from "@/lib/server/http";
import { withLocalizedErrors } from "@/lib/server/locale";
import { INVITES_PER_HOUR, loadOpenInvite, rotateInvite, sendInviteEmail } from "@/lib/server/team";
import { ROLE_GROUPS, canManageRole, isInvitableRole } from "@/lib/team-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** PAN-48. New link (old one stops working), fresh 7-day expiry, email sent again -> { invite, emailSent, inviteUrl }. */
export const POST = withLocalizedErrors(async function POST(req: Request, { params }: Ctx) {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const roleDenied = requireRole(admin, ROLE_GROUPS.settings);
  if (roleDenied) return roleDenied;
  const { id } = await params;
  if (!isUuid(id)) return fail("That invite couldn't be found.", 404);
  const row = await loadOpenInvite(admin.accountId, id);
  if (row && "error" in row) return fail(row.error, row.status);
  if (!row) return fail("That invite couldn't be found.", 404);
  if (!isInvitableRole(row.role) || !canManageRole(admin.role, row.role)) return fail(ROLE_FORBIDDEN, 403);
  const limited = await enforceLimit(`team-invite:${admin.accountId}`, 3600, INVITES_PER_HOUR, "Too many invites. Wait an hour, then try again.");
  if (limited) return limited;
  const rotated = await rotateInvite(row);
  if ("error" in rotated) return fail(rotated.error, rotated.status);
  const sent = await sendInviteEmail(req, admin, rotated.invite, rotated.rawToken);
  return json({ invite: rotated.invite, emailSent: sent.emailSent, inviteUrl: sent.url });
});
