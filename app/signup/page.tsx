import { AuthPageClient } from "@/components/auth/auth-page-client";
import { safeDashboardNext } from "@/lib/safe-next";

/**
 * Separate sign-up flow with its own URL, title and canonical (/signup), sharing the same auth form as /login.
 * PAN-48 Phase 2: safe ?next= (dashboard path or /invite/<token>) is validated via safeDashboardNext.
 */
export default async function Signup({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = (await searchParams).next;
  if (typeof raw === "string" && raw) safeDashboardNext(raw);
  return <AuthPageClient initialMode="up" />;
}
