"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Globe,
  PauseCircle,
  PlayCircle,
  Plus,
  Search,
  ShieldAlert,
  SlidersHorizontal,
} from "lucide-react";
import {
  useSuperadminState,
  type SuperadminControlNotice,
} from "@/components/superadmin/superadmin-state-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  SETUP_TIMEZONE_OPTIONS,
  SETUP_TIMEZONE_SELECT_ITEMS,
  type SetupTimezoneId,
} from "@/lib/fixtures/org-setup";
import {
  DEFAULT_GUIDED_PILOT_DAYS,
  GB_BYTES,
  MB_BYTES,
  type EntitlementOverridesJson,
  type PlatformEntitlementStatus,
  type PlatformJurisdiction,
  type PlatformTenantRecord,
  type SubscriptionBillingInterval,
  type SubscriptionCurrency,
} from "@/lib/fixtures/superadmin";
import { formatPlatformStorageBytes } from "@/lib/superadmin/control-plane";
import { cn } from "@/lib/utils";
import { formatBytesReadable } from "@/lib/workspace/self-service";

export interface SuperadminTenantsTabProps {
  readonly onNotice: (notice: SuperadminControlNotice) => void;
}

const STATUS_FILTER_ITEMS: Record<string, string> = {
  ALL: "All lifecycle states",
  SUBSCRIBED_ACTIVE: "SUBSCRIBED_ACTIVE",
  GUIDED_PILOT: "GUIDED_PILOT",
  TRIAL_ACTIVE: "TRIAL_ACTIVE",
  PAST_DUE_GRACE: "PAST_DUE_GRACE",
  READ_ONLY_ARCHIVE: "READ_ONLY_ARCHIVE",
  SUSPENDED: "SUSPENDED",
  SANDBOX: "SANDBOX",
};

const PROVIDER_FILTER_ITEMS: Record<string, string> = {
  ALL: "All billing providers",
  HITPAY: "HITPAY",
  PADDLE: "PADDLE",
  OFFLINE_INVOICE: "OFFLINE_INVOICE",
};

const JURISDICTION_ITEMS: Record<PlatformJurisdiction, string> = {
  PH: "Philippines (DOLE / RA 10173)",
  GLOBAL: "Global Remote",
};

const CURRENCY_ITEMS: Record<SubscriptionCurrency, string> = {
  PHP: "PHP (Philippine Peso)",
  USD: "USD (US Dollar)",
};

const INTERVAL_ITEMS: Record<SubscriptionBillingInterval, string> = {
  MONTHLY: "Monthly Billing",
  ANNUAL: "Annual Billing",
};

function getEntitlementBadgeClasses(status: PlatformEntitlementStatus): string {
  switch (status) {
    case "SUBSCRIBED_ACTIVE":
      return "border-status-working-border bg-status-working-bg text-status-working-fg";
    case "GUIDED_PILOT":
      return "border-brand-indigo/35 bg-brand-indigo-subtle text-brand-indigo";
    case "TRIAL_ACTIVE":
      return "border-brand-teal/35 bg-brand-teal-subtle text-accent-foreground";
    case "PAST_DUE_GRACE":
    case "READ_ONLY_ARCHIVE":
      return "border-status-break-border bg-status-break-bg text-status-break-fg";
    case "SUSPENDED":
      return "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg";
    case "SANDBOX":
      return "border-border bg-surface-subtle text-muted-foreground";
  }
}

function daysBetweenUtc(fromUtc: string, toUtc: string): number {
  const fromMs = Date.parse(fromUtc);
  const toMs = Date.parse(toUtc);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0;
  return Math.max(0, Math.ceil((toMs - fromMs) / (24 * 60 * 60 * 1000)));
}

