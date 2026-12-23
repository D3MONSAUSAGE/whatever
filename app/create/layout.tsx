import { preload } from "react-dom";
import { TrafficBeacon } from "@/components/site/traffic-beacon";
import { CREATE_UI_FONT_URLS } from "./figtree-preload";
import { PeekServer } from "@/components/peek/server";

/** The guest menu designer is the product, so it uses the web app's (Peek) look, like the sign-in pages. */
export default function CreateLayout({ children }: { children: React.ReactNode }) {
  for (const href of CREATE_UI_FONT_URLS) preload(href, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  return (
    <PeekServer>
      {/* The gallery is drawn only after its JavaScript runs, and its filter buttons use Figtree 600. Loading
          Figtree and Gabarito up front means the buttons and heading are already in those fonts when the gallery first appears, instead of
          in the wider fallback font that later swaps and re-wraps the rows (layout shift). */}
      {/* 0045: cookieless /create landing counter with its source (traffic_daily). */}
      <TrafficBeacon />
      {children}
    </PeekServer>
  );
}
