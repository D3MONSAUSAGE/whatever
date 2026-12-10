import { redirect } from "next/navigation";
import { safeDashboardNext } from "@/lib/safe-next";

/**
 * Sign-up lives in /login (mode=up). This keeps a clean public URL for "Start free trial".
 * PAN-48 Phase 2: a safe ?next= (a dashboard path or /invite/<token>) is passed through, so "Create account" on an
 * invite page comes back to accept it.
 */
export default async function Signup({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = (await searchParams).next;
  const next = typeof raw === "string" && raw ? safeDashboardNext(raw) : "";
  if (next && next !== "/dashboard") redirect(`/login?mode=up&next=${encodeURIComponent(next)}`);
  redirect("/login?mode=up");
}
