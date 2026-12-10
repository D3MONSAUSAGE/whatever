"use client";
import { AnalyticsScreen } from "@/components/analytics-screen";
import { PermissionGate } from "@/components/workspace";
import { useT } from "@/lib/i18n/client";

/** PAN-48 Phase 2: presenters don't get Analytics (the server refuses it too); everyone else is unchanged. */
export default function AnalyticsPage() {
  const t = useT();
  return <PermissionGate need="canEditContent" title={t("an.title")}><AnalyticsScreen /></PermissionGate>;
}
