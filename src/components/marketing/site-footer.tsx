import Link from "next/link";
import { ExternalLink, LifeBuoy, ShieldCheck } from "lucide-react";
import { LoombraceLogo } from "@/components/brand/loombrace-logo";
import { Separator } from "@/components/ui/separator";
import {
  COMPLIANCE_PILLARS,
  PRIMARY_NAV_LINKS,
  SITE_FOOTER_COPY,
} from "@/lib/fixtures/marketing";

export interface SiteFooterProps {
  supportUrl: string;
}

function isExternalHttpUrl(href: string): boolean {
  return href.startsWith("http://") || href.startsWith("https://");
}

export function SiteFooter({ supportUrl }: SiteFooterProps) {
  const externalSupport = isExternalHttpUrl(supportUrl);

  return (
    <footer className="border-t border-border bg-card text-card-foreground">
      <div className="mx-auto max-w-[1200px] px-4 py-14 sm:px-6 lg:px-8 lg:py-16">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-2 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-4">
            <Link
              href="/"
              className="inline-flex min-h-11 items-center rounded-lg"
            >
              <LoombraceLogo size="md" subtitle="HR & Shift Operations Backbone" />
              <span className="sr-only"> — Home</span>
            </Link>
            <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
              {SITE_FOOTER_COPY.tagline}
            </p>
            <ul
              className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-xs font-medium text-muted-foreground"
              aria-label="Security and compliance posture"
            >
              {SITE_FOOTER_COPY.postureBadges.map((badgeLabel) => (
                <li key={badgeLabel} className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="size-3.5 text-brand-teal" aria-hidden="true" />
                  <span>{badgeLabel}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-3 lg:col-span-2">
            <h2 className="text-sm font-semibold text-foreground">Platform</h2>
            <ul className="space-y-1">
              {PRIMARY_NAV_LINKS.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className="inline-flex min-h-10 items-center text-sm text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
              <li>
                <Link
                  href="/sandbox"
                  className="inline-flex min-h-10 items-center text-sm text-muted-foreground transition-colors hover:text-foreground"
                >
                  Try Live Demo
                </Link>
              </li>
              <li>
                <Link
                  href="/sandbox#trial"
                  className="inline-flex min-h-10 items-center text-sm font-medium text-primary transition-colors hover:underline"
                >
                  Start 7+7 Free Trial
                </Link>
              </li>
            </ul>
          </div>

          <div className="space-y-3 lg:col-span-3">
            <h2 className="text-sm font-semibold text-foreground">
              Compliance Controls
            </h2>
            <ul className="space-y-1">
              {COMPLIANCE_PILLARS.slice(0, 5).map((pillar) => (
                <li key={pillar.id}>
                  <Link
                    href="/#compliance"
                    className="inline-flex min-h-10 items-center text-sm text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {pillar.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-3 lg:col-span-3">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <LifeBuoy className="size-4 text-brand-teal" aria-hidden="true" />
              <span>Consistent Help</span>
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Evaluating 4-tier retention, RA 10173 PEME isolation, or regional
              billing? Open the top-right Help drawer from any page.
            </p>
            <ul className="space-y-1">
              <li>
                <Link
                  href="/sandbox#guided"
                  className="inline-flex min-h-10 items-center text-sm font-medium text-primary transition-colors hover:underline"
                >
                  Guided Rollout &amp; DPO Checklist
                </Link>
              </li>
              <li>
                {externalSupport ? (
                  <a
                    href={supportUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-10 items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <span>Support Desk</span>
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                  </a>
                ) : (
                  <Link
                    href={supportUrl}
                    className="inline-flex min-h-10 items-center text-sm text-muted-foreground transition-colors hover:text-foreground"
                  >
                    Support &amp; Evaluation Desk
                  </Link>
                )}
              </li>
            </ul>
          </div>
        </div>

        <Separator className="my-8 bg-border" />

        <div className="flex flex-col gap-3 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <p>{SITE_FOOTER_COPY.copyrightNotice}</p>
          <p>
            Synthetic PH SME &amp; BPO evaluation data · Zero real PII ·
            In-memory preview
          </p>
        </div>
      </div>
    </footer>
  );
}
