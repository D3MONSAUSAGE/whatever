import { PeekServer } from "@/components/peek/server";
import type { Metadata } from "next";

/** PAN-48 Phase 2: invite links are private. Never indexed, and the token never leaves in a Referer header. */
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <PeekServer>{children}</PeekServer>;
}
