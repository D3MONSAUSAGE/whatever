"use client";
import { useId, useState } from "react";
import { api, useApi } from "@/lib/api";
import { useLocale } from "@/lib/i18n/client";
import { PageHeader, LoadState } from "@/components/ui";
import { useToast } from "@/components/toast";
import { useConfirm } from "@/components/confirm";
import { IconCopy, IconUsers } from "@/components/icons";
import { RoleBadge, useRoleLabel, useWorkspace } from "@/components/workspace";
import { TEAM_ROLES, INVITE_TTL_DAYS, type InvitableRole, type TeamRole } from "@/lib/team-roles";
import { canEditMember, canInvite, canLeave, roleOptions, sortMembers, type InviteSentResponse, type TeamMemberView, type TeamResponse } from "@/lib/team-ui";
import { clearActiveAccount } from "@/lib/workspace";
import type { MessageKey } from "@/lib/i18n/index";

const ROLE_DESC: Record<TeamRole, MessageKey> = {
  owner: "team.roleDesc.owner",
  admin: "team.roleDesc.admin",
  editor: "team.roleDesc.editor",
  presenter: "team.roleDesc.presenter",
};

/** Settings → Team: members, invite form, pending invites. Controls follow the caller's role (owner/admin manage). */
export function TeamSettings() {
  const team = useApi<TeamResponse>("/api/team");
  const ws = useWorkspace();
  const { t, locale } = useLocale();
  const roleName = useRoleLabel();
  const toast = useToast();
  const confirm = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  const [sent, setSent] = useState<InviteSentResponse | null>(null);
  const date = (iso: string) => new Date(iso).toLocaleDateString(locale === "es" ? "es" : "en", { month: "short", day: "numeric", year: "numeric" });

  const data = team.data;
  const viewer: TeamRole = data?.role ?? ws.role;
  const manage = Boolean(data?.canManageTeam) && canInvite(viewer);

  async function run(key: string, action: () => Promise<void>) {
    setBusy(key);
    try {
      await action();
    } catch (e) {
      toast.show((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  }

  const changeRole = (m: TeamMemberView, role: InvitableRole) => run(`role:${m.userId}`, async () => {
    await api(`/api/team/members/${m.userId}`, { method: "PATCH", body: JSON.stringify({ role }) });
    toast.show(t("team.roleChanged", { email: m.email, role: roleName(role) }));
    await team.reload();
  });

  const remove = async (m: TeamMemberView) => {
    const ok = await confirm.ask({ title: t("team.removeTitle"), body: t("team.removeBody", { email: m.email }), confirmLabel: t("team.remove"), danger: true });
    if (!ok) return;
    await run(`remove:${m.userId}`, async () => {
      await api(`/api/team/members/${m.userId}`, { method: "DELETE" });
      toast.show(t("team.removed", { email: m.email }));
      await team.reload();
    });
  };

  const leave = async (m: TeamMemberView) => {
    const ok = await confirm.ask({ title: t("team.leaveTitle"), body: t("team.leaveBody", { business: ws.accountName || t("team.switcher.unnamed") }), confirmLabel: t("team.leave"), danger: true });
    if (!ok) return;
    await run("leave", async () => {
      await api(`/api/team/members/${m.userId}`, { method: "DELETE" });
      // Back to the user's default business (the one they own, or another team).
      clearActiveAccount();
      window.location.assign("/dashboard");
    });
  };

  const resend = (id: string) => run(`resend:${id}`, async () => {
    const res = await api<InviteSentResponse>(`/api/team/invites/${id}/resend`, { method: "POST", body: "{}" });
    setSent(res);
    toast.show(res.emailSent ? t("team.resent", { email: res.invite.email }) : t("team.linkReady"));
    await team.reload();
  });

  const revoke = async (id: string, email: string) => {
    const ok = await confirm.ask({ title: t("team.revokeTitle"), body: t("team.revokeBody", { email }), confirmLabel: t("team.revoke"), danger: true });
    if (!ok) return;
    await run(`revoke:${id}`, async () => {
      await api(`/api/team/invites/${id}`, { method: "DELETE" });
      if (sent?.invite.id === id) setSent(null);
      toast.show(t("team.revoked", { email }));
      await team.reload();
    });
  };

  return (
    <section className="max-w-3xl" data-testid="team-settings">
      <PageHeader title={t("team.title")} icon={<IconUsers />} lede={t("team.lede")} />
      {!data ? <LoadState error={team.error} /> : (
        <div className="grid gap-5">
          <div className="card">
            <div className="px-5 pt-5 pb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">{t("team.members", { n: data.members.length })}</h2>
              <span className="text-sm text-muted">{t("team.yourRoleIs")} <RoleBadge role={viewer} /></span>
            </div>
            <ul className="divide-y divide-line" data-testid="team-members">
              {sortMembers(data.members).map((m) => {
                const editable = manage && canEditMember(viewer, m);
                const options = roleOptions(viewer);
                return (
                  <li key={m.userId} className="team-row" data-testid="team-member">
                    <div className="flex-1 min-w-[12rem]">
                      <p className="font-medium break-all">
                        {m.name ? <>{m.name} <span className="text-muted font-normal">· {m.email}</span></> : m.email || t("team.unknownEmail")}
                        {m.isSelf ? <span className="text-muted font-normal"> {t("team.you")}</span> : null}
                      </p>
                      <p className="text-sm text-muted">{t("team.joined", { date: date(m.createdAt) })}</p>
                    </div>
                    {editable ? (
                      <label className="flex items-center gap-2 text-sm">
                        <span className="sr-only">{t("team.roleFor", { email: m.email })}</span>
                        <select className="field !min-h-10 !w-auto" value={m.role} disabled={busy !== null} data-testid="member-role"
                          onChange={(e) => void changeRole(m, e.target.value as InvitableRole)}>
                          {options.includes(m.role as InvitableRole) ? null : <option value={m.role}>{roleName(m.role)}</option>}
                          {options.map((r) => <option key={r} value={r}>{roleName(r)}</option>)}
                        </select>
                      </label>
                    ) : <RoleBadge role={m.role} />}
                    {editable ? (
                      <button type="button" className="btn btn-quiet text-danger min-h-10" disabled={busy !== null} onClick={() => void remove(m)} data-testid="member-remove">{t("team.remove")}</button>
                    ) : null}
                    {canLeave(m) ? (
                      <button type="button" className="btn btn-quiet text-danger min-h-10" disabled={busy !== null} onClick={() => void leave(m)} data-testid="leave-team">{t("team.leave")}</button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>

          {manage ? <InviteForm viewer={viewer} onSent={async (res) => { setSent(res); await team.reload(); }} /> : (
            <p className="text-sm text-muted" data-testid="team-readonly-note">{t("team.onlyManagers")}</p>
          )}

          {sent ? <InviteLink sent={sent} onClose={() => setSent(null)} /> : null}

          {manage ? (
            <div className="card" data-testid="team-invites">
              <h2 className="px-5 pt-5 pb-2 font-semibold">{t("team.pending")}</h2>
              {data.invites.length === 0 ? <p className="px-5 pb-5 text-sm text-muted">{t("team.noPending")}</p> : (
                <ul className="divide-y divide-line">
                  {data.invites.map((inv) => (
                    <li key={inv.id} className="team-row" data-testid="team-invite">
                      <div className="flex-1 min-w-[12rem]">
                        <p className="font-medium break-all">{inv.email}</p>
                        <p className={`text-sm ${inv.expired ? "text-danger" : "text-muted"}`}>
                          {inv.expired ? t("team.expired") : t("team.expires", { date: date(inv.expiresAt) })}
                        </p>
                      </div>
                      <RoleBadge role={inv.role} />
                      <button type="button" className="btn btn-quiet min-h-10" disabled={busy !== null} onClick={() => void resend(inv.id)} data-testid="invite-resend">
                        {busy === `resend:${inv.id}` ? t("team.sending") : t("team.resend")}
                      </button>
                      <button type="button" className="btn btn-quiet text-danger min-h-10" disabled={busy !== null} onClick={() => void revoke(inv.id, inv.email)} data-testid="invite-revoke">{t("team.revoke")}</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}

          <RoleGuide />
        </div>
      )}
      {confirm.node}
    </section>
  );
}

function InviteForm({ viewer, onSent }: { viewer: TeamRole; onSent: (res: InviteSentResponse) => Promise<void> }) {
  const { t } = useLocale();
  const roleName = useRoleLabel();
  const toast = useToast();
  const options = roleOptions(viewer);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InvitableRole>(options.includes("editor") ? "editor" : options[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const emailId = useId();
  const roleId = useId();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const value = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return setError(t("team.emailInvalid"));
    setBusy(true);
    try {
      const res = await api<InviteSentResponse>("/api/team/invites", { method: "POST", body: JSON.stringify({ email: value, role }) });
      setEmail("");
      toast.show(res.emailSent ? t("team.sent", { email: res.invite.email }) : t("team.linkReady"));
      await onSent(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card p-5" onSubmit={submit} aria-labelledby="invite-heading" data-testid="invite-form">
      <h2 id="invite-heading" className="font-semibold">{t("team.inviteTitle")}</h2>
      <p className="text-sm text-muted mt-1 mb-3">{t("team.inviteHelp", { days: INVITE_TTL_DAYS })}</p>
      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <div>
          <label className="form-label" htmlFor={emailId}>{t("team.email")}</label>
          <input id={emailId} className="field" type="email" autoComplete="off" maxLength={320} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" data-testid="invite-email" />
        </div>
        <div>
          <label className="form-label" htmlFor={roleId}>{t("team.role")}</label>
          <select id={roleId} className="field" value={role} onChange={(e) => setRole(e.target.value as InvitableRole)} data-testid="invite-role">
            {options.map((r) => <option key={r} value={r}>{roleName(r)}</option>)}
          </select>
        </div>
      </div>
      <p className="text-sm text-muted mt-2" data-testid="invite-role-desc">{t(ROLE_DESC[role])}</p>
      {error ? <p role="alert" className="note-error mt-3">{error}</p> : null}
      <button className="btn btn-primary mt-3" disabled={busy || !email.trim()} data-testid="invite-send">{busy ? t("team.sending") : t("team.send")}</button>
    </form>
  );
}

function InviteLink({ sent, onClose }: { sent: InviteSentResponse; onClose: () => void }) {
  const { t } = useLocale();
  const toast = useToast();
  const id = useId();
  async function copy() {
    try {
      await navigator.clipboard.writeText(sent.inviteUrl);
      toast.show(t("team.copied"));
    } catch {
      (document.getElementById(id) as HTMLInputElement | null)?.select();
      toast.show(t("team.copyManual"), true);
    }
  }
  return (
    <div className={sent.emailSent ? "note-ok" : "note-warn"} role="status" data-testid="invite-link">
      <p className="font-semibold">{sent.emailSent ? t("team.sent", { email: sent.invite.email }) : t("team.emailNotSent", { email: sent.invite.email })}</p>
      <p className="mt-1">{t("team.linkHelp")}</p>
      <div className="team-link-box">
        <label htmlFor={id} className="sr-only">{t("team.inviteLink")}</label>
        <input id={id} className="field" readOnly value={sent.inviteUrl} onFocus={(e) => e.currentTarget.select()} data-testid="invite-url" />
        <button type="button" className="btn btn-primary min-h-10" onClick={() => void copy()} data-testid="invite-copy"><IconCopy />{t("team.copy")}</button>
      </div>
      <button type="button" className="underline text-sm mt-2" onClick={onClose}>{t("team.done")}</button>
    </div>
  );
}

function RoleGuide() {
  const { t } = useLocale();
  const roleName = useRoleLabel();
  return (
    <div className="card p-5" data-testid="role-guide">
      <h2 className="font-semibold mb-2">{t("team.rolesTitle")}</h2>
      <dl className="role-help">
        {TEAM_ROLES.map((r) => (
          <div key={r}><dt className="inline font-semibold text-ink">{roleName(r)}: </dt><dd className="inline">{t(ROLE_DESC[r])}</dd></div>
        ))}
      </dl>
    </div>
  );
}
