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
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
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
      {/* Clean Calculator Bar */}
      <div className="overflow-hidden rounded-xl border border-border/70 bg-card shadow-xs">
        <div className="grid grid-cols-1 gap-6 p-6 lg:grid-cols-12 lg:items-end">
          {/* Region Selector */}
          <div className="space-y-2 lg:col-span-4">
            <span
              id="pricing-region-label"
              className="block text-xs font-semibold text-muted-foreground"
            >
              Billing region
            </span>
            <div
              role="group"
              aria-labelledby="pricing-region-label"
              className="grid grid-cols-2 gap-2"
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
                      "min-h-11 min-w-11 justify-center gap-2 rounded-lg px-3 text-sm font-semibold",
                      !isSelected &&
                        "border-border-strong bg-card text-foreground"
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
              className="block text-xs font-semibold text-muted-foreground"
            >
              Billing cadence
            </span>
            <div
              role="group"
              aria-labelledby="pricing-cadence-label"
              className="grid grid-cols-2 gap-2"
            >
              <Button
                type="button"
                variant={cadence === "monthly" ? "default" : "outline"}
                aria-pressed={cadence === "monthly"}
                onClick={() => setCadence("monthly")}
                className={cn(
                  "min-h-11 min-w-11 justify-center rounded-lg px-3 text-sm font-semibold",
                  cadence !== "monthly" &&
                    "border-border-strong bg-card text-foreground"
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
                  "min-h-11 min-w-11 justify-center gap-1.5 rounded-lg px-3 text-sm font-semibold",
                  cadence !== "annual" &&
                    "border-border-strong bg-card text-foreground"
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
              className="block text-xs font-semibold text-muted-foreground"
            >
              Team size ({minSeats}-seat minimum)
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
                className="min-h-11 min-w-11 rounded-lg border-border-strong bg-card"
              >
                <Minus className="size-4" aria-hidden="true" />
              </Button>
              <span className="inline-flex min-h-11 min-w-24 items-center justify-center rounded-lg bg-muted/60 px-3 font-mono text-sm font-semibold text-foreground tabular-nums">
                {effectiveSeats} seats
              </span>
              <Button
                type="button"
                variant="outline"
                size="icon"
                disabled={effectiveSeats >= PRICING_CATALOG.maxEstimatorSeats}
                onClick={() => handleAdjustSeats(5)}
                aria-label="Increase employee seat estimate by 5"
                className="min-h-11 min-w-11 rounded-lg border-border-strong bg-card"
              >
                <Plus className="size-4" aria-hidden="true" />
              </Button>
              <div className="flex flex-wrap gap-1">
                {PRICING_CATALOG.seatPresets.map((preset) => (
                  <Button
                    key={preset}
                    type="button"
                    variant={effectiveSeats === preset ? "secondary" : "ghost"}
                    aria-pressed={effectiveSeats === preset}
                    onClick={() => setSeatCount(preset)}
                    className="min-h-11 min-w-11 rounded-lg px-2.5 font-mono text-xs font-semibold"
                  >
                    {preset}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Processor Note + Live Calculated Estimate */}
        <div className="flex flex-col gap-3 border-t border-border/60 bg-muted/30 px-6 py-4 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-2.5 text-xs text-muted-foreground">
            <Receipt
              className="size-4 shrink-0 text-brand-teal"
              aria-hidden="true"
            />
            <span>
              <strong className="font-semibold text-foreground">
                {activeRegion.setupFeeSummary}
              </strong>{" "}
              · {activeRegion.taxHandlingNote}
            </span>
          </div>

          <div
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="shrink-0 text-sm text-foreground tabular-nums"
          >
            <span className="sr-only">{liveSummary}</span>
            <span aria-hidden="true">
              <span className="text-xs text-muted-foreground">
                Est. {effectiveSeats} seats:{" "}
              </span>
              <strong className="font-semibold">
                {formatMoney(monthlyEquivalentTotal, activeRegion.currencySymbol)}
                /mo
              </strong>
              <span className="text-xs text-muted-foreground">
                {cadence === "annual"
                  ? ` (${formatMoney(annualBilledTotal, activeRegion.currencySymbol)}/yr)`
                  : " billed monthly"}
              </span>
            </span>
          </div>
        </div>
      </div>

      {/* Crisp 3-Door Evaluation Strip (Driven strictly by EntitlementKey[]) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 lg:gap-8">
        {PRICING_CATALOG.doors.map((door) => {
          const isPerSeat = door.pricingModel === "regional_per_seat";
          const isZeroCost = door.pricingModel === "zero_cost_sandbox";

          return (
            <article
              key={door.id}
              className={cn(
                "flex flex-col justify-between overflow-hidden rounded-xl border bg-card",
                door.emphasized
                  ? "border-brand-indigo shadow-sm ring-1 ring-brand-indigo/15"
                  : "border-border/70"
              )}
            >
              <div className="space-y-6 p-6">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={cn(
                        "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold",
                        door.emphasized
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-foreground"
                      )}
                    >
                      {door.badgeLabel}
                    </span>
                    {isPerSeat && activeRegion.introductoryRate && (
                      <span className="text-xs font-semibold text-brand-teal">
                        Founding Partner Rate
                      </span>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <h3 className="font-heading text-xl font-semibold text-foreground">
                      {door.title}
                    </h3>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      {door.tagline}
                    </p>
                  </div>
                </div>

                {/* Clean Price Display (Zero nested box) */}
                <div className="space-y-1.5 border-y border-border/60 py-5">
                  {isZeroCost && (
                    <>
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-3xl font-bold tracking-tight text-foreground tabular-nums">
                          {formatMoney(0, activeRegion.currencySymbol)}
                        </span>
                        <span className="text-xs font-medium text-muted-foreground">
                          forever · no signup
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {door.trialWindowLabel}
                      </p>
                    </>
                  )}

                  {isPerSeat && (
                    <>
                      {activeRegion.introductoryRate &&
                      introEffectivePerSeat !== null ? (
                        <>
                          <div className="flex flex-wrap items-baseline gap-2">
                            <span className="text-3xl font-bold tracking-tight text-foreground tabular-nums">
                              {formatMoney(
                                introEffectivePerSeat,
                                activeRegion.currencySymbol
                              )}
                            </span>
                            <span className="text-xs font-medium text-muted-foreground">
                              / emp / mo
                            </span>
                            <span className="text-xs text-muted-foreground line-through tabular-nums">
                              {formatMoney(
                                standardEffectivePerSeat,
                                activeRegion.currencySymbol
                              )}
                            </span>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            12-month Founding Partner lock ·{" "}
                            <strong className="font-semibold text-foreground tabular-nums">
                              {formatMoney(
                                monthlyEquivalentTotal,
                                activeRegion.currencySymbol
                              )}
                              /mo
                            </strong>{" "}
                            for {effectiveSeats} seats
                          </p>
                        </>
                      ) : (
                        <>
                          <div className="flex flex-wrap items-baseline gap-2">
                            <span className="text-3xl font-bold tracking-tight text-foreground tabular-nums">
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
                            {minSeats}-seat min ·{" "}
                            <strong className="font-semibold text-foreground tabular-nums">
                              {formatMoney(
                                monthlyEquivalentTotal,
                                activeRegion.currencySymbol
                              )}
                              /mo
                            </strong>{" "}
                            for {effectiveSeats} seats
                          </p>
                        </>
                      )}
                      <p className="text-xs font-medium text-brand-teal">
                        {door.trialWindowLabel}
                      </p>
                    </>
                  )}

                  {door.pricingModel === "assisted_rollout" && (
                    <>
                      <div className="flex flex-wrap items-baseline gap-1.5">
                        <span className="text-3xl font-bold tracking-tight text-foreground tabular-nums">
                          {formatMoney(
                            primaryPerSeat,
                            activeRegion.currencySymbol
                          )}
                        </span>
                        <span className="text-xs font-medium text-muted-foreground">
                          / emp / mo + guided pilot
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {door.trialWindowLabel}
                      </p>
                    </>
                  )}
                </div>

                {/* Concise Entitlement List */}
                <ul className="space-y-2.5">
                  {door.includedEntitlements.map((entitlementKey) => {
                    const entitlement = ENTITLEMENT_CATALOG[entitlementKey];
                    return (
                      <li
                        key={entitlement.key}
                        className="flex items-start gap-2.5 text-sm text-foreground"
                      >
                        <Check
                          className="mt-0.5 size-4 shrink-0 text-brand-teal"
                          aria-hidden="true"
                        />
                        <span>{entitlement.label}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div className="flex flex-col gap-2.5 border-t border-border/60 bg-muted/30 p-6">
                <Link
                  href={door.ctaHref}
                  className={cn(
                    buttonVariants({
                      variant: door.emphasized ? "default" : "outline",
                    }),
                    "min-h-11 min-w-11 w-full justify-center gap-2 rounded-lg px-4 text-sm font-semibold",
                    !door.emphasized &&
                      "border-border-strong bg-card text-foreground"
                  )}
                >
                  <span>{door.ctaLabel}</span>
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
                <p className="text-center text-xs text-muted-foreground">
                  {door.limitsSummary}
                </p>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
