import { PeekServer } from "@/components/peek/server";
import type { Metadata } from "next";

/** SEO: signup stays a separate flow with its own title and canonical, while remaining noindex. */
export const metadata: Metadata = {
  title: { absolute: "Start your free trial | Pekko" },
  alternates: { canonical: "/signup" },
  robots: { index: false, follow: true },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return <PeekServer>{children}</PeekServer>;
}
