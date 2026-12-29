import type { Metadata } from "next";
import { getLocale } from "@/lib/i18n/server";
import { articleMetadata } from "@/lib/seo";
import { GUIDE_MODIFIED, GUIDE_PUBLISHED, GUIDES } from "@/lib/guides";
import { PeekGuidePage } from "@/components/site/peek/guide-page";

const PATH = "/guides/put-menu-on-smart-tv-without-usb" as const;

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const copy = GUIDES[PATH][locale];
  return articleMetadata({
    path: PATH,
    locale,
    title: copy.metaTitle,
    description: copy.metaDescription,
    publishedTime: GUIDE_PUBLISHED,
    modifiedTime: GUIDE_MODIFIED,
  });
}

export default async function PutMenuOnSmartTvWithoutUsbGuide() {
  const locale = await getLocale();
  return <PeekGuidePage path={PATH} locale={locale} />;
}
