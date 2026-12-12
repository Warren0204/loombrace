"use client";

import * as React from "react";
import {
  Building2,
  Lock,
  ScrollText,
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

export interface SuperadminAuditTabProps {
  readonly onNotice: (notice: SuperadminControlNotice) => void;
}

const ACTION_FILTER_ITEMS: Record<string, string> = {
  ALL: "All audit actions",
  TENANT_GUIDED_PILOT_PROVISIONED: "TENANT_GUIDED_PILOT_PROVISIONED",
  TENANT_OFFLINE_INVOICE_ACTIVATED: "TENANT_OFFLINE_INVOICE_ACTIVATED",
  TENANT_SUSPENDED: "TENANT_SUSPENDED",
  TENANT_REACTIVATED: "TENANT_REACTIVATED",
  RECOVERY_DNS_TOKEN_ISSUED: "RECOVERY_DNS_TOKEN_ISSUED",
  EMERGENCY_OWNERSHIP_TRANSFER: "EMERGENCY_OWNERSHIP_TRANSFER",
  OUTBOX_DEAD_LETTER_REQUEUED: "OUTBOX_DEAD_LETTER_REQUEUED",
  SUPERADMIN_PII_SNOOPING_BLOCKED: "SUPERADMIN_PII_SNOOPING_BLOCKED",
  AUDIT_TAMPER_BLOCKED: "AUDIT_TAMPER_BLOCKED",
};

export function SuperadminAuditTab({ onNotice }: SuperadminAuditTabProps) {
  const { auditLogs, tenants, probeAuditTamper } = useSuperadminState();
  const [actionFilter, setActionFilter] = React.useState<string>("ALL");
  const [orgFilter, setOrgFilter] = React.useState<string>("ALL");

  const orgFilterItems = React.useMemo(() => {
    const map: Record<string, string> = { ALL: "All organizations" };
    for (const tenant of tenants) {
      map[tenant.org_id] = tenant.org_name;
    }
    return map;
  }, [tenants]);

  const filteredLogs = React.useMemo(() => {
    return auditLogs.filter((entry) => {
      if (actionFilter !== "ALL" && entry.aud_action !== actionFilter) {
        return false;
      }
      if (orgFilter !== "ALL" && entry.aud_org_id !== orgFilter) {
        return false;
      }
      return true;
    });
  }, [auditLogs, actionFilter, orgFilter]);

  const handleTamperProbe = (operation: "UPDATE" | "DELETE") => {
    const targetAudId = auditLogs[0]?.aud_id ?? "aud-sa-005";
    const outcome = probeAuditTamper({
      audId: targetAudId,
      operation,
    });

    if ("guard" in outcome) {
      onNotice({
        tone: "error",
        httpStatus: outcome.guard.httpStatus,
        code: outcome.guard.code,
        auditId: outcome.auditRecord.aud_id,
        message: outcome.guard.message,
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
    <Card className="border border-border/80 bg-card shadow-xs ring-0">
      <CardHeader className="gap-4 border-b border-border/60 pb-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <ScrollText
                className="size-4 text-brand-indigo"
                aria-hidden="true"
              />
              <CardTitle className="text-base font-semibold text-foreground">
                Immutable Superadmin Audit Log
              </CardTitle>
              <Badge
                variant="secondary"
                className="rounded-full border border-brand-indigo/30 bg-brand-indigo-subtle px-2.5 py-0.5 font-mono text-[11px] font-semibold text-brand-indigo"
              >
                aud_is_superadmin = true
              </Badge>
            </div>
            <CardDescription className="text-xs leading-relaxed text-muted-foreground">
              Append-only control-plane security trail protected by{" "}
              <code className="font-mono text-foreground">
                trg_audit_logs_immutable
              </code>{" "}
              and{" "}
              <code className="font-mono text-foreground">
                REVOKE UPDATE, DELETE
              </code>
              . Every entry carries a deterministic{" "}
              <code className="font-mono text-foreground">
                aud_payload_sha256
              </code>{" "}
              and proves{" "}
              <code className="font-mono text-foreground">
                aud_r2_binary_accessed = false
              </code>
              .
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => handleTamperProbe("UPDATE")}
              className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-overbreak-border bg-status-overbreak-bg/40 px-3 text-xs font-semibold text-status-overbreak-fg"
            >
              <ShieldAlert className="size-3.5" aria-hidden="true" />
              <span>Test UPDATE (405)</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => handleTamperProbe("DELETE")}
              className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-overbreak-border bg-status-overbreak-bg/40 px-3 text-xs font-semibold text-status-overbreak-fg"
            >
              <Lock className="size-3.5" aria-hidden="true" />
              <span>Test DELETE (405)</span>
            </Button>
          </div>
        </div>

        {/* Filter Controls */}
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="audit-action-filter" className="sr-only">
              Filter audit log by action
            </label>
            <Select
              items={ACTION_FILTER_ITEMS}
              value={actionFilter}
              onValueChange={(value) => setActionFilter(value ?? "ALL")}
            >
              <SelectTrigger
                id="audit-action-filter"
                className="min-h-11 w-full scroll-mt-24 rounded-lg border-border-strong bg-background px-3 text-xs font-medium text-foreground"
              >
                <SlidersHorizontal
                  className="size-3.5 text-muted-foreground"
                  aria-hidden="true"
                />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(ACTION_FILTER_ITEMS).map(([val, label]) => (
                  <SelectItem key={val} value={val}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div>
            <label htmlFor="audit-org-filter" className="sr-only">
              Filter audit log by organization
            </label>
            <Select
              items={orgFilterItems}
              value={orgFilter}
              onValueChange={(value) => setOrgFilter(value ?? "ALL")}
            >
              <SelectTrigger
                id="audit-org-filter"
                className="min-h-11 w-full scroll-mt-24 rounded-lg border-border-strong bg-background px-3 text-xs font-medium text-foreground"
              >
                <Building2
                  className="size-3.5 text-muted-foreground"
                  aria-hidden="true"
                />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(orgFilterItems).map(([val, label]) => (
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
                Audit ID &amp; UTC Time
              </TableHead>
              <TableHead className="px-4 py-3 text-xs font-semibold text-muted-foreground">
                Action &amp; Status
              </TableHead>
              <TableHead className="px-4 py-3 text-xs font-semibold text-muted-foreground">
                Organization &amp; Operator
              </TableHead>
              <TableHead className="px-4 py-3 text-xs font-semibold text-muted-foreground">
                Summary &amp; Proof Digests
              </TableHead>
              <TableHead className="px-4 py-3 text-xs font-semibold text-muted-foreground">
                Integrity &amp; Boundary
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredLogs.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={5}
                  className="px-4 py-8 text-center text-xs text-muted-foreground"
                >
                  No Superadmin audit events match the active filters.
                </TableCell>
              </TableRow>
            ) : (
              filteredLogs.map((entry) => {
                const isDenial = entry.aud_http_status >= 400;
                return (
                  <TableRow
                    key={entry.aud_id}
                    className="border-b border-border/60"
                  >
                    <TableCell className="px-4 py-3.5 align-top font-mono text-[11px]">
                      <p className="font-semibold text-foreground">
                        {entry.aud_id}
                      </p>
                      <p className="text-muted-foreground">
                        {entry.aud_created_at_utc}
                      </p>
                    </TableCell>

                    <TableCell className="px-4 py-3.5 align-top">
                      <div className="space-y-1.5">
                        <Badge
                          variant="secondary"
                          className={cn(
                            "rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold",
                            isDenial
                              ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                              : "border-status-working-border bg-status-working-bg text-status-working-fg"
                          )}
                        >
                          {entry.aud_action}
                        </Badge>
                        <p className="font-mono text-[10px] text-muted-foreground">
                          HTTP {entry.aud_http_status} · aud_is_superadmin = true
                        </p>
                      </div>
                    </TableCell>

                    <TableCell className="px-4 py-3.5 align-top whitespace-normal">
                      <p className="text-xs font-semibold text-foreground">
                        {entry.aud_org_name}
                      </p>
                      <p className="font-mono text-[11px] text-muted-foreground">
                        {entry.aud_actor_email}
                      </p>
                    </TableCell>

                    <TableCell className="max-w-md px-4 py-3.5 align-top whitespace-normal text-xs">
                      <p className="leading-relaxed text-foreground">
                        {entry.aud_summary}
                      </p>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        Reason: {entry.aud_reason}
                      </p>
                      {entry.aud_legal_proof_sha256 && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          <span className="rounded bg-brand-indigo-subtle px-1.5 py-0.5 font-mono text-[10px] font-semibold text-brand-indigo">
                            legal_proof_sha256: {entry.aud_legal_proof_sha256}
                          </span>
                          {entry.aud_dns_verified_at_utc && (
                            <span className="rounded bg-status-working-bg px-1.5 py-0.5 font-mono text-[10px] font-semibold text-status-working-fg">
                              DNS Verified: {entry.aud_dns_verified_at_utc}
                            </span>
                          )}
                        </div>
                      )}
                    </TableCell>

                    <TableCell className="px-4 py-3.5 align-top font-mono text-[11px]">
                      <p className="text-foreground">
                        {entry.aud_payload_sha256}
                      </p>
                      <p className="mt-1 text-[10px] text-accent-foreground">
                        r2_binary_accessed = false
                      </p>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
