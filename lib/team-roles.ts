/**
 * Team Access (PAN-48 Phase 1). Pure role definitions shared by the server, web and tests.
 * No I/O here, so it is safe to import from client components.
 *
 * Roles, highest first:
 *   owner     — everything, including billing, the plan, account deletion and every teammate.
 *   admin     — day-to-day control (content, screens, presentations, business settings) and can invite,
 *               change or remove editors and presenters. No billing, no account deletion, never touches an owner.
 *   editor    — menus, menu design, media, playlists, schedules, screens, brand kit, promos and presentations.
 *   presenter — presentation remote control plus read-only access to screens, playlists and content.
 *
 * Phase 1 has exactly one owner per business (accounts.owner_user_id). Nobody can invite, promote to or
 * demote from owner through the API; ownership transfer is a later phase.
 */
export const TEAM_ROLES = ["owner", "admin", "editor", "presenter"] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

/** Roles an invite may carry. Owner is never invited. */
export const INVITABLE_ROLES = ["admin", "editor", "presenter"] as const;
export type InvitableRole = (typeof INVITABLE_ROLES)[number];

export function isTeamRole(value: unknown): value is TeamRole {
  return typeof value === "string" && (TEAM_ROLES as readonly string[]).includes(value);
}

export function isInvitableRole(value: unknown): value is InvitableRole {
  return typeof value === "string" && (INVITABLE_ROLES as readonly string[]).includes(value);
}

/** Route guard groups. Every authenticated route under app/api picks one of these. */
export const ROLE_GROUPS = {
  /** Any team member (reads and the presentation remote). */
  all: ["owner", "admin", "editor", "presenter"],
  /** Content, menus, media, playlists, schedules, screens, brand, promos, locations, alerts, analytics. */
  content: ["owner", "admin", "editor"],
  /** Business settings (PATCH /api/me) and team management. */
  settings: ["owner", "admin"],
  /** Billing, subscription and account deletion. */
  owner: ["owner"],
} as const satisfies Record<string, readonly TeamRole[]>;

export type TeamPermissions = {
  canManageBilling: boolean;
  canDeleteAccount: boolean;
  canManageTeam: boolean;
  canEditSettings: boolean;
  canEditContent: boolean;
  canManageScreens: boolean;
  canPresent: boolean;
};

export function permissionsForRole(role: TeamRole): TeamPermissions {
  return {
    canManageBilling: role === "owner",
    canDeleteAccount: role === "owner",
    canManageTeam: role === "owner" || role === "admin",
    canEditSettings: role === "owner" || role === "admin",
    canEditContent: role !== "presenter",
    canManageScreens: role !== "presenter",
    canPresent: true,
  };
}

export function roleAllowed(role: TeamRole, allowed: readonly TeamRole[]): boolean {
  return allowed.includes(role);
}

/**
 * Whether `actor` may invite someone as, change someone to/from, or remove someone holding `target`.
 * owner manages admin/editor/presenter; admin manages editor/presenter; nobody manages owner (Phase 1).
 */
export function canManageRole(actor: TeamRole, target: TeamRole): boolean {
  if (target === "owner") return false;
  if (actor === "owner") return true;
  if (actor === "admin") return target === "editor" || target === "presenter";
  return false;
}

/** Roles `actor` may hand out in an invite or a role change. */
export function assignableRoles(actor: TeamRole): InvitableRole[] {
  return INVITABLE_ROLES.filter((role) => canManageRole(actor, role));
}

export const ROLE_LABELS: Readonly<Record<"en" | "es", Readonly<Record<TeamRole, string>>>> = {
  en: { owner: "Owner", admin: "Admin", editor: "Editor", presenter: "Presenter" },
  es: { owner: "Propietario", admin: "Administrador", editor: "Editor", presenter: "Presentador" },
};

export function roleLabel(role: TeamRole, locale: "en" | "es" = "en"): string {
  return ROLE_LABELS[locale][role];
}

/** Days an invite link stays valid. */
export const INVITE_TTL_DAYS = 7;
export const INVITE_TTL_MS = INVITE_TTL_DAYS * 24 * 3_600_000;

/** "j***@example.com" — enough for the invitee to recognise the address, never the full email. */
export function emailHint(email: string): string {
  const at = email.lastIndexOf("@");
  if (at <= 0) return "***";
  return `${email[0]}***${email.slice(at)}`;
}
