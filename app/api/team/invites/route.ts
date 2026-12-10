import { requireAdmin, requireRole } from "@/lib/server/auth";
import { enforceLimit, fail, json, readJson } from "@/lib/server/http";
import { withLocalizedErrors } from "@/lib/server/locale";
import { INVITES_PER_HOUR, createInvite, isEmail, sendInviteEmail } from "@/lib/server/team";
import { ROLE_GROUPS, canManageRole, isInvitableRole } from "@/lib/team-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PAN-48. { email, role: "admin" | "editor" | "presenter" } -> 201 { invite, emailSent, inviteUrl }.
 * owner may invite admin/editor/presenter; admin may invite editor/presenter. 7-day link, emailed EN/ES.
 */
export const POST = withLocalizedErrors(async function POST(req: Request) {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const roleDenied = requireRole(admin, ROLE_GROUPS.settings);
  if (roleDenied) return roleDenied;
  const body = await readJson(req);
  if (!isEmail(body.email)) return fail("Enter a valid email address.", 400);
  if (!isInvitableRole(body.role)) return fail("Choose admin, editor or presenter.", 400);
  if (!canManageRole(admin.role, body.role)) return fail("You can't give that role.", 403);
  const limited = await enforceLimit(`team-invite:${admin.accountId}`, 3600, INVITES_PER_HOUR, "Too many invites. Wait an hour, then try again.");
  if (limited) return limited;

  const created = await createInvite(admin, body.email, body.role);
  if ("error" in created) return fail(created.error, created.status);
  const sent = await sendInviteEmail(req, admin, created.invite, created.rawToken);
  return json({ invite: created.invite, emailSent: sent.emailSent, inviteUrl: sent.url }, 201);
});
