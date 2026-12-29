import { PeekServer } from "@/components/peek/server";
import type { Metadata } from "next";

/** SEO: account pages stay out of search results; links on them can still be followed. */
export const metadata: Metadata = {
  title: { absolute: "Sign in to Pekko | Digital Signage" },
  alternates: { canonical: "/login" },
  robots: { index: false, follow: true },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return <PeekServer>{children}</PeekServer>;
}
