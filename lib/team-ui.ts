/**
 * PAN-48 Phase 2: pure rules for the web Team settings (who sees which control). No React, shared with tests.
 * The server enforces the same rules (lib/team-roles.ts canManageRole); this only decides what to show.
 */
import { assignableRoles, canManageRole, type InvitableRole, type TeamRole } from "@/lib/team-roles";

export type TeamMemberView = { userId: string; email: string; name?: string; role: TeamRole; createdAt: string; isSelf: boolean };
export type TeamInviteView = { id: string; email: string; role: InvitableRole; expiresAt: string; createdAt: string; expired: boolean };
export type TeamResponse = {
  role: TeamRole;
  canManageTeam: boolean;
  assignableRoles: InvitableRole[];
  members: TeamMemberView[];
  invites: TeamInviteView[];
};
export type InviteSentResponse = { invite: TeamInviteView; emailSent: boolean; inviteUrl: string };

/** Role dropdown and Remove button: only for someone the viewer may manage, never on themselves or the owner. */
export function canEditMember(viewer: TeamRole, member: Pick<TeamMemberView, "role" | "isSelf">): boolean {
  return !member.isSelf && canManageRole(viewer, member.role);
}

/** Roles offered in a dropdown (invite or change): owner -> admin/editor/presenter, admin -> editor/presenter. */
export function roleOptions(viewer: TeamRole): InvitableRole[] {
  return assignableRoles(viewer);
}

/** "Leave team": any non-owner, on their own row. The owner can't leave their own business. */
export function canLeave(member: Pick<TeamMemberView, "role" | "isSelf">): boolean {
  return member.isSelf && member.role !== "owner";
}

/** Invite form, pending invites list, Resend and Revoke: owner and admin. */
export function canInvite(viewer: TeamRole): boolean {
  return roleOptions(viewer).length > 0;
}

/** Owner first, then admins, editors, presenters; oldest first within a role. */
export function sortMembers<T extends Pick<TeamMemberView, "role" | "createdAt">>(members: T[]): T[] {
  const order: Record<TeamRole, number> = { owner: 0, admin: 1, editor: 2, presenter: 3 };
  return [...members].sort((a, b) => order[a.role] - order[b.role] || a.createdAt.localeCompare(b.createdAt));
}
