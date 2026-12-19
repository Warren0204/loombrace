"use client";

import * as React from "react";
import { Download, Lock } from "lucide-react";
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
import type { PayrollNoticePayload } from "@/components/workspace/payroll/payroll-admin-panel";
import { downloadPayrollExportCsv } from "@/lib/workspace/live-api-client";
import type { PayrollExportType } from "@/lib/workspace/payroll-engine";
import type {
  PayrollPeriodDto,
  PayrollWorkspaceStateDto,
} from "@/modules/payroll/service";

interface ExportCardDescriptor {
  readonly type: PayrollExportType;
  readonly title: string;
  readonly agencyTag: string;
  readonly description: string;
  readonly globalOnly: boolean;
}

const EXPORT_CARDS: readonly ExportCardDescriptor[] = [
  {
    type: "register",
    title: "Payroll Register",
    agencyTag: "Internal CSV",
    description:
      "Line-item earnings, NSD, LWOP/late deductions, statutory EE shares, withholding tax, net pay, and 13th-month accrual (zero bank account numbers).",
    globalOnly: false,
  },
  {
    type: "bank",
    title: "Bank Disbursement Advice",
    agencyTag: "AAL2 Global Only",
    description:
      "Net pay disbursement file including unmasked account numbers strictly for Global HR / Organization Owner treasury upload.",
    globalOnly: true,
  },
  {
    type: "sss",
    title: "SSS R3 + WISP / EC",
    agencyTag: "My.SSS Upload",
    description:
      "RA 11199 2025/2026 regular EE/ER shares, WISP/MPF mandatory provident fund contributions, and Employer EC (PHP 10 / PHP 30).",
    globalOnly: true,
  },
  {
    type: "philhealth",
    title: "PhilHealth RF-1",
    agencyTag: "EPRS Upload",
    description:
      "RA 11223 5.0% monthly premium schedule split evenly between employee and employer shares (PHP 10k floor / PHP 100k ceiling).",
    globalOnly: true,
  },
  {
    type: "pagibig",
    title: "Pag-IBIG MCRF",
    agencyTag: "HDMF Upload",
    description:
      "Circular 460 contribution list with PHP 10,000 MFS cap and PHP 200 maximum EE/ER monthly shares.",
    globalOnly: true,
  },
  {
    type: "bir",
    title: "BIR Form 1601-C Summary",
    agencyTag: "eFPS / eBIRForms",
    description:
      "Monthly compensation withholding tax breakdown listing gross pay, non-taxable benefits, mandatory EE contributions, and BIR TRAIN tax.",
    globalOnly: true,
  },
];

export interface PayrollExportsTabProps {
  readonly state: PayrollWorkspaceStateDto | null;
  readonly selectedPeriod: PayrollPeriodDto | null;
  readonly onSelectPeriod: (prpId: string) => void;
  readonly onNotify: (notice: PayrollNoticePayload) => void;
}

export function PayrollExportsTab({
  state,
  selectedPeriod,
  onSelectPeriod,
  onNotify,
}: PayrollExportsTabProps) {
  const [downloadingType, setDownloadingType] =
    React.useState<PayrollExportType | null>(null);

  const periodItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of state?.periods ?? []) {
      map[p.prpId] = `${p.prpCode} · ${p.prpLabel} (${p.prpStatus})`;
    }
    return map;
  }, [state?.periods]);

  const canExportRemittances = state?.actor.canExportRemittances === true;

  const handleDownload = async (type: PayrollExportType) => {
    if (!selectedPeriod) return;
    setDownloadingType(type);
    const res = await downloadPayrollExportCsv(selectedPeriod.prpId, type);
    setDownloadingType(null);
    onNotify({
      tone: res.ok ? "success" : "error",
      code: res.ok ? undefined : res.code,
      message: res.message,
    });
  };

  return (
    <div className="space-y-6">
      <Card className="border-border bg-card">
        <CardHeader className="border-b border-border pb-4">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="space-y-1">
              <CardTitle>
                <h2 className="text-base font-semibold text-foreground">
                  Formula-Safe Bank &amp; Statutory Remittance CSV Exports
                </h2>
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed text-muted-foreground">
                Every export applies RFC 4180 formula-injection neutralization
                and records an immutable audit log entry. Direct filing to
                eFPS, My.SSS, PhilHealth EPRS, and Pag-IBIG Virtual remains
                manual upload using these generated CSV schedules.
              </CardDescription>
            </div>
            <div className="w-full max-w-sm space-y-1.5">
              <label
                htmlFor="export-period-select"
                className="block text-xs font-semibold text-foreground"
              >
                Export Period
              </label>
              <Select
                items={periodItems}
                value={selectedPeriod?.prpId ?? ""}
                onValueChange={(value) => {
                  if (value) onSelectPeriod(value);
                }}
              >
                <SelectTrigger
                  id="export-period-select"
                  className="min-h-11 w-full rounded-lg border-input bg-card"
                >
                  <SelectValue placeholder="Select period" />
                </SelectTrigger>
                <SelectContent>
                  {(state?.periods ?? []).map((p) => (
                    <SelectItem key={p.prpId} value={p.prpId}>
                      {p.prpCode} · {p.prpLabel} ({p.prpStatus})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-6">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {EXPORT_CARDS.map((card) => {
              const restricted = card.globalOnly && !canExportRemittances;
              return (
                <div
                  key={card.type}
                  className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-card p-5"
                >
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-foreground">
                        {card.title}
                      </h3>
                      <Badge
                        variant="outline"
                        className="rounded-md border-border bg-surface-subtle px-2 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground"
                      >
                        {card.agencyTag}
                      </Badge>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {card.description}
                    </p>
                  </div>

                  {restricted ? (
                    <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-subtle px-3 py-2.5 font-mono text-[11px] text-muted-foreground">
                      <Lock className="size-3.5 shrink-0" aria-hidden="true" />
                      <span>403_GLOBAL_PAYROLL_ADMIN_REQUIRED</span>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!selectedPeriod || downloadingType !== null}
                      onClick={() => void handleDownload(card.type)}
                      className="min-h-11 w-full scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground hover:bg-surface-subtle"
                    >
                      <Download className="size-4" aria-hidden="true" />
                      <span>
                        {downloadingType === card.type
                          ? "Generating CSV…"
                          : `Download ${card.title} CSV`}
                      </span>
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
