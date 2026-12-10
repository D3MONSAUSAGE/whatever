import { ROLE_FORBIDDEN, requireAdmin, requireRole } from "@/lib/server/auth";
import { isUuid } from "@/lib/server/crypto";
import { fail, json } from "@/lib/server/http";
import { withLocalizedErrors } from "@/lib/server/locale";
import { loadOpenInvite, revokeInvite } from "@/lib/server/team";
import { ROLE_GROUPS, canManageRole, isInvitableRole } from "@/lib/team-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** PAN-48. Revoke a pending invite -> { ok: true }. The link stops working at once. */
export const DELETE = withLocalizedErrors(async function DELETE(req: Request, { params }: Ctx) {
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
  const done = await revokeInvite(row);
  if (done !== true) return fail(done.error, done.status);
  return json({ ok: true });
});
