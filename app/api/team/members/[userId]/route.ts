import { ROLE_FORBIDDEN, requireAdmin, requireRole } from "@/lib/server/auth";
import { isUuid } from "@/lib/server/crypto";
import { fail, json, readJson } from "@/lib/server/http";
import { withLocalizedErrors } from "@/lib/server/locale";
import { findMember, removeMember, updateMemberRole } from "@/lib/server/team";
import { ROLE_GROUPS, canManageRole, isInvitableRole, isTeamRole } from "@/lib/team-roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ userId: string }> };

/**
 * PAN-48. { role: "admin" | "editor" | "presenter" } -> { userId, role }.
 * owner changes admin/editor/presenter; admin changes editor/presenter. Nobody changes their own role or an owner.
 */
export const PATCH = withLocalizedErrors(async function PATCH(req: Request, { params }: Ctx) {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const roleDenied = requireRole(admin, ROLE_GROUPS.settings);
  if (roleDenied) return roleDenied;
  const { userId } = await params;
  if (!isUuid(userId)) return fail("That person isn't on this team.", 404);
  const body = await readJson(req);
  if (!isTeamRole(body.role)) return fail("Choose admin, editor or presenter.", 400);
  if (userId === admin.userId) return fail("You can't change your own role.", 403);
  const target = await findMember(admin.accountId, userId);
  if (target && "error" in target) return fail(target.error, target.status);
  if (!target) return fail("That person isn't on this team.", 404);
  if (target.role === "owner") return fail("The business owner can't be changed or removed.", 403);
  if (!canManageRole(admin.role, target.role)) return fail(ROLE_FORBIDDEN, 403);
  if (!isInvitableRole(body.role) || !canManageRole(admin.role, body.role)) return fail("You can't give that role.", 403);
  const done = await updateMemberRole(admin.accountId, userId, body.role);
  if (done !== true) return fail(done.error, done.status);
  return json({ userId, role: body.role });
});

/**
 * PAN-48. Remove a teammate -> { ok: true }. Access ends on the next request (web and mobile).
 * Any non-owner may remove themselves (leave). owner removes admin/editor/presenter; admin removes editor/presenter.
 * The owner can never be removed.
 */
export const DELETE = withLocalizedErrors(async function DELETE(req: Request, { params }: Ctx) {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const roleDenied = requireRole(admin, ROLE_GROUPS.all);
  if (roleDenied) return roleDenied;
  const { userId } = await params;
  if (!isUuid(userId)) return fail("That person isn't on this team.", 404);
  const self = userId === admin.userId;
  if (!self) {
    const settingsDenied = requireRole(admin, ROLE_GROUPS.settings);
    if (settingsDenied) return settingsDenied;
  }
  const target = await findMember(admin.accountId, userId);
  if (target && "error" in target) return fail(target.error, target.status);
  if (!target) return fail("That person isn't on this team.", 404);
  // Phase 1: the (sole) owner always stays; billing and deletion belong to accounts.owner_user_id.
  if (target.role === "owner") return fail("The business owner can't be changed or removed.", 403);
  if (!self && !canManageRole(admin.role, target.role)) return fail(ROLE_FORBIDDEN, 403);
  const done = await removeMember(admin.accountId, userId);
  if (done !== true) return fail(done.error, done.status);
  return json({ ok: true });
});
