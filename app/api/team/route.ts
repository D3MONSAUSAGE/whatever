import { requireAdmin, requireRole } from "@/lib/server/auth";
import { fail, json } from "@/lib/server/http";
import { withLocalizedErrors } from "@/lib/server/locale";
import { loadMembers, loadPendingInvites } from "@/lib/server/team";
import { ROLE_GROUPS, assignableRoles, permissionsForRole } from "@/lib/team-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * PAN-48. Team of the current business (X-Account-Id or the primary one).
 * { role, canManageTeam, assignableRoles, members: [{userId, email, role, createdAt, isSelf}],
 *   invites: [{id, email, role, expiresAt, createdAt, expired}] }.
 * Every member can see who is on the team; only owner/admin get the pending invites (others get []).
 */
export const GET = withLocalizedErrors(async function GET(req: Request) {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const roleDenied = requireRole(admin, ROLE_GROUPS.all);
  if (roleDenied) return roleDenied;
  const canManageTeam = permissionsForRole(admin.role).canManageTeam;
  const [members, invites] = await Promise.all([
    loadMembers(admin),
    canManageTeam ? loadPendingInvites(admin.accountId) : Promise.resolve([]),
  ]);
  if ("error" in members) return fail(members.error, members.status);
  if ("error" in invites) return fail(invites.error, invites.status);
  return json({ role: admin.role, canManageTeam, assignableRoles: assignableRoles(admin.role), members, invites });
});
