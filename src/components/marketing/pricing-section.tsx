"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowRight,
  Check,
  Globe,
  Landmark,
  Minus,
  Plus,
  Receipt,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  ENTITLEMENT_CATALOG,
  PRICING_CATALOG,
  type BillingCadence,
  type PricingRegionConfig,
  type PricingRegionId,
} from "@/lib/fixtures/marketing";
import { cn } from "@/lib/utils";

function formatMoney(
  amount: number,
  symbol: PricingRegionConfig["currencySymbol"]
): string {
  const isWhole = Math.abs(amount - Math.round(amount)) < 0.001;
  const formattedNumber = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: isWhole ? 0 : 2,
  }).format(amount);
  return `${symbol}${formattedNumber}`;
}

function applyCadenceDiscount(
  monthlyAmount: number,
  cadence: BillingCadence,
  annualDiscountPercent: number
): number {
  if (cadence === "monthly") {
    return monthlyAmount;
  }
  const discounted = monthlyAmount * (1 - annualDiscountPercent / 100);
  return Math.round(discounted * 100) / 100;
}

export function PricingSection() {
  const [region, setRegion] = React.useState<PricingRegionId>("ph");
  const [cadence, setCadence] = React.useState<BillingCadence>("annual");
  const [seatCount, setSeatCount] = React.useState<number>(
    PRICING_CATALOG.regions.ph.minSeats
  );

  const activeRegion = PRICING_CATALOG.regions[region];
  const minSeats = activeRegion.minSeats;

  const standardEffectivePerSeat = applyCadenceDiscount(
    activeRegion.standardMonthlyPerSeat,
    cadence,
    activeRegion.annualDiscountPercent
  );

  const introEffectivePerSeat = activeRegion.introductoryRate
    ? applyCadenceDiscount(
        activeRegion.introductoryRate.monthlyPerSeat,
        cadence,
        activeRegion.annualDiscountPercent
      )
    : null;

  const primaryPerSeat = introEffectivePerSeat ?? standardEffectivePerSeat;
  const effectiveSeats = Math.max(seatCount, minSeats);
  const monthlyEquivalentTotal = primaryPerSeat * effectiveSeats;
  const annualBilledTotal = monthlyEquivalentTotal * 12;

  const liveSummary =
    cadence === "annual"
      ? `${activeRegion.label} annual pricing (${activeRegion.annualDiscountPercent}% off): ${formatMoney(primaryPerSeat, activeRegion.currencySymbol)} per employee per month via ${activeRegion.processorName}. For ${effectiveSeats} seats, ${formatMoney(monthlyEquivalentTotal, activeRegion.currencySymbol)} per month billed annually at ${formatMoney(annualBilledTotal, activeRegion.currencySymbol)}.`
      : `${activeRegion.label} monthly pricing: ${formatMoney(primaryPerSeat, activeRegion.currencySymbol)} per employee per month via ${activeRegion.processorName}. For ${effectiveSeats} seats, ${formatMoney(monthlyEquivalentTotal, activeRegion.currencySymbol)} per month.`;

  const handleAdjustSeats = (delta: number) => {
    setSeatCount((prev) =>
      Math.min(
        PRICING_CATALOG.maxEstimatorSeats,
        Math.max(minSeats, prev + delta)
      )
    );
  };

  return (
    <div className="space-y-8">
      {/* Control Bar: Region + Billing Cadence + Team Size Estimator */}
      <div className="rounded-2xl border border-border bg-card p-5 shadow-xs sm:p-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-end">
          {/* Region Selector */}
          <div className="space-y-2 lg:col-span-4">
            <span
              id="pricing-region-label"
              className="block text-xs font-semibold tracking-wider text-muted-foreground uppercase"
            >
              Billing Region &amp; Processor
            </span>
            <div
              role="group"
              aria-labelledby="pricing-region-label"
              className="grid grid-cols-1 gap-2 sm:grid-cols-2"
            >
              {(["ph", "global"] as const).map((regionId) => {
                const cfg = PRICING_CATALOG.regions[regionId];
                const isSelected = region === regionId;
                return (
                  <Button
                    key={regionId}
                    type="button"
                    variant={isSelected ? "default" : "outline"}
                    aria-pressed={isSelected}
                    onClick={() => setRegion(regionId)}
                    className={cn(
                      "min-h-11 min-w-11 justify-center gap-2 px-3.5 text-sm font-semibold",
                      !isSelected && "border-border-strong text-foreground"
                    )}
                  >
                    {regionId === "ph" ? (
                      <Landmark className="size-4 shrink-0" aria-hidden="true" />
                    ) : (
                      <Globe className="size-4 shrink-0" aria-hidden="true" />
                    )}
                    <span>{cfg.shortLabel}</span>
                  </Button>
                );
              })}
            </div>
          </div>

          {/* Billing Cadence Selector */}
          <div className="space-y-2 lg:col-span-4">
            <span
              id="pricing-cadence-label"
              className="block text-xs font-semibold tracking-wider text-muted-foreground uppercase"
            >
              Billing Cadence
            </span>
            <div
              role="group"
              aria-labelledby="pricing-cadence-label"
              className="grid grid-cols-1 gap-2 sm:grid-cols-2"
            >
              <Button
                type="button"
                variant={cadence === "monthly" ? "default" : "outline"}
                aria-pressed={cadence === "monthly"}
                onClick={() => setCadence("monthly")}
                className={cn(
                  "min-h-11 min-w-11 justify-center px-3.5 text-sm font-semibold",
                  cadence !== "monthly" && "border-border-strong text-foreground"
                )}
              >
                Monthly
              </Button>
              <Button
                type="button"
                variant={cadence === "annual" ? "default" : "outline"}
                aria-pressed={cadence === "annual"}
                onClick={() => setCadence("annual")}
                className={cn(
                  "min-h-11 min-w-11 justify-center gap-1.5 px-3.5 text-sm font-semibold",
                  cadence !== "annual" && "border-border-strong text-foreground"
                )}
              >
                <span>Annual</span>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[11px] font-bold",
                    cadence === "annual"
                      ? "bg-white/20 text-white"
                      : "bg-brand-teal-subtle text-accent-foreground"
                  )}
                >
                  -{activeRegion.annualDiscountPercent}%
                </span>
              </Button>
            </div>
          </div>

          {/* Accessible Seat Count Stepper (zero drag slider; WCAG 2.5.7 & 2.5.8) */}
          <div className="space-y-2 lg:col-span-4">
            <span
              id="pricing-seats-label"
              className="block text-xs font-semibold tracking-wider text-muted-foreground uppercase"
            >
              Team Size Estimate ({minSeats}-emp minimum)
            </span>
            <div
              role="group"
              aria-labelledby="pricing-seats-label"
              className="flex flex-wrap items-center gap-2"
            >
              <Button
                type="button"
                variant="outline"
                size="icon"
                disabled={effectiveSeats <= minSeats}
                onClick={() => handleAdjustSeats(-5)}
                aria-label="Decrease employee seat estimate by 5"
                className="min-h-11 min-w-11 border-border-strong"
              >
                <Minus className="size-4" aria-hidden="true" />
              </Button>
              <span className="inline-flex min-h-11 min-w-28 items-center justify-center rounded-lg border border-border bg-surface-subtle px-3 font-mono text-sm font-semibold text-foreground">
                {effectiveSeats} seats
              </span>
              <Button
                type="button"
                variant="outline"
                size="icon"
                disabled={effectiveSeats >= PRICING_CATALOG.maxEstimatorSeats}
                onClick={() => handleAdjustSeats(5)}
                aria-label="Increase employee seat estimate by 5"
                className="min-h-11 min-w-11 border-border-strong"
              >
                <Plus className="size-4" aria-hidden="true" />
              </Button>
              <div className="flex flex-wrap gap-1.5">
                {PRICING_CATALOG.seatPresets.map((preset) => (
                  <Button
                    key={preset}
                    type="button"
                    variant={effectiveSeats === preset ? "secondary" : "ghost"}
                    aria-pressed={effectiveSeats === preset}
                    onClick={() => setSeatCount(preset)}
                    className="min-h-11 min-w-11 px-2.5 font-mono text-xs font-semibold"
                  >
                    {preset}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <Separator className="my-5" />

        {/* Processor & Transparent Fee Strip + Live Announcement */}
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex items-start gap-2.5">
            <Receipt
              className="mt-0.5 size-4 shrink-0 text-brand-teal"
              aria-hidden="true"
            />
            <div className="space-y-0.5 text-xs">
              <p className="font-semibold text-foreground">
                {activeRegion.setupFeeSummary} · {activeRegion.processorSummary}
              </p>
              <p className="text-muted-foreground">{activeRegion.taxHandlingNote}</p>
            </div>
          </div>

          <div
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="rounded-lg border border-border bg-surface-subtle px-3.5 py-2 text-xs font-medium text-foreground"
          >
            <span className="sr-only">{liveSummary}</span>
            <span aria-hidden="true" className="font-mono">
              Est. {effectiveSeats} emp:{" "}
              <strong>
                {formatMoney(monthlyEquivalentTotal, activeRegion.currencySymbol)}/mo
              </strong>
              {cadence === "annual"
                ? ` (${formatMoney(annualBilledTotal, activeRegion.currencySymbol)}/yr)`
                : " billed monthly"}
            </span>
          </div>
        </div>
      </div>

      {/* 3-Door Evaluation Cards (Purely data-driven via EntitlementKey[]) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {PRICING_CATALOG.doors.map((door) => {
          const isPerSeat = door.pricingModel === "regional_per_seat";
          const isZeroCost = door.pricingModel === "zero_cost_sandbox";

          return (
            <Card
              key={door.id}
              className={cn(
                "flex flex-col justify-between border bg-card shadow-xs ring-0",
                door.emphasized
                  ? "border-2 border-brand-indigo shadow-md"
                  : "border-border"
              )}
            >
              <div>
                <CardHeader className="space-y-3 p-6 pb-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Badge
                      variant={door.emphasized ? "default" : "outline"}
                      className={cn(
                        "px-2.5 py-0.5 text-xs font-semibold",
                        door.emphasized
                          ? "bg-primary text-primary-foreground"
                          : "border-border bg-surface-subtle text-foreground"
                      )}
                    >
                      {door.badgeLabel}
                    </Badge>
                    {isPerSeat && activeRegion.introductoryRate && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-brand-teal/40 bg-brand-teal-subtle px-2.5 py-0.5 text-[11px] font-semibold text-accent-foreground">
                        <Sparkles className="size-3" aria-hidden="true" />
                        <span>Founding Partner</span>
                      </span>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <CardTitle className="text-xl font-semibold text-foreground">
                      {door.title}
                    </CardTitle>
                    <CardDescription className="text-sm leading-relaxed text-muted-foreground">
                      {door.tagline}
                    </CardDescription>
                  </div>

                  {/* Dynamic Price Block driven by pricingModel & activeRegion */}
                  <div className="rounded-xl border border-border bg-background p-4">
                    {isZeroCost && (
                      <div className="space-y-1">
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-mono text-3xl font-bold tracking-tight text-foreground">
                            {formatMoney(0, activeRegion.currencySymbol)}
                          </span>
                          <span className="text-xs font-medium text-muted-foreground">
                            / forever · zero signup
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {door.trialWindowLabel}
                        </p>
                      </div>
                    )}

                    {isPerSeat && (
                      <div className="space-y-2">
                        {activeRegion.introductoryRate && introEffectivePerSeat !== null ? (
                          <>
                            <p className="text-xs font-semibold text-brand-teal">
                              {activeRegion.introductoryRate.label} ·{" "}
                              {activeRegion.introductoryRate.durationLabel}
                            </p>
                            <div className="flex flex-wrap items-baseline gap-2">
                              <span className="font-mono text-3xl font-bold tracking-tight text-foreground">
                                {formatMoney(
                                  introEffectivePerSeat,
                                  activeRegion.currencySymbol
                                )}
                              </span>
                              <span className="text-xs font-medium text-muted-foreground">
                                / emp / mo
                              </span>
                              <span className="font-mono text-xs text-muted-foreground line-through">
                                {formatMoney(
                                  standardEffectivePerSeat,
                                  activeRegion.currencySymbol
                                )}{" "}
                                std
                              </span>
                            </div>
                            <p className="text-xs text-muted-foreground">
                              Standard rate{" "}
                              <span className="font-mono font-semibold text-foreground">
                                {formatMoney(
                                  standardEffectivePerSeat,
                                  activeRegion.currencySymbol
                                )}
                                /emp/mo
                              </span>{" "}
                              ({cadence === "annual" ? "20% off annual" : "monthly"}) ·{" "}
                              {minSeats}-emp min (
                              <span className="font-mono font-semibold text-foreground">
                                {formatMoney(
                                  monthlyEquivalentTotal,
                                  activeRegion.currencySymbol
                                )}
                                /mo
                              </span>{" "}
                              for {effectiveSeats} seats)
                            </p>
                          </>
                        ) : (
                          <>
                            <p className="text-xs font-semibold text-brand-teal">
                              All-in Global Rate · {activeRegion.processorName}
                            </p>
                            <div className="flex flex-wrap items-baseline gap-2">
                              <span className="font-mono text-3xl font-bold tracking-tight text-foreground">
                                {formatMoney(
                                  standardEffectivePerSeat,
                                  activeRegion.currencySymbol
                                )}
                              </span>
                              <span className="text-xs font-medium text-muted-foreground">
                                / emp / mo ({activeRegion.currencyCode})
                              </span>
                            </div>
                            <p className="text-xs text-muted-foreground">
                              {minSeats}-emp min (
                              <span className="font-mono font-semibold text-foreground">
                                {formatMoney(
                                  monthlyEquivalentTotal,
                                  activeRegion.currencySymbol
                                )}
                                /mo
                              </span>{" "}
                              for {effectiveSeats} seats ·{" "}
                              {cadence === "annual"
                                ? `${activeRegion.annualDiscountPercent}% off annual`
                                : "billed monthly"}
                              )
                            </p>
                          </>
                        )}
                        <p className="pt-0.5 text-xs font-medium text-foreground">
                          {door.trialWindowLabel}
                        </p>
                      </div>
                    )}

                    {door.pricingModel === "assisted_rollout" && (
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-baseline gap-1.5">
                          <span className="font-mono text-2xl font-bold tracking-tight text-foreground">
                            {formatMoney(primaryPerSeat, activeRegion.currencySymbol)}
                          </span>
                          <span className="text-xs font-medium text-muted-foreground">
                            / emp / mo + guided migration
                          </span>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {door.trialWindowLabel}
                        </p>
                      </div>
                    )}
                  </div>
                </CardHeader>

                <CardContent className="space-y-3 px-6 pb-6">
                  <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    Included Capabilities
                  </p>
                  <ul className="space-y-2.5">
                    {door.includedEntitlements.map((entitlementKey) => {
                      const entitlement = ENTITLEMENT_CATALOG[entitlementKey];
                      return (
                        <li
                          key={entitlement.key}
                          className="flex items-start gap-2.5 text-sm"
                        >
                          <Check
                            className="mt-0.5 size-4 shrink-0 text-brand-teal"
                            aria-hidden="true"
                          />
                          <div className="space-y-0.5">
                            <span className="block font-medium text-foreground">
                              {entitlement.label}
                            </span>
                            <span className="block text-xs leading-relaxed text-muted-foreground">
                              {entitlement.detail}
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </CardContent>
              </div>

              <CardFooter className="flex flex-col items-stretch gap-2.5 border-t border-border bg-surface-subtle/50 p-6">
                <Link
                  href={door.ctaHref}
                  className={cn(
                    buttonVariants({
                      variant: door.emphasized ? "default" : "outline",
                    }),
                    "min-h-11 min-w-11 w-full justify-center gap-2 px-4 text-sm font-semibold",
                    !door.emphasized && "border-border-strong text-foreground"
                  )}
                >
                  <span>{door.ctaLabel}</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
                <p className="text-center text-xs text-muted-foreground">
                  {door.limitsSummary}
                </p>
              </CardFooter>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
