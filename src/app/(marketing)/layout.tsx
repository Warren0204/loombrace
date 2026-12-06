import { SiteFooter } from "@/components/marketing/site-footer";
import { SiteHeader } from "@/components/marketing/site-header";
import { getPublicUrls } from "@/lib/config/public-urls";

export default function MarketingLayout({ children }: LayoutProps<"/">) {
  const publicUrls = getPublicUrls();

  return (
    <>
      <SiteHeader supportUrl={publicUrls.supportUrl} />
      {children}
      <SiteFooter supportUrl={publicUrls.supportUrl} />
    </>
  );
}