export function SuperadminTenantsTab({ onNotice }: SuperadminTenantsTabProps) {
  const {
    tenants,
    referenceNowIsoUtc,
    provisionGuidedPilot,
    activateOfflineInvoice,
    toggleTenantSuspension,
    probeTenantPiiSnooping,
  } = useSuperadminState();

  const [searchQuery, setSearchQuery] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<string>("ALL");
  const [providerFilter, setProviderFilter] = React.useState<string>("ALL");

  // Sheet 1: Provision Guided Pilot
  const [pilotSheetOpen, setPilotSheetOpen] = React.useState(false);
  const [pilotOrgName, setPilotOrgName] = React.useState("");
  const [pilotOrgSlug, setPilotOrgSlug] = React.useState("");
  const [pilotJurisdiction, setPilotJurisdiction] =
    React.useState<PlatformJurisdiction>("PH");
  const [pilotTimezone, setPilotTimezone] =
    React.useState<SetupTimezoneId>("Asia/Manila");
  const [pilotFounderEmail, setPilotFounderEmail] = React.useState("");
  const [pilotCorporateDomain, setPilotCorporateDomain] = React.useState("");
  const [pilotMaxSeats, setPilotMaxSeats] = React.useState("75");
  const [pilotStorageGb, setPilotStorageGb] = React.useState("30");
  const [pilotMaxFileMb, setPilotMaxFileMb] = React.useState("10");
  const [pilotMaxEmails, setPilotMaxEmails] = React.useState("5000");
  const [pilotDurationDays, setPilotDurationDays] = React.useState(
    String(DEFAULT_GUIDED_PILOT_DAYS)
  );
  const [pilotFormError, setPilotFormError] = React.useState<string | null>(
    null
  );

  // Sheet 2: Activate Offline Invoice & ent_overrides_json
  const [invoiceTarget, setInvoiceTarget] =
    React.useState<PlatformTenantRecord | null>(null);
  const [invoiceRef, setInvoiceRef] = React.useState("");
  const [invoiceCurrency, setInvoiceCurrency] =
    React.useState<SubscriptionCurrency>("PHP");
  const [invoiceInterval, setInvoiceInterval] =
    React.useState<SubscriptionBillingInterval>("ANNUAL");
  const [invoiceSeatQty, setInvoiceSeatQty] = React.useState("100");
  const [invoiceMaxSeats, setInvoiceMaxSeats] = React.useState("100");
  const [invoiceStorageGb, setInvoiceStorageGb] = React.useState("50");
  const [invoiceMaxFileMb, setInvoiceMaxFileMb] = React.useState("10");
  const [invoiceMaxEmails, setInvoiceMaxEmails] = React.useState("10000");
  const [overrideRate, setOverrideRate] = React.useState("");
  const [overrideLockedMonths, setOverrideLockedMonths] = React.useState("");
  const [overrideContractRef, setOverrideContractRef] = React.useState("");
  const [overrideNotes, setOverrideNotes] = React.useState("");
  const [invoiceFormError, setInvoiceFormError] = React.useState<string | null>(
    null
  );

  // Dialog 3: Suspend / Reactivate Tenant (confirmationChecked ALWAYS starts false)
  const [suspendTarget, setSuspendTarget] =
    React.useState<PlatformTenantRecord | null>(null);
  const [suspendReason, setSuspendReason] = React.useState("");
  const [suspendConfirmed, setSuspendConfirmed] = React.useState(false);
  const [suspendFormError, setSuspendFormError] = React.useState<string | null>(
    null
  );

  const filteredTenants = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tenants.filter((tenant) => {
      if (
        statusFilter !== "ALL" &&
        tenant.entitlements.ent_status !== statusFilter
      ) {
        return false;
      }
      if (
        providerFilter !== "ALL" &&
        tenant.subscription.sub_provider !== providerFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        tenant.org_name.toLowerCase().includes(q) ||
        tenant.org_slug.toLowerCase().includes(q) ||
        (tenant.domain.dmn_hostname ?? "").toLowerCase().includes(q) ||
        tenant.org_primary_owner_email.toLowerCase().includes(q)
      );
    });
  }, [tenants, searchQuery, statusFilter, providerFilter]);

  const openPilotSheet = () => {
    setPilotOrgName("");
    setPilotOrgSlug("");
    setPilotJurisdiction("PH");
    setPilotTimezone("Asia/Manila");
    setPilotFounderEmail("");
    setPilotCorporateDomain("");
    setPilotMaxSeats("75");
    setPilotStorageGb("30");
    setPilotMaxFileMb("10");
    setPilotMaxEmails("5000");
    setPilotDurationDays(String(DEFAULT_GUIDED_PILOT_DAYS));
    setPilotFormError(null);
    setPilotSheetOpen(true);
  };

  const handleSubmitPilot = (event: React.FormEvent) => {
    event.preventDefault();
    setPilotFormError(null);

    const maxSeats = Number.parseInt(pilotMaxSeats, 10);
    const storageGb = Number.parseFloat(pilotStorageGb);
    const maxFileMb = Number.parseFloat(pilotMaxFileMb);
    const maxEmails = Number.parseInt(pilotMaxEmails, 10);
    const durationDays = Number.parseInt(pilotDurationDays, 10);

    const result = provisionGuidedPilot({
      orgName: pilotOrgName,
      orgSlug: pilotOrgSlug,
      jurisdiction: pilotJurisdiction,
      defaultTimezone: pilotTimezone,
      founderEmail: pilotFounderEmail,
      corporateDomain: pilotCorporateDomain,
      maxActiveEmployees: maxSeats,
      maxStorageBytes: Math.round(storageGb * GB_BYTES),
      maxFileBytes: Math.round(maxFileMb * MB_BYTES),
      maxOutboundEmails: maxEmails,
      durationDays,
    });

    if (!result.ok) {
      setPilotFormError(`${result.code}: ${result.message}`);
      onNotice({
        tone: "error",
        httpStatus: result.httpStatus,
        code: result.code,
        message: result.message,
      });
      return;
    }

    setPilotSheetOpen(false);
    onNotice({
      tone: "success",
      httpStatus: result.httpStatus,
      code: result.code,
      auditId: result.auditRecord.aud_id,
      message: result.message,
    });
  };

  const openOfflineInvoiceSheet = (tenant: PlatformTenantRecord) => {
    setInvoiceTarget(tenant);
    setInvoiceRef(
      tenant.subscription.sub_invoice_ref?.startsWith("BANK-")
        ? tenant.subscription.sub_invoice_ref
        : `BANK-${tenant.org_slug.toUpperCase()}-2026`
    );
    setInvoiceCurrency(tenant.subscription.sub_currency);
    setInvoiceInterval(tenant.subscription.sub_billing_interval);
    setInvoiceSeatQty(String(tenant.subscription.sub_seat_quantity));
    setInvoiceMaxSeats(String(tenant.entitlements.ent_max_active_employees));
    setInvoiceStorageGb(
      String(
        Math.max(
          1,
          Math.round(tenant.entitlements.ent_max_storage_bytes / GB_BYTES)
        )
      )
    );
    setInvoiceMaxFileMb(
      String(
        Math.max(
          1,
          Math.round(tenant.entitlements.ent_max_file_bytes / MB_BYTES)
        )
      )
    );
    setInvoiceMaxEmails(String(tenant.entitlements.ent_max_outbound_emails));
    const existingOv = tenant.entitlements.ent_overrides_json;
    setOverrideRate(
      existingOv?.grandfathered_unit_rate !== undefined
        ? String(existingOv.grandfathered_unit_rate)
        : ""
    );
    setOverrideLockedMonths(
      existingOv?.locked_months !== undefined
        ? String(existingOv.locked_months)
        : ""
    );
    setOverrideContractRef(existingOv?.contract_ref ?? "");
    setOverrideNotes(existingOv?.notes ?? "");
    setInvoiceFormError(null);
  };

  const draftOverridesObject = React.useMemo<EntitlementOverridesJson | null>(() => {
    const rateNum =
      overrideRate.trim().length > 0 ? Number(overrideRate.trim()) : undefined;
    const monthsNum =
      overrideLockedMonths.trim().length > 0
        ? Number.parseInt(overrideLockedMonths.trim(), 10)
        : undefined;
    const contractRef = overrideContractRef.trim() || undefined;
    const notes = overrideNotes.trim() || undefined;

    if (
      rateNum === undefined &&
      monthsNum === undefined &&
      contractRef === undefined &&
      notes === undefined
    ) {
      return null;
    }

    return {
      ...(rateNum !== undefined ? { grandfathered_unit_rate: rateNum } : {}),
      ...(rateNum !== undefined ? { currency: invoiceCurrency } : {}),
      ...(monthsNum !== undefined ? { locked_months: monthsNum } : {}),
      ...(contractRef ? { contract_ref: contractRef } : {}),
      ...(notes ? { notes } : {}),
    };
  }, [
    overrideRate,
    overrideLockedMonths,
    overrideContractRef,
    overrideNotes,
    invoiceCurrency,
  ]);

  const handleSubmitOfflineInvoice = (event: React.FormEvent) => {
    event.preventDefault();
    if (!invoiceTarget) return;
    setInvoiceFormError(null);

    const result = activateOfflineInvoice(invoiceTarget.org_id, {
      invoiceRef,
      currency: invoiceCurrency,
      billingInterval: invoiceInterval,
      seatQuantity: Number.parseInt(invoiceSeatQty, 10),
      maxActiveEmployees: Number.parseInt(invoiceMaxSeats, 10),
      maxStorageBytes: Math.round(Number.parseFloat(invoiceStorageGb) * GB_BYTES),
      maxFileBytes: Math.round(Number.parseFloat(invoiceMaxFileMb) * MB_BYTES),
      maxOutboundEmails: Number.parseInt(invoiceMaxEmails, 10),
      overrides: draftOverridesObject,
    });

    if (!result.ok) {
      setInvoiceFormError(`${result.code}: ${result.message}`);
      onNotice({
        tone: "error",
        httpStatus: result.httpStatus,
        code: result.code,
        message: result.message,
      });
      return;
    }

    setInvoiceTarget(null);
    onNotice({
      tone: "success",
      httpStatus: result.httpStatus,
      code: result.code,
      auditId: result.auditRecord.aud_id,
      message: result.message,
    });
  };

  const openSuspendDialog = (tenant: PlatformTenantRecord) => {
    setSuspendTarget(tenant);
    setSuspendReason("");
    setSuspendConfirmed(false);
    setSuspendFormError(null);
  };

  const handleSubmitSuspension = (event: React.FormEvent) => {
    event.preventDefault();
    if (!suspendTarget) return;
    setSuspendFormError(null);

    const nextAction: "SUSPEND" | "REACTIVATE" =
      suspendTarget.entitlements.ent_status === "SUSPENDED"
        ? "REACTIVATE"
        : "SUSPEND";

    const result = toggleTenantSuspension({
      orgId: suspendTarget.org_id,
      nextAction,
      reason: suspendReason,
      confirmationChecked: suspendConfirmed,
    });

    if (!result.ok) {
      setSuspendFormError(`${result.code}: ${result.message}`);
      onNotice({
        tone: "error",
        httpStatus: result.httpStatus,
        code: result.code,
        message: result.message,
      });
      return;
    }

    setSuspendTarget(null);
    onNotice({
      tone: "success",
      httpStatus: result.httpStatus,
      code: result.code,
      auditId: result.auditRecord.aud_id,
      message: result.message,
    });
  };

  const handleRowPiiProbe = (tenant: PlatformTenantRecord) => {
    const outcome = probeTenantPiiSnooping({
      targetOrgId: tenant.org_id,
      resourceType: "VAULT_201_BINARY",
    });

    if ("auditRecord" in outcome) {
      onNotice({
        tone: "error",
        httpStatus: outcome.httpStatus,
        code: outcome.code,
        auditId: outcome.auditRecord.aud_id,
        message: outcome.message,
      });
    } else {
      onNotice({
        tone: "error",
        httpStatus: outcome.httpStatus,
        code: outcome.code,
        message: outcome.message,
      });
    }
  };

  return (
    <div className="space-y-4">
      <Card className="border border-border/80 bg-card shadow-xs ring-0">
        <CardHeader className="gap-4 border-b border-border/60 pb-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <CardTitle className="text-base font-semibold text-foreground">
                Multi-Tenant Directory &amp; Entitlement Lifecycle
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Govern tenant lifecycle states, numeric{" "}
                <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px] text-foreground">
                  organization_entitlements
                </code>{" "}
                limits, and contract{" "}
                <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px] text-foreground">
                  ent_overrides_json
                </code>{" "}
                grandfathering with zero hardcoded plan tiers and zero access to
                tenant 201 files.
              </CardDescription>
            </div>

            <Button
              type="button"
              onClick={openPilotSheet}
              className="min-h-11 min-w-11 shrink-0 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold"
            >
              <Plus className="size-4" aria-hidden="true" />
              <span>Provision 30-Day Guided Pilot</span>
            </Button>
          </div>

          {/* Search and Filter Controls */}
          <div className="grid gap-3 md:grid-cols-3">
            <div className="relative">
              <label htmlFor="tenant-directory-search" className="sr-only">
                Search organizations by name, slug, or domain
              </label>
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                id="tenant-directory-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search org name, slug, or domain…"
                className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background py-2 pr-3 pl-9 text-xs text-foreground placeholder:text-muted-foreground"
              />
            </div>

            <div>
              <label htmlFor="tenant-status-filter" className="sr-only">
                Filter by entitlement status
              </label>
              <Select
                items={STATUS_FILTER_ITEMS}
                value={statusFilter}
                onValueChange={(value) => setStatusFilter(value ?? "ALL")}
              >
                <SelectTrigger
                  id="tenant-status-filter"
                  aria-label="Filter by entitlement status"
                  className="min-h-11 w-full scroll-mt-24 rounded-lg border-border-strong bg-background px-3 text-xs font-medium text-foreground"
                >
                  <SlidersHorizontal
                    className="size-3.5 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <SelectValue placeholder="All lifecycle states" />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(STATUS_FILTER_ITEMS).map(([val, label]) => (
                    <SelectItem key={val} value={val}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <label htmlFor="tenant-provider-filter" className="sr-only">
                Filter by billing provider
              </label>
              <Select
                items={PROVIDER_FILTER_ITEMS}
                value={providerFilter}
                onValueChange={(value) => setProviderFilter(value ?? "ALL")}
              >
                <SelectTrigger
                  id="tenant-provider-filter"
                  aria-label="Filter by billing provider"
                  className="min-h-11 w-full scroll-mt-24 rounded-lg border-border-strong bg-background px-3 text-xs font-medium text-foreground"
                >
                  <CreditCard
                    className="size-3.5 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <SelectValue placeholder="All billing providers" />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(PROVIDER_FILTER_ITEMS).map(([val, label]) => (
                    <SelectItem key={val} value={val}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="border-b border-border/70 bg-surface-subtle/50 hover:bg-surface-subtle/50">
                <TableHead className="px-4 py-3 text-xs font-semibold text-muted-foreground">
                  Organization
                </TableHead>
                <TableHead className="px-4 py-3 text-xs font-semibold text-muted-foreground">
                  Lifecycle (ent_status)
                </TableHead>
                <TableHead className="px-4 py-3 text-xs font-semibold text-muted-foreground">
                  Billing Provider
                </TableHead>
                <TableHead className="px-4 py-3 text-xs font-semibold text-muted-foreground">
                  Seats / Storage
                </TableHead>
                <TableHead className="px-4 py-3 text-xs font-semibold text-muted-foreground">
                  Domain &amp; Overrides
                </TableHead>
                <TableHead className="px-4 py-3 text-right text-xs font-semibold text-muted-foreground">
                  Control Actions
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredTenants.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className="px-4 py-8 text-center text-xs text-muted-foreground"
                  >
                    No organizations match the active search or lifecycle
                    filters.
                  </TableCell>
                </TableRow>
              ) : (
                filteredTenants.map((tenant) => {
                  const ent = tenant.entitlements;
                  const isSuspended = ent.ent_status === "SUSPENDED";
                  const daysLeft =
                    ent.ent_status === "READ_ONLY_ARCHIVE" &&
                    ent.ent_archive_purge_at_utc
                      ? daysBetweenUtc(
                          referenceNowIsoUtc,
                          ent.ent_archive_purge_at_utc
                        )
                      : ent.ent_expires_at_utc &&
                          (ent.ent_status === "TRIAL_ACTIVE" ||
                            ent.ent_status === "GUIDED_PILOT")
                        ? daysBetweenUtc(
                            referenceNowIsoUtc,
                            ent.ent_expires_at_utc
                          )
                        : null;

                  return (
                    <TableRow
                      key={tenant.org_id}
                      className="border-b border-border/60"
                    >
                      <TableCell className="px-4 py-3.5 align-top whitespace-normal">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-semibold text-foreground">
                              {tenant.org_name}
                            </span>
                            {tenant.org_is_sandbox && (
                              <Badge
                                variant="outline"
                                className="rounded-full border-border px-2 py-0 text-[10px] font-semibold text-muted-foreground"
                              >
                                Sandbox Protected
                              </Badge>
                            )}
                          </div>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {tenant.org_slug} · {tenant.org_jurisdiction} ·{" "}
                            {tenant.org_default_timezone}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            Owner: {tenant.org_primary_owner_email}
                          </p>
                        </div>
                      </TableCell>

                      <TableCell className="px-4 py-3.5 align-top whitespace-normal">
                        <div className="space-y-1.5">
                          <Badge
                            variant="secondary"
                            className={cn(
                              "rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold",
                              getEntitlementBadgeClasses(ent.ent_status)
                            )}
                          >
                            {ent.ent_status}
                          </Badge>
                          {ent.ent_trial_extended && (
                            <p className="font-mono text-[10px] font-medium text-accent-foreground">
                              ent_trial_extended = true
                            </p>
                          )}
                          {daysLeft !== null && (
                            <p className="text-[11px] text-muted-foreground tabular-nums">
                              {ent.ent_status === "READ_ONLY_ARCHIVE"
                                ? `Archive purge TTL: ${daysLeft}d remaining`
                                : `Expires in ${daysLeft}d`}
                            </p>
                          )}
                          {tenant.org_suspended_reason && (
                            <p className="max-w-44 text-[11px] text-status-overbreak-fg">
                              {tenant.org_suspended_reason}
                            </p>
                          )}
                        </div>
                      </TableCell>

                      <TableCell className="px-4 py-3.5 align-top whitespace-normal">
                        <div className="space-y-1">
                          <Badge
                            variant="outline"
                            className="rounded-full border-border px-2.5 py-0.5 font-mono text-[11px] font-medium text-foreground"
                          >
                            {tenant.subscription.sub_provider}
                          </Badge>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {tenant.subscription.sub_currency} ·{" "}
                            {tenant.subscription.sub_billing_interval}
                          </p>
                          {tenant.subscription.sub_invoice_ref && (
                            <p className="font-mono text-[10px] text-muted-foreground">
                              {tenant.subscription.sub_invoice_ref}
                            </p>
                          )}
                        </div>
                      </TableCell>

                      <TableCell className="px-4 py-3.5 align-top whitespace-normal">
                        <div className="space-y-1 tabular-nums">
                          <p className="text-xs font-semibold text-foreground">
                            {tenant.org_active_employee_count} /{" "}
                            {ent.ent_max_active_employees} seats
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {formatPlatformStorageBytes(
                              tenant.org_storage_used_bytes
                            )}{" "}
                            /{" "}
                            {formatPlatformStorageBytes(
                              ent.ent_max_storage_bytes
                            )}
                          </p>
                          <p className="font-mono text-[10px] text-muted-foreground">
                            Max file: {formatBytesReadable(ent.ent_max_file_bytes)}
                          </p>
                        </div>
                      </TableCell>

                      <TableCell className="px-4 py-3.5 align-top whitespace-normal">
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1.5 text-xs">
                            <Globe
                              className="size-3.5 shrink-0 text-brand-teal"
                              aria-hidden="true"
                            />
                            <span className="font-mono text-[11px] font-medium text-foreground">
                              {tenant.domain.dmn_hostname ??
                                "Personal-Email SME"}
                            </span>
                          </div>
                          <Badge
                            variant="outline"
                            className={cn(
                              "rounded-full px-2 py-0 font-mono text-[10px] font-semibold",
                              tenant.domain.dmn_status === "VERIFIED"
                                ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                                : "border-border text-muted-foreground"
                            )}
                          >
                            DNS: {tenant.domain.dmn_status}
                          </Badge>
                          {ent.ent_overrides_json && (
                            <p className="rounded bg-brand-indigo-subtle px-2 py-1 font-mono text-[10px] font-semibold text-brand-indigo">
                              Override:{" "}
                              {ent.ent_overrides_json.currency ??
                                tenant.subscription.sub_currency}{" "}
                              {ent.ent_overrides_json.grandfathered_unit_rate ??
                                "custom"}
                              /seat
                              {ent.ent_overrides_json.locked_months
                                ? ` · ${ent.ent_overrides_json.locked_months}m`
                                : ""}
                            </p>
                          )}
                        </div>
                      </TableCell>

                      <TableCell className="px-4 py-3.5 text-right align-top">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => openOfflineInvoiceSheet(tenant)}
                            className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong px-2.5 text-xs font-medium"
                          >
                            Invoice &amp; Caps
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => openSuspendDialog(tenant)}
                            className={cn(
                              "min-h-11 min-w-11 scroll-mt-24 gap-1 rounded-lg px-2.5 text-xs font-medium",
                              isSuspended
                                ? "border-status-working-border bg-status-working-bg/60 text-status-working-fg"
                                : "border-status-break-border bg-status-break-bg/50 text-status-break-fg"
                            )}
                          >
                            {isSuspended ? (
                              <>
                                <PlayCircle
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                                <span>Reactivate</span>
                              </>
                            ) : (
                              <>
                                <PauseCircle
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                                <span>Suspend</span>
                              </>
                            )}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() => handleRowPiiProbe(tenant)}
                            className="min-h-11 min-w-11 scroll-mt-24 gap-1 rounded-lg border-status-overbreak-border bg-status-overbreak-bg/40 px-2.5 text-xs font-medium text-status-overbreak-fg"
                            aria-label={`Probe 201 and PEME zero-PII boundary for ${tenant.org_name}`}
                          >
                            <ShieldAlert
                              className="size-3.5"
                              aria-hidden="true"
                            />
                            <span>201 Probe</span>
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Sheet 1: Provision 30-Day Guided Pilot */}
      <Sheet open={pilotSheetOpen} onOpenChange={setPilotSheetOpen}>
        <SheetContent
          side="right"
          className="w-full max-w-lg overflow-y-auto bg-card p-0 text-card-foreground sm:max-w-lg"
        >
          <SheetHeader className="border-b border-border/60 px-6 py-5 pr-12">
            <SheetTitle className="text-lg font-semibold text-foreground">
              Provision Guided Pilot Organization
            </SheetTitle>
            <SheetDescription className="text-xs leading-relaxed text-muted-foreground">
              Create a new tenant with structured{" "}
              <code className="font-mono text-foreground">
                organization_entitlements
              </code>{" "}
              (GUIDED_PILOT, 7–90 days, default 30 days) and individual founder
              accountability.
            </SheetDescription>
          </SheetHeader>

          <form
            onSubmit={handleSubmitPilot}
            className="flex flex-1 flex-col justify-between"
          >
            <div className="space-y-4 px-6 py-5">
              {pilotFormError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs font-medium text-status-overbreak-fg"
                >
                  <AlertTriangle
                    className="mt-0.5 size-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{pilotFormError}</span>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <label
                    htmlFor="pilot-org-name"
                    className="text-xs font-semibold text-foreground"
                  >
                    Organization Legal Name
                  </label>
                  <input
                    id="pilot-org-name"
                    type="text"
                    required
                    value={pilotOrgName}
                    onChange={(e) => setPilotOrgName(e.target.value)}
                    placeholder="Visayas Contact Center Corp."
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background px-3 text-xs text-foreground"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="pilot-org-slug"
                    className="text-xs font-semibold text-foreground"
                  >
                    Organization Slug
                  </label>
                  <input
                    id="pilot-org-slug"
                    type="text"
                    required
                    value={pilotOrgSlug}
                    onChange={(e) => setPilotOrgSlug(e.target.value)}
                    placeholder="visayas-contact"
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background px-3 font-mono text-xs text-foreground"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="pilot-duration-days"
                    className="text-xs font-semibold text-foreground"
                  >
                    Pilot Duration (7–90 Days)
                  </label>
                  <input
                    id="pilot-duration-days"
                    type="number"
                    min={7}
                    max={90}
                    required
                    value={pilotDurationDays}
                    onChange={(e) => setPilotDurationDays(e.target.value)}
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background px-3 font-mono text-xs text-foreground"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="pilot-jurisdiction"
                    className="text-xs font-semibold text-foreground"
                  >
                    Jurisdiction
                  </label>
                  <Select
                    items={JURISDICTION_ITEMS}
                    value={pilotJurisdiction}
                    onValueChange={(value) => {
                      if (value === "PH" || value === "GLOBAL") {
                        setPilotJurisdiction(value);
                      }
                    }}
                  >
                    <SelectTrigger
                      id="pilot-jurisdiction"
                      className="min-h-11 w-full scroll-mt-24 rounded-lg border-border-strong bg-background px-3 text-xs text-foreground"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="PH">
                        Philippines (DOLE / RA 10173)
                      </SelectItem>
                      <SelectItem value="GLOBAL">Global Remote</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="pilot-timezone"
                    className="text-xs font-semibold text-foreground"
                  >
                    Default IANA Timezone
                  </label>
                  <Select
                    items={SETUP_TIMEZONE_SELECT_ITEMS}
                    value={pilotTimezone}
                    onValueChange={(value) => {
                      if (value) setPilotTimezone(value as SetupTimezoneId);
                    }}
                  >
                    <SelectTrigger
                      id="pilot-timezone"
                      className="min-h-11 w-full scroll-mt-24 rounded-lg border-border-strong bg-background px-3 text-xs text-foreground"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SETUP_TIMEZONE_OPTIONS.map((tz) => (
                        <SelectItem key={tz.iana} value={tz.iana}>
                          {tz.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <label
                    htmlFor="pilot-founder-email"
                    className="text-xs font-semibold text-foreground"
                  >
                    Individual Founder Email (Shared Mailboxes Blocked)
                  </label>
                  <input
                    id="pilot-founder-email"
                    type="email"
                    required
                    value={pilotFounderEmail}
                    onChange={(e) => setPilotFounderEmail(e.target.value)}
                    placeholder="paolo.santos@visayascontact.example"
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background px-3 font-mono text-xs text-foreground"
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <label
                    htmlFor="pilot-domain"
                    className="text-xs font-semibold text-foreground"
                  >
                    Corporate Domain (Optional)
                  </label>
                  <input
                    id="pilot-domain"
                    type="text"
                    value={pilotCorporateDomain}
                    onChange={(e) => setPilotCorporateDomain(e.target.value)}
                    placeholder="visayascontact.example"
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background px-3 font-mono text-xs text-foreground"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="pilot-max-seats"
                    className="text-xs font-semibold text-foreground"
                  >
                    ent_max_active_employees
                  </label>
                  <input
                    id="pilot-max-seats"
                    type="number"
                    min={1}
                    required
                    value={pilotMaxSeats}
                    onChange={(e) => setPilotMaxSeats(e.target.value)}
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background px-3 font-mono text-xs text-foreground"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="pilot-storage-gb"
                    className="text-xs font-semibold text-foreground"
                  >
                    ent_max_storage_bytes (GB)
                  </label>
                  <input
                    id="pilot-storage-gb"
                    type="number"
                    min={1}
                    step="1"
                    required
                    value={pilotStorageGb}
                    onChange={(e) => setPilotStorageGb(e.target.value)}
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background px-3 font-mono text-xs text-foreground"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="pilot-max-file-mb"
                    className="text-xs font-semibold text-foreground"
                  >
                    ent_max_file_bytes (MB)
                  </label>
                  <input
                    id="pilot-max-file-mb"
                    type="number"
                    min={1}
                    step="1"
                    required
                    value={pilotMaxFileMb}
                    onChange={(e) => setPilotMaxFileMb(e.target.value)}
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background px-3 font-mono text-xs text-foreground"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="pilot-max-emails"
                    className="text-xs font-semibold text-foreground"
                  >
                    ent_max_outbound_emails
                  </label>
                  <input
                    id="pilot-max-emails"
                    type="number"
                    min={1}
                    required
                    value={pilotMaxEmails}
                    onChange={(e) => setPilotMaxEmails(e.target.value)}
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background px-3 font-mono text-xs text-foreground"
                  />
                </div>
              </div>
            </div>

            <SheetFooter className="border-t border-border/60 bg-muted/30 px-6 py-4 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                onClick={() => setPilotSheetOpen(false)}
                className="min-h-11 min-w-11 rounded-lg px-4 text-xs font-medium"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                className="min-h-11 min-w-11 rounded-lg px-5 text-xs font-semibold"
              >
                Provision Guided Pilot
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

      {/* Sheet 2: Activate Offline Invoice & ent_overrides_json Grandfathering */}
      <Sheet
        open={invoiceTarget !== null}
        onOpenChange={(open) => {
          if (!open) setInvoiceTarget(null);
        }}
      >
        <SheetContent
          side="right"
          className="w-full max-w-lg overflow-y-auto bg-card p-0 text-card-foreground sm:max-w-lg"
        >
          <SheetHeader className="border-b border-border/60 px-6 py-5 pr-12">
            <SheetTitle className="text-lg font-semibold text-foreground">
              Offline Invoice &amp; Entitlement Overrides
            </SheetTitle>
            <SheetDescription className="text-xs leading-relaxed text-muted-foreground">
              {invoiceTarget
                ? `Transition ${invoiceTarget.org_name} (${invoiceTarget.org_slug}) to SUBSCRIBED_ACTIVE via OFFLINE_INVOICE and configure numeric entitlement caps or contract ent_overrides_json grandfathering.`
                : "Configure offline invoice entitlements."}
            </SheetDescription>
          </SheetHeader>

          <form
            onSubmit={handleSubmitOfflineInvoice}
            className="flex flex-1 flex-col justify-between"
          >
            <div className="space-y-4 px-6 py-5">
              {invoiceFormError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs font-medium text-status-overbreak-fg"
                >
                  <AlertTriangle
                    className="mt-0.5 size-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{invoiceFormError}</span>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <label
                    htmlFor="inv-ref"
                    className="text-xs font-semibold text-foreground"
                  >
                    Bank-Transfer Invoice Reference (OFFLINE_INVOICE)
                  </label>
                  <input
                    id="inv-ref"
                    type="text"
                    required
                    value={invoiceRef}
                    onChange={(e) => setInvoiceRef(e.target.value)}
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background px-3 font-mono text-xs text-foreground"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="inv-currency"
                    className="text-xs font-semibold text-foreground"
                  >
                    Currency
                  </label>
                  <Select
                    items={CURRENCY_ITEMS}
                    value={invoiceCurrency}
                    onValueChange={(value) => {
                      if (value === "PHP" || value === "USD") {
                        setInvoiceCurrency(value);
                      }
                    }}
                  >
                    <SelectTrigger
                      id="inv-currency"
                      className="min-h-11 w-full scroll-mt-24 rounded-lg border-border-strong bg-background px-3 text-xs text-foreground"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="PHP">PHP (Philippine Peso)</SelectItem>
                      <SelectItem value="USD">USD (US Dollar)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="inv-interval"
                    className="text-xs font-semibold text-foreground"
                  >
                    Billing Interval
                  </label>
                  <Select
                    items={INTERVAL_ITEMS}
                    value={invoiceInterval}
                    onValueChange={(value) => {
                      if (value === "MONTHLY" || value === "ANNUAL") {
                        setInvoiceInterval(value);
                      }
                    }}
                  >
                    <SelectTrigger
                      id="inv-interval"
                      className="min-h-11 w-full scroll-mt-24 rounded-lg border-border-strong bg-background px-3 text-xs text-foreground"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="MONTHLY">Monthly Billing</SelectItem>
                      <SelectItem value="ANNUAL">Annual Billing</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="inv-seat-qty"
                    className="text-xs font-semibold text-foreground"
                  >
                    sub_seat_quantity
                  </label>
                  <input
                    id="inv-seat-qty"
                    type="number"
                    min={1}
                    required
                    value={invoiceSeatQty}
                    onChange={(e) => setInvoiceSeatQty(e.target.value)}
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background px-3 font-mono text-xs text-foreground"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="inv-max-seats"
                    className="text-xs font-semibold text-foreground"
                  >
                    ent_max_active_employees
                  </label>
                  <input
                    id="inv-max-seats"
                    type="number"
                    min={1}
                    required
                    value={invoiceMaxSeats}
                    onChange={(e) => setInvoiceMaxSeats(e.target.value)}
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background px-3 font-mono text-xs text-foreground"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="inv-storage-gb"
                    className="text-xs font-semibold text-foreground"
                  >
                    ent_max_storage_bytes (GB)
                  </label>
                  <input
                    id="inv-storage-gb"
                    type="number"
                    min={1}
                    required
                    value={invoiceStorageGb}
                    onChange={(e) => setInvoiceStorageGb(e.target.value)}
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background px-3 font-mono text-xs text-foreground"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="inv-file-mb"
                    className="text-xs font-semibold text-foreground"
                  >
                    ent_max_file_bytes (MB)
                  </label>
                  <input
                    id="inv-file-mb"
                    type="number"
                    min={1}
                    required
                    value={invoiceMaxFileMb}
                    onChange={(e) => setInvoiceMaxFileMb(e.target.value)}
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background px-3 font-mono text-xs text-foreground"
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <label
                    htmlFor="inv-max-emails"
                    className="text-xs font-semibold text-foreground"
                  >
                    ent_max_outbound_emails
                  </label>
                  <input
                    id="inv-max-emails"
                    type="number"
                    min={1}
                    required
                    value={invoiceMaxEmails}
                    onChange={(e) => setInvoiceMaxEmails(e.target.value)}
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-background px-3 font-mono text-xs text-foreground"
                  />
                </div>
              </div>

              <div className="space-y-3 rounded-xl border border-border/70 bg-surface-subtle/50 p-4">
                <h3 className="text-xs font-semibold text-foreground">
                  Contract Grandfathering (ent_overrides_json)
                </h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label
                      htmlFor="ov-rate"
                      className="text-[11px] font-medium text-muted-foreground"
                    >
                      grandfathered_unit_rate ({invoiceCurrency})
                    </label>
                    <input
                      id="ov-rate"
                      type="number"
                      min={1}
                      step="any"
                      value={overrideRate}
                      onChange={(e) => setOverrideRate(e.target.value)}
                      placeholder="e.g. 99"
                      className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-card px-3 font-mono text-xs text-foreground"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="ov-months"
                      className="text-[11px] font-medium text-muted-foreground"
                    >
                      locked_months (1–60)
                    </label>
                    <input
                      id="ov-months"
                      type="number"
                      min={1}
                      max={60}
                      value={overrideLockedMonths}
                      onChange={(e) => setOverrideLockedMonths(e.target.value)}
                      placeholder="e.g. 24"
                      className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-card px-3 font-mono text-xs text-foreground"
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <label
                      htmlFor="ov-contract-ref"
                      className="text-[11px] font-medium text-muted-foreground"
                    >
                      contract_ref
                    </label>
                    <input
                      id="ov-contract-ref"
                      type="text"
                      value={overrideContractRef}
                      onChange={(e) => setOverrideContractRef(e.target.value)}
                      placeholder="FP-2026-MACTAN"
                      className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-card px-3 font-mono text-xs text-foreground"
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <label
                      htmlFor="ov-notes"
                      className="text-[11px] font-medium text-muted-foreground"
                    >
                      notes
                    </label>
                    <input
                      id="ov-notes"
                      type="text"
                      value={overrideNotes}
                      onChange={(e) => setOverrideNotes(e.target.value)}
                      placeholder="Founding Partner rate lock verified against signed order form."
                      className="min-h-11 w-full scroll-mt-24 rounded-lg border border-border-strong bg-card px-3 text-xs text-foreground"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <p className="text-[11px] font-medium text-muted-foreground">
                    Live ent_overrides_json Preview
                  </p>
                  <pre className="overflow-x-auto rounded-lg border border-border/60 bg-card p-3 font-mono text-[11px] text-foreground">
                    {JSON.stringify(draftOverridesObject, null, 2)}
                  </pre>
                </div>
              </div>
            </div>

            <SheetFooter className="border-t border-border/60 bg-muted/30 px-6 py-4 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                onClick={() => setInvoiceTarget(null)}
                className="min-h-11 min-w-11 rounded-lg px-4 text-xs font-medium"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                className="min-h-11 min-w-11 gap-1.5 rounded-lg px-5 text-xs font-semibold"
              >
                <CheckCircle2 className="size-4" aria-hidden="true" />
                <span>Activate SUBSCRIBED_ACTIVE</span>
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

      {/* Dialog 3: Suspend / Reactivate Tenant (checked={false} default) */}
      <Dialog
        open={suspendTarget !== null}
        onOpenChange={(open) => {
          if (!open) setSuspendTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold text-foreground">
              {suspendTarget?.entitlements.ent_status === "SUSPENDED"
                ? "Reactivate Suspended Organization"
                : "Suspend Organization Access"}
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
              {suspendTarget
                ? `Target: ${suspendTarget.org_name} (${suspendTarget.org_slug}) · Current state: ${suspendTarget.entitlements.ent_status}.`
                : ""}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmitSuspension} className="space-y-4">
            {suspendTarget?.org_is_sandbox && (
              <div
                role="note"
                className="rounded-lg border border-status-break-border bg-status-break-bg p-3 text-xs font-medium text-status-break-fg"
              >
                Sandbox protection active: submitting this action verifies the{" "}
                <code className="font-mono">409_SANDBOX_PROTECTED</code>{" "}
                invariant.
              </div>
            )}

            {suspendFormError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs font-medium text-status-overbreak-fg"
              >
                <AlertTriangle
                  className="mt-0.5 size-4 shrink-0"
                  aria-hidden="true"
                />
                <span>{suspendFormError}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="suspend-reason-input"
                className="text-xs font-semibold text-foreground"
              >
                Operational Justification (min. 10 characters)
              </label>
              <textarea
                id="suspend-reason-input"
                rows={3}
                value={suspendReason}
                onChange={(e) => setSuspendReason(e.target.value)}
                placeholder="Document billing hold, security hold, or verified reactivation notice…"
                className="w-full scroll-mt-24 rounded-lg border border-border-strong bg-background p-3 text-xs text-foreground"
              />
            </div>

            <div className="flex items-start gap-3 rounded-lg border border-border/70 bg-surface-subtle/50 p-3">
              <Checkbox
                id="suspend-confirmation-checkbox"
                checked={suspendConfirmed}
                onCheckedChange={(checked) =>
                  setSuspendConfirmed(checked === true)
                }
                className="mt-0.5 scroll-mt-24"
              />
              <label
                htmlFor="suspend-confirmation-checkbox"
                className="cursor-pointer text-xs leading-relaxed text-foreground"
              >
                I confirm this lifecycle change for{" "}
                <span className="font-semibold">{suspendTarget?.org_name}</span>{" "}
                and acknowledge it will be written permanently to the
                append-only Superadmin audit log.
              </label>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setSuspendTarget(null)}
                className="min-h-11 min-w-11 rounded-lg px-4 text-xs font-medium"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant={
                  suspendTarget?.entitlements.ent_status === "SUSPENDED"
                    ? "default"
                    : "destructive"
                }
                className="min-h-11 min-w-11 rounded-lg px-4 text-xs font-semibold"
              >
                {suspendTarget?.entitlements.ent_status === "SUSPENDED"
                  ? "Confirm Reactivation"
                  : "Confirm Suspension"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
