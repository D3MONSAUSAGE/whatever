"use client";
import { useEffect, useRef, useState } from "react";

/**
 * /create gallery speed (Week 1): template cards on the guest gallery draw the small WebP thumbnails in
 * /menu-templates/thumb instead of the full-size JPGs, and cards below the first rows only load their photos
 * when they come near the screen. Only the guest gallery uses this; the editor, the dashboard galleries and
 * the published board / TV rendering keep the original JPGs.
 */
const STOCK = /href="\/menu-templates\/([a-z]+)\.jpg"/g;
/** 1x1 transparent GIF: keeps the layout identical while a photo is not loaded yet. */
const BLANK = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";

export function galleryThumbSvg(svg: string, load: boolean): string {
  return svg.replace(STOCK, (_m, id: string) => (load ? `href="/menu-templates/thumb/${id}.webp"` : `href="${BLANK}"`));
}

export function GalleryThumb({ svg, eager, className = "" }: { svg: string; eager: boolean; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(eager);

  useEffect(() => {
    if (near) return;
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") { setNear(true); return; }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setNear(true); io.disconnect(); }
    }, { rootMargin: "600px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);

  return (
    <div ref={ref} className={`tpl-board ${className}`} aria-hidden="true" data-thumb={near ? "loaded" : "pending"}
      dangerouslySetInnerHTML={{ __html: galleryThumbSvg(svg, near) }} />
  );
}
