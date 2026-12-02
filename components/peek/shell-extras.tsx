"use client";
/** Peek shell additions (approved changes #3 and #18). Display only; both read state the app already has. */
import { useEffect, useState } from "react";
import { useApi } from "@/lib/api";
import type { OnboardingV2State } from "@/lib/onboarding";
import { useT } from "@/lib/i18n/client";
import { StudioGuardedLink } from "@/components/studio-leave";
import { PeekBanner } from "@/components/peek/ui";

/** Whether the sidebar setup card shows: same setup v2 state and visibility rule as the Overview checklist. */
export function setupCardVisible(state: Pick<OnboardingV2State, "show" | "finished"> | null | undefined): boolean {
  return Boolean(state && state.show && !state.finished);
}

/** Counts the sidebar card and the phone More entry show: the guide's required steps (PAN-35 follow-up), so every place
 *  says the same "N of 5" as the Overview checklist. Optional steps stay listed (and labelled Optional) in the guide only. */
export function setupCardCounts(state: Pick<OnboardingV2State, "requiredCompleted" | "requiredTotal">): { done: number; total: number; pct: number } {
  const total = state.requiredTotal;
  const done = Math.min(state.requiredCompleted, total);
  return { done, total, pct: total ? Math.round((done / total) * 100) : 0 };
}

type SetupCardState = Pick<OnboardingV2State, "show" | "finished" | "requiredCompleted" | "requiredTotal">;

/** "Setup: N of 5 done" + progress + "Continue setup" (links to the existing Overview checklist).
 *  variant "sheet" is the same entry inside the phone More sheet; onNavigate closes the sheet. */
export function SetupProgressCard({ fixture, variant = "side", onNavigate }: { fixture?: SetupCardState | null; variant?: "side" | "sheet"; onNavigate?: () => void }) {
  const t = useT();
  const live = useApi<OnboardingV2State>(fixture === undefined ? "/api/onboarding?v=2" : null);
  const state = fixture === undefined ? live.data : fixture;
  if (!state || !setupCardVisible(state)) return null;
  const { done, total, pct } = setupCardCounts(state);
  const label = t("peek.shell.setupProgress", { done, total });
  const continueLabel = t("peek.shell.continueSetup");
  const aria = `${continueLabel}. ${label}`;
  if (variant === "sheet") {
    return (
      <div className="pk-setup-card pk-setup-card-sheet" data-testid="peek-setup-card-mobile">
        <div className="pk-setup-title">{label}</div>
        <div className="pk-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label={label}>
          <span style={{ width: `${pct}%` }} />
        </div>
        <StudioGuardedLink href="/dashboard" onClick={onNavigate}>{continueLabel}</StudioGuardedLink>
      </div>
    );
  }
  // Side card on the wide sidebar, plus a compact progress icon in the 768–1279 icon rail (PAN-36).
  const ring = (
    <svg className="pk-setup-rail-ring" viewBox="0 0 36 36" aria-hidden="true">
      <circle className="is-track" cx="18" cy="18" r="14" fill="none" strokeWidth="3" />
      <circle className="is-value" cx="18" cy="18" r="14" fill="none" strokeWidth="3" strokeLinecap="round"
        strokeDasharray={`${Math.round((pct / 100) * 88)} 88`} transform="rotate(-90 18 18)" />
    </svg>
  );
  return (
    <>
      <div className="pk-setup-card" data-testid="peek-setup-card">
        <div className="pk-setup-title">{label}</div>
        <div className="pk-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label={label}>
          <span style={{ width: `${pct}%` }} />
        </div>
        <StudioGuardedLink href="/dashboard">{continueLabel}</StudioGuardedLink>
      </div>
      <StudioGuardedLink href="/dashboard" className="pk-setup-rail" data-testid="peek-setup-card-rail" aria-label={aria} title={aria}>
        {ring}
      </StudioGuardedLink>
    </>
  );
}

/** "You're offline…" from navigator.onLine; hides on reconnect. Nothing is queued offline. */
export function OfflineBanner({ forceOffline = false }: { forceOffline?: boolean }) {
  const t = useT();
  const [offline, setOffline] = useState(forceOffline);
  useEffect(() => {
    if (forceOffline) return;
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, [forceOffline]);
  if (!offline) return null;
  return <div className="pk-offline" data-testid="peek-offline"><PeekBanner variant="info" peek="asleep" role="status">{t("peek.shell.offline")}</PeekBanner></div>;
}
