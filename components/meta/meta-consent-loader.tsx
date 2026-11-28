"use client";
import dynamic from "next/dynamic";

/** Loads the consent banner + Meta code as a separate chunk, only when the layout renders this (a Meta flag is on). */
const MetaConsent = dynamic(() => import("@/components/meta/meta-consent").then((m) => m.MetaConsent), { ssr: false });

export function MetaConsentLoader(props: { pixel: boolean; capi: boolean; ldu: boolean }) {
  return <MetaConsent {...props} />;
}
