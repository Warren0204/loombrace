"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  GitBranch,
  Info,
  Search,
  ShieldAlert,
  ShieldCheck,
  Upload,
  UserMinus,
  UserPlus,
  Users,
} from "lucide-react";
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
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import {
  buildErrorSampleCsv,
  buildValidSampleCsv,
  type EmploymentType,
  type WorkspaceEmployee,
} from "@/lib/fixtures/workspace-org";
import { cn } from "@/lib/utils";
import {
  canRemoveOrDemoteOwner,
  detectReportingCycle,
  REQUIRED_BULK_CSV_HEADERS,
  validateBulkCsvRows,
} from "@/lib/workspace/org-governance";
import {
  getAuthorizedOrgUnits,
  isOuWithinActorScope,
} from "@/lib/workspace/team-access";

type StatusFilter = "ACTIVE" | "TERMINATED" | "ALL";

interface RosterNotice {
  readonly tone: "success" | "error" | "neutral";
  readonly code?: string;
  readonly message: string;
}

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

const EMPLOYMENT_TYPE_ITEMS: Record<EmploymentType, string> = {
  REGULAR: "Regular",
  PROBATIONARY: "Probationary",
};

function computeNextEmployeeCode(employees: readonly WorkspaceEmployee[]): string {
  const existing = new Set(employees.map((e) => e.emp_code.toLowerCase()));
  let seq = employees.length + 1;
  while (existing.has(`cw-${String(seq).padStart(3, "0")}`)) {
    seq += 1;
  }
  return `CW-${String(seq).padStart(3, "0")}`;
}

export function RosterPanel() {
  const {
    emailPolicy,
    domainRecord,
    entitlements,
    orgUnits,
    memberships,
    memberGroupScopes,
    employees,
    activeMember,
    addEmployee,
    commitBulkCsvEmployees,
    reassignEmployeeManager,
    toggleEmployeeAttendanceTracked,
    offboardEmployee,
  } = useWorkspaceState();

  // Filter state
  const [searchQuery, setSearchQuery] = React.useState("");
  const [ouFilter, setOuFilter] = React.useState<string>("ALL");
  const [statusFilter, setStatusFilter] =
    React.useState<StatusFilter>("ACTIVE");
  const [notice, setNotice] = React.useState<RosterNotice | null>(null);

  // Direct Add Employee drawer state
  const [addSheetOpen, setAddSheetOpen] = React.useState(false);
  const [addFullName, setAddFullName] = React.useState("");
  const [addEmpCode, setAddEmpCode] = React.useState("");
  const [addJobTitle, setAddJobTitle] = React.useState("");
  const [addEmail, setAddEmail] = React.useState("");
  const [addOuId, setAddOuId] = React.useState<string>(
    () => orgUnits[0]?.ou_id ?? ""
  );
  const [addManagerId, setAddManagerId] = React.useState<string>("NONE");
  const [addEmpType, setAddEmpType] =
    React.useState<EmploymentType>("REGULAR");
  const [addTrackAttendance, setAddTrackAttendance] = React.useState(true);
  const [addFormError, setAddFormError] = React.useState<string | null>(null);

  // Bulk CSV Import drawer state
  const [csvSheetOpen, setCsvSheetOpen] = React.useState(false);
  const [csvText, setCsvText] = React.useState("");
  const [csvInlineError, setCsvInlineError] = React.useState<string | null>(
    null
  );

  // Change Manager dialog state
  const [managerDialogEmp, setManagerDialogEmp] =
    React.useState<WorkspaceEmployee | null>(null);
  const [proposedManagerId, setProposedManagerId] =
    React.useState<string>("NONE");
  const [managerDialogError, setManagerDialogError] = React.useState<
    string | null
  >(null);

  // Offboarding Kill Switch dialog state
  const [offboardDialogEmp, setOffboardDialogEmp] =
    React.useState<WorkspaceEmployee | null>(null);
  const [replacementManagerId, setReplacementManagerId] =
    React.useState<string>("");
  const [offboardDialogError, setOffboardDialogError] = React.useState<
    string | null
  >(null);

  const authorizedOrgUnits = React.useMemo(
    () => getAuthorizedOrgUnits(activeMember, orgUnits),
    [activeMember, orgUnits]
  );

  // Derive valid OU selections against authorized orgUnits (zero effect-driven setState)
  const resolvedAddOuId = authorizedOrgUnits.some((u) => u.ou_id === addOuId)
    ? addOuId
    : (authorizedOrgUnits[0]?.ou_id ?? "");

  const resolvedOuFilter =
    ouFilter === "ALL" || authorizedOrgUnits.some((u) => u.ou_id === ouFilter)
      ? ouFilter
      : "ALL";

  // Derived lookups
  const unitById = React.useMemo(
    () => new Map(orgUnits.map((u) => [u.ou_id, u])),
    [orgUnits]
  );
  const employeeById = React.useMemo(
    () => new Map(employees.map((e) => [e.emp_id, e])),
    [employees]
  );
  const membershipByEmpId = React.useMemo(
    () => new Map(memberships.map((m) => [m.mem_emp_id, m])),
    [memberships]
  );

  // Tenant-wide active seat count strictly excludes SEPARATED staff (`emp-010`/`emp-011`)
  const tenantActiveSeatCount = React.useMemo(
    () => employees.filter((e) => e.emp_lifecycle_status === "ACTIVE").length,
    [employees]
  );

  // OU-scoped roster rows (Scoped HRBP strictly sees assigned materialized path prefix only)
  const scopedEmployees = React.useMemo(
    () =>
      employees.filter((emp) =>
        isOuWithinActorScope(activeMember, emp.emp_ou_id, orgUnits)
      ),
    [activeMember, employees, orgUnits]
  );

  const activeEmployees = React.useMemo(
    () => scopedEmployees.filter((e) => e.emp_lifecycle_status === "ACTIVE"),
    [scopedEmployees]
  );
  const terminatedEmployees = React.useMemo(
    () => scopedEmployees.filter((e) => e.emp_lifecycle_status === "SEPARATED"),
    [scopedEmployees]
  );

  const directReportCounts = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const emp of activeEmployees) {
      if (emp.emp_reports_to_emp_id) {
        counts.set(
          emp.emp_reports_to_emp_id,
          (counts.get(emp.emp_reports_to_emp_id) ?? 0) + 1
        );
      }
    }
    return counts;
  }, [activeEmployees]);

  // Filtered rows
  const filteredEmployees = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedEmployees.filter((emp) => {
      const mem = membershipByEmpId.get(emp.emp_id);
      if (statusFilter === "ACTIVE" && emp.emp_lifecycle_status !== "ACTIVE") {
        return false;
      }
      if (
        statusFilter === "TERMINATED" &&
        emp.emp_lifecycle_status !== "SEPARATED" &&
        mem?.mem_status !== "TERMINATED"
      ) {
        return false;
      }
      if (resolvedOuFilter !== "ALL" && emp.emp_ou_id !== resolvedOuFilter) {
        return false;
      }
      if (q.length > 0) {
        const haystack = [
          emp.emp_legal_full_name,
          emp.emp_code,
          emp.emp_job_title,
          emp.emp_email,
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [
    membershipByEmpId,
    resolvedOuFilter,
    scopedEmployees,
    searchQuery,
    statusFilter,
  ]);

  // Select items maps for Base UI Select
  const ouFilterItems = React.useMemo(() => {
    const map: Record<string, string> = {
      ALL: activeMember.isGlobalScope
        ? "All Organization Units"
        : `All Authorized Units (${activeMember.primaryOuPath})`,
    };
    for (const unit of authorizedOrgUnits) {
      map[unit.ou_id] = `${unit.ou_name} (${unit.ou_materialized_path})`;
    }
    return map;
  }, [activeMember.isGlobalScope, activeMember.primaryOuPath, authorizedOrgUnits]);

  const addOuItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const unit of authorizedOrgUnits) {
      map[unit.ou_id] = `${unit.ou_name} (${unit.ou_materialized_path})`;
    }
    return map;
  }, [authorizedOrgUnits]);

  const activeManagerItems = React.useMemo(() => {
    const map: Record<string, string> = {
      NONE: "None (Top-level reporting position)",
    };
    for (const emp of activeEmployees) {
      map[emp.emp_id] = `${emp.emp_legal_full_name} (${emp.emp_code})`;
    }
    return map;
  }, [activeEmployees]);

  // Live atomic CSV validation preview
  const csvValidation = React.useMemo(
    () =>
      validateBulkCsvRows(csvText, {
        units: orgUnits,
        existingEmployees: employees,
        emailPolicy: emailPolicy.pol_email_mode,
        verifiedDomain: domainRecord.dmn_hostname,
      }),
    [
      csvText,
      domainRecord.dmn_hostname,
      emailPolicy.pol_email_mode,
      employees,
      orgUnits,
    ]
  );

  const csvExceedsSeatCap =
    csvValidation.ok &&
    tenantActiveSeatCount + csvValidation.validRows.length >
      entitlements.ent_seat_cap;

  // Offboarding dialog derived checks
  const offboardTargetMembership = offboardDialogEmp
    ? membershipByEmpId.get(offboardDialogEmp.emp_id)
    : undefined;

  const offboardOwnerGuard = React.useMemo(() => {
    if (!offboardTargetMembership) return null;
    return canRemoveOrDemoteOwner(
      memberships,
      offboardTargetMembership.mem_id
    );
  }, [memberships, offboardTargetMembership]);

  const offboardDirectReports = React.useMemo(() => {
    if (!offboardDialogEmp) return [];
    return activeEmployees.filter(
      (e) => e.emp_reports_to_emp_id === offboardDialogEmp.emp_id
    );
  }, [activeEmployees, offboardDialogEmp]);

  const offboardTargetScopes = React.useMemo(() => {
    if (!offboardTargetMembership) return [];
    return memberGroupScopes.filter(
      (s) => s.mgs_mem_id === offboardTargetMembership.mem_id
    );
  }, [memberGroupScopes, offboardTargetMembership]);

  const eligibleReplacementManagers = React.useMemo(() => {
    if (!offboardDialogEmp) return [];
    return activeEmployees.filter((candidate) => {
      if (candidate.emp_id === offboardDialogEmp.emp_id) return false;
      // Ensure re-parenting each direct report to this candidate creates zero reporting cycles
      return offboardDirectReports.every(
        (report) =>
          detectReportingCycle(employees, report.emp_id, candidate.emp_id).ok
      );
    });
  }, [activeEmployees, employees, offboardDialogEmp, offboardDirectReports]);

  const replacementManagerItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const candidate of eligibleReplacementManagers) {
      map[candidate.emp_id] =
        `${candidate.emp_legal_full_name} (${candidate.emp_code})`;
    }
    return map;
  }, [eligibleReplacementManagers]);

  // Handlers — Direct Add Employee
  const handleOpenAddEmployee = () => {
    setAddEmpCode(computeNextEmployeeCode(employees));
    setAddFullName("");
    setAddJobTitle("");
    setAddEmail("");
    setAddOuId(
      authorizedOrgUnits.find((u) => !u.ou_is_root)?.ou_id ??
        authorizedOrgUnits[0]?.ou_id ??
        ""
    );
    setAddManagerId(activeEmployees[0]?.emp_id ?? "NONE");
    setAddEmpType("REGULAR");
    setAddTrackAttendance(true);
    setAddFormError(null);
    setAddSheetOpen(true);
  };

  const handleSubmitAddEmployee = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    const result = await addEmployee({
      emp_code: addEmpCode,
      emp_legal_full_name: addFullName,
      emp_job_title: addJobTitle,
      emp_email: addEmail,
      emp_ou_id: resolvedAddOuId,
      emp_reports_to_emp_id: addManagerId === "NONE" ? null : addManagerId,
      emp_employment_type: addEmpType,
      is_attendance_tracked: addTrackAttendance,
    });

    if (!result.ok) {
      setAddFormError(result.message);
      setNotice({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    setAddFormError(null);
    setAddSheetOpen(false);
    setNotice({ tone: "success", message: result.message });
  };

  // Handlers — Bulk CSV Import
  const handleOpenCsvImport = () => {
    if (!csvText.trim()) {
      setCsvText(
        buildValidSampleCsv(
          authorizedOrgUnits,
          employees,
          domainRecord.dmn_hostname
        )
      );
    }
    setCsvInlineError(null);
    setCsvSheetOpen(true);
  };

  const handleCommitCsv = async () => {
    const result = await commitBulkCsvEmployees(csvText);
    if (!result.ok) {
      setCsvInlineError(result.message);
      setNotice({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    setCsvInlineError(null);
    setCsvText("");
    setCsvSheetOpen(false);
    setNotice({ tone: "success", message: result.message });
  };

  // Handlers — Change Manager
  const handleOpenManagerDialog = (emp: WorkspaceEmployee) => {
    setManagerDialogEmp(emp);
    setProposedManagerId(emp.emp_reports_to_emp_id ?? "NONE");
    setManagerDialogError(null);
  };

  const handleSubmitChangeManager = async (
    event: React.FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    if (!managerDialogEmp) return;

    const targetManager =
      proposedManagerId === "NONE" ? null : proposedManagerId;
    const result = await reassignEmployeeManager(
      managerDialogEmp.emp_id,
      targetManager
    );

    if (!result.ok) {
      setManagerDialogError(result.message);
      setNotice({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    setManagerDialogError(null);
    setManagerDialogEmp(null);
    setNotice({ tone: "success", message: result.message });
  };

  // Handlers — Attendance Toggle
  const handleToggleAttendance = async (emp: WorkspaceEmployee) => {
    const result = await toggleEmployeeAttendanceTracked(emp.emp_id);
    setNotice({
      tone: result.ok ? "success" : "error",
      code: result.code,
      message: result.message,
    });
  };

  // Handlers — 1-Click Offboarding Kill Switch
  const handleOpenOffboardDialog = (emp: WorkspaceEmployee) => {
    const directReports = activeEmployees.filter(
      (e) => e.emp_reports_to_emp_id === emp.emp_id
    );
    const firstEligible = activeEmployees.find(
      (candidate) =>
        candidate.emp_id !== emp.emp_id &&
        directReports.every(
          (r) => detectReportingCycle(employees, r.emp_id, candidate.emp_id).ok
        )
    );

    setOffboardDialogEmp(emp);
    setReplacementManagerId(firstEligible?.emp_id ?? "");
    setOffboardDialogError(null);
  };

  const handleConfirmOffboarding = async () => {
    if (!offboardDialogEmp) return;
    const reparentTarget =
      offboardDirectReports.length > 0 ? replacementManagerId || null : null;

    const result = await offboardEmployee(
      offboardDialogEmp.emp_id,
      reparentTarget
    );
    if (!result.ok) {
      setOffboardDialogError(result.message);
      setNotice({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    setOffboardDialogError(null);
    setOffboardDialogEmp(null);
    setNotice({ tone: "success", message: result.message });
  };

  const isCorporateDomainMode =
    emailPolicy.pol_email_mode === "CORPORATE_DOMAIN_ONLY";

  return (
    <div className="space-y-6">
      {/* Header & Primary Roster Actions */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="secondary"
              className="gap-1.5 rounded-full bg-brand-teal-subtle px-2.5 py-1 text-xs font-semibold text-accent-foreground"
            >
              <Users className="size-3.5" aria-hidden="true" />
              <span>Staff Roster &amp; Reporting Tree</span>
            </Badge>
            <Badge
              variant="outline"
              className="rounded-full border-border font-mono text-[11px] font-semibold text-foreground tabular-nums"
            >
              {activeMember.isGlobalScope
                ? `${tenantActiveSeatCount} / ${entitlements.ent_seat_cap} active seats`
                : `${activeEmployees.length} scoped active · ${tenantActiveSeatCount} / ${entitlements.ent_seat_cap} tenant seats`}
            </Badge>
          </div>
          <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            Active Staff Directory &amp; Reporting Lines
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
            Manage active staff records, transactional bulk CSV onboarding,
            acyclic reporting hierarchies, attendance tracking, and immediate
            offboarding session revocation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            variant="outline"
            onClick={handleOpenCsvImport}
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg border-border-strong bg-card px-4 text-xs font-semibold text-foreground sm:text-sm"
          >
            <Upload className="size-4 text-brand-teal" aria-hidden="true" />
            <span>Bulk CSV Import</span>
          </Button>

          <Button
            type="button"
            onClick={handleOpenAddEmployee}
            className="min-h-11 min-w-11 scroll-mt-24 gap-2 rounded-lg px-4 text-xs font-semibold sm:text-sm"
          >
            <UserPlus className="size-4" aria-hidden="true" />
            <span>Add Employee</span>
          </Button>
        </div>
      </div>

      {/* Scoped HRBP Materialized-Path OU Wall Banner */}
      {activeMember.isOuScopedHr && (
        <div
          role="note"
          className="flex items-start gap-2.5 rounded-xl border border-primary/30 bg-primary-subtle/50 p-4 text-xs leading-relaxed text-foreground"
        >
          <ShieldCheck
            className="mt-0.5 size-4 shrink-0 text-primary"
            aria-hidden="true"
          />
          <p>
            <strong className="font-semibold">
              Assigned OU Scope Active ({activeMember.primaryOuPath} + child
              units · Rank {activeMember.grp_privilege_rank}):
            </strong>{" "}
            Directory rows, reporting changes, and offboarding actions are
            strictly filtered to your assigned materialized-path prefix.
            Finance &amp; Executive units remain hidden, and actions targeting
            equal-or-higher rank staff are blocked under{" "}
            <code className="rounded bg-card px-1.5 py-0.5 font-mono text-[11px] font-semibold">
              403_PRIVILEGE_CEILING
            </code>{" "}
            and{" "}
            <code className="rounded bg-card px-1.5 py-0.5 font-mono text-[11px] font-semibold">
              403_OUT_OF_OU_SCOPE
            </code>
            .
          </p>
        </div>
      )}

      {/* Explicit Display-Only Metadata Compliance Banner */}
      <div className="flex items-start gap-2.5 rounded-xl border border-border bg-brand-teal-subtle/60 p-4 text-xs leading-relaxed text-accent-foreground">
        <Info className="mt-0.5 size-4 shrink-0 text-brand-teal" aria-hidden="true" />
        <p>
          <strong className="font-semibold">
            Display-only title policy (<code>emp_job_title</code>):
          </strong>{" "}
          Job titles are purely descriptive metadata and never grant permissions
          or data visibility. All administrative capabilities come strictly from
          assigned security groups and organization unit scopes.
        </p>
      </div>

      {/* Live Roster Mutation Announcements (WCAG aria-live="polite") */}
      <div aria-live="polite" role="status">
        {notice && (
          <div
            className={cn(
              "flex items-start gap-2.5 rounded-xl border p-4 text-xs leading-relaxed font-medium",
              notice.tone === "error"
                ? "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                : notice.tone === "success"
                  ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                  : "border-border bg-surface-subtle text-foreground"
            )}
          >
            {notice.tone === "error" ? (
              <AlertTriangle
                className="mt-0.5 size-4 shrink-0"
                aria-hidden="true"
              />
            ) : (
              <CheckCircle2
                className="mt-0.5 size-4 shrink-0"
                aria-hidden="true"
              />
            )}
            <div className="min-w-0 flex-1 space-y-1">
              {notice.code && (
                <span className="inline-block rounded bg-card/80 px-1.5 py-0.5 font-mono text-[11px] font-semibold">
                  {notice.code}
                </span>
              )}
              <p>{notice.message}</p>
            </div>
          </div>
        )}
      </div>

      {/* Filter Bar */}
      <Card className="border border-border bg-card [--card-spacing:--spacing(4)]">
        <CardContent className="grid grid-cols-1 gap-3 lg:grid-cols-12 lg:items-end">
          <div className="space-y-1.5 lg:col-span-5">
            <label
              htmlFor="roster-search"
              className="block text-xs font-semibold text-foreground"
            >
              Search staff
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                id="roster-search"
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search by name, code, display title, or email..."
                className={cn(INPUT_CLASS, "pl-10")}
              />
            </div>
          </div>

          <div className="space-y-1.5 lg:col-span-4">
            <label
              htmlFor="roster-ou-filter"
              className="block text-xs font-semibold text-foreground"
            >
              Filter by organization unit
            </label>
            <Select
              items={ouFilterItems}
              value={resolvedOuFilter}
              onValueChange={(value) => {
                if (value) setOuFilter(value);
              }}
            >
              <SelectTrigger
                id="roster-ou-filter"
                className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(ouFilterItems).map(([id, label]) => (
                  <SelectItem key={id} value={id}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5 lg:col-span-3">
            <span className="block text-xs font-semibold text-foreground">
              Employment status
            </span>
            <div
              role="group"
              aria-label="Filter staff by status"
              className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1"
            >
              {(
                [
                  { id: "ACTIVE", label: `Active (${activeEmployees.length})` },
                  {
                    id: "TERMINATED",
                    label: `Separated (${terminatedEmployees.length})`,
                  },
                  { id: "ALL", label: "All" },
                ] as const
              ).map((option) => (
                <Button
                  key={option.id}
                  type="button"
                  variant={statusFilter === option.id ? "default" : "ghost"}
                  aria-pressed={statusFilter === option.id}
                  onClick={() => setStatusFilter(option.id)}
                  className="min-h-11 min-w-11 scroll-mt-24 rounded-md px-2 text-[11px] font-semibold"
                >
                  {option.label}
                </Button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Roster Table */}
      <Card className="border border-border bg-card [--card-spacing:--spacing(6)]">
        <CardHeader className="border-b border-border">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base font-semibold text-foreground">
                Staff Directory ({filteredEmployees.length}{" "}
                {filteredEmployees.length === 1 ? "record" : "records"})
              </CardTitle>
              <CardDescription className="text-xs text-muted-foreground">
                Keyboard-operable reporting line controls and attendance
                tracking toggles. Separated records remain soft-deactivated for
                audit retention.
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="pt-2">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="text-xs font-semibold text-muted-foreground">
                  Staff Member
                </TableHead>
                <TableHead className="text-xs font-semibold text-muted-foreground">
                  Display Title &amp; Group
                </TableHead>
                <TableHead className="text-xs font-semibold text-muted-foreground">
                  Organization Unit
                </TableHead>
                <TableHead className="text-xs font-semibold text-muted-foreground">
                  Reports To
                </TableHead>
                <TableHead className="text-xs font-semibold text-muted-foreground">
                  Attendance
                </TableHead>
                <TableHead className="text-right text-xs font-semibold text-muted-foreground">
                  Actions
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredEmployees.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className="py-10 text-center text-sm text-muted-foreground"
                  >
                    No staff records match your current filters.
                  </TableCell>
                </TableRow>
              ) : (
                filteredEmployees.map((emp) => {
                  const unit = unitById.get(emp.emp_ou_id);
                  const manager = emp.emp_reports_to_emp_id
                    ? employeeById.get(emp.emp_reports_to_emp_id)
                    : undefined;
                  const membership = membershipByEmpId.get(emp.emp_id);
                  const isActive = emp.emp_lifecycle_status === "ACTIVE";
                  const directCount = directReportCounts.get(emp.emp_id) ?? 0;

                  return (
                    <TableRow
                      key={emp.emp_id}
                      className={cn(!isActive && "bg-muted/35 opacity-85")}
                    >
                      {/* Staff Member */}
                      <TableCell className="py-3.5 align-top whitespace-normal">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-semibold text-foreground">
                              {emp.emp_legal_full_name}
                            </span>
                            <Badge
                              variant="outline"
                              className="rounded px-1.5 py-0 font-mono text-[10px] text-muted-foreground"
                            >
                              {emp.emp_code}
                            </Badge>
                          </div>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {emp.emp_email}
                          </p>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge
                              variant="secondary"
                              className={cn(
                                "rounded-full border px-2 py-0 text-[10px] font-semibold",
                                isActive
                                  ? "border-status-working-border bg-status-working-bg text-status-working-fg"
                                  : "border-status-overbreak-border bg-status-overbreak-bg text-status-overbreak-fg"
                              )}
                            >
                              {isActive
                                ? emp.emp_employment_type
                                : "SEPARATED · TERMINATED"}
                            </Badge>
                          </div>
                        </div>
                      </TableCell>

                      {/* Display Title & Security Group */}
                      <TableCell className="py-3.5 align-top whitespace-normal">
                        <div className="space-y-1.5">
                          <p className="text-xs font-medium text-foreground">
                            {emp.emp_job_title}
                          </p>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge
                              variant="secondary"
                              className="rounded-md bg-primary-subtle px-2 py-0.5 font-mono text-[10px] font-semibold text-primary"
                            >
                              {membership?.mem_primary_grp_code ?? "EMPLOYEE"}
                            </Badge>
                            {membership?.mem_aal2_verified && isActive && (
                              <Badge
                                variant="outline"
                                className="rounded-md border-brand-teal/40 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-brand-teal"
                              >
                                AAL2
                              </Badge>
                            )}
                          </div>
                        </div>
                      </TableCell>

                      {/* Organization Unit */}
                      <TableCell className="py-3.5 align-top whitespace-normal">
                        <div className="space-y-1">
                          <p className="text-xs font-medium text-foreground">
                            {unit?.ou_name ?? emp.emp_ou_id}
                          </p>
                          <code className="inline-block rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] text-brand-teal">
                            {unit?.ou_materialized_path ?? "—"}
                          </code>
                        </div>
                      </TableCell>

                      {/* Reports To */}
                      <TableCell className="py-3.5 align-top whitespace-normal">
                        <div className="space-y-1">
                          <p className="text-xs font-medium text-foreground">
                            {manager
                              ? manager.emp_legal_full_name
                              : isActive
                                ? "Top-level (None)"
                                : "—"}
                          </p>
                          {directCount > 0 && isActive && (
                            <Badge
                              variant="outline"
                              className="rounded-md border-border px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                            >
                              {directCount} direct{" "}
                              {directCount === 1 ? "report" : "reports"}
                            </Badge>
                          )}
                        </div>
                      </TableCell>

                      {/* Attendance Tracking Toggle */}
                      <TableCell className="py-3.5 align-top">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={!isActive}
                          aria-pressed={emp.is_attendance_tracked}
                          onClick={() => handleToggleAttendance(emp)}
                          aria-label={`${emp.is_attendance_tracked ? "Tracked" : "Exempt"} — toggle attendance tracking for ${emp.emp_legal_full_name}`}
                          className={cn(
                            "min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg px-3 text-xs font-semibold",
                            emp.is_attendance_tracked && isActive
                              ? "border-status-working-border bg-status-working-bg/70 text-status-working-fg hover:bg-status-working-bg"
                              : "border-border-strong bg-card text-muted-foreground hover:bg-muted/60"
                          )}
                        >
                          <Clock className="size-3.5" aria-hidden="true" />
                          <span>
                            {emp.is_attendance_tracked ? "Tracked" : "Exempt"}
                          </span>
                        </Button>
                      </TableCell>

                      {/* Row Actions */}
                      <TableCell className="py-3.5 text-right align-top">
                        {isActive ? (
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => handleOpenManagerDialog(emp)}
                              aria-label={`Change Manager for ${emp.emp_legal_full_name}`}
                              className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                            >
                              <GitBranch
                                className="size-3.5 text-primary"
                                aria-hidden="true"
                              />
                              <span>Change Manager</span>
                            </Button>

                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => handleOpenOffboardDialog(emp)}
                              aria-label={`Offboard ${emp.emp_legal_full_name}`}
                              className="min-h-11 min-w-11 scroll-mt-24 gap-1.5 rounded-lg border-status-overbreak-border bg-card px-3 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                            >
                              <UserMinus
                                className="size-3.5"
                                aria-hidden="true"
                              />
                              <span>Offboard</span>
                            </Button>
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground">
                            <ShieldCheck
                              className="size-3.5"
                              aria-hidden="true"
                            />
                            <span>Sessions Revoked</span>
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* ===================================================================== */}
      {/* DIRECT ADD EMPLOYEE SHEET                                             */}
      {/* ===================================================================== */}
      <Sheet open={addSheetOpen} onOpenChange={setAddSheetOpen}>
        <SheetContent
          side="right"
          className="w-full max-w-lg overflow-y-auto bg-card p-0 text-card-foreground sm:max-w-lg"
        >
          <SheetHeader className="border-b border-border px-6 py-5 pr-12">
            <SheetTitle className="flex items-center gap-2 text-lg font-semibold text-foreground">
              <UserPlus
                className="size-5 text-primary"
                aria-hidden="true"
              />
              <span>Add Active Employee</span>
            </SheetTitle>
            <SheetDescription className="text-xs leading-relaxed text-muted-foreground">
              Creates an active staff record and baseline membership. Shared
              role inboxes are blocked automatically.
              {isCorporateDomainMode
                ? ` Corporate Domain Mode enforces @${domainRecord.dmn_hostname}.`
                : ""}
            </SheetDescription>
          </SheetHeader>

          <form
            id="add-employee-form"
            onSubmit={handleSubmitAddEmployee}
            noValidate
            className="space-y-4 px-6 py-5"
          >
            {addFormError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs font-medium text-status-overbreak-fg"
              >
                <AlertTriangle
                  className="mt-0.5 size-4 shrink-0"
                  aria-hidden="true"
                />
                <span>{addFormError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <label
                  htmlFor="add-emp-name"
                  className="block text-xs font-semibold text-foreground"
                >
                  Legal full name
                </label>
                <input
                  id="add-emp-name"
                  type="text"
                  required
                  value={addFullName}
                  onChange={(event) => {
                    setAddFullName(event.target.value);
                    setAddFormError(null);
                  }}
                  placeholder="e.g., Denise Tan"
                  className={INPUT_CLASS}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="add-emp-code"
                  className="block text-xs font-semibold text-foreground"
                >
                  Employee code
                </label>
                <input
                  id="add-emp-code"
                  type="text"
                  required
                  value={addEmpCode}
                  onChange={(event) => {
                    setAddEmpCode(event.target.value);
                    setAddFormError(null);
                  }}
                  placeholder="CW-008"
                  className={cn(INPUT_CLASS, "font-mono")}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="add-emp-type"
                  className="block text-xs font-semibold text-foreground"
                >
                  Employment type
                </label>
                <Select
                  items={EMPLOYMENT_TYPE_ITEMS}
                  value={addEmpType}
                  onValueChange={(value) => {
                    if (value === "REGULAR" || value === "PROBATIONARY") {
                      setAddEmpType(value);
                    }
                  }}
                >
                  <SelectTrigger
                    id="add-emp-type"
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(EMPLOYMENT_TYPE_ITEMS).map(
                      ([val, label]) => (
                        <SelectItem key={val} value={val}>
                          {label}
                        </SelectItem>
                      )
                    )}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <label
                  htmlFor="add-emp-title"
                  className="block text-xs font-semibold text-foreground"
                >
                  Job title (display-only metadata)
                </label>
                <input
                  id="add-emp-title"
                  type="text"
                  required
                  value={addJobTitle}
                  onChange={(event) => {
                    setAddJobTitle(event.target.value);
                    setAddFormError(null);
                  }}
                  placeholder="e.g., Customer Support Associate"
                  className={INPUT_CLASS}
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <label
                  htmlFor="add-emp-email"
                  className="block text-xs font-semibold text-foreground"
                >
                  Individual email address
                </label>
                <input
                  id="add-emp-email"
                  type="email"
                  required
                  value={addEmail}
                  onChange={(event) => {
                    setAddEmail(event.target.value);
                    setAddFormError(null);
                  }}
                  placeholder={`denise.tan@${domainRecord.dmn_hostname}`}
                  aria-describedby="add-emp-email-hint"
                  className={cn(INPUT_CLASS, "font-mono")}
                />
                <p
                  id="add-emp-email-hint"
                  className="text-[11px] text-muted-foreground"
                >
                  Blocks generic shared inboxes (hr@, admin@, support@).
                  {isCorporateDomainMode
                    ? ` Must end with @${domainRecord.dmn_hostname}.`
                    : " Individual personal or corporate emails allowed under MFA."}
                </p>
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <label
                  htmlFor="add-emp-ou"
                  className="block text-xs font-semibold text-foreground"
                >
                  Organization unit
                </label>
                <Select
                  items={addOuItems}
                  value={resolvedAddOuId}
                  onValueChange={(value) => {
                    if (value) setAddOuId(value);
                  }}
                >
                  <SelectTrigger
                    id="add-emp-ou"
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(addOuItems).map(([id, label]) => (
                      <SelectItem key={id} value={id}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <label
                  htmlFor="add-emp-manager"
                  className="block text-xs font-semibold text-foreground"
                >
                  Reporting manager (<code>emp_reports_to_emp_id</code>)
                </label>
                <Select
                  items={activeManagerItems}
                  value={addManagerId}
                  onValueChange={(value) => {
                    if (value) setAddManagerId(value);
                  }}
                >
                  <SelectTrigger
                    id="add-emp-manager"
                    className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(activeManagerItems).map(([id, label]) => (
                      <SelectItem key={id} value={id}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <label
              htmlFor="add-emp-track-attendance"
              className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border bg-surface-subtle/50 px-3.5 py-2.5 text-xs font-medium text-foreground"
            >
              <Checkbox
                id="add-emp-track-attendance"
                checked={addTrackAttendance}
                onCheckedChange={(checked) =>
                  setAddTrackAttendance(Boolean(checked))
                }
              />
              <span>
                Track Attendance &amp; Breaks (<code>is_attendance_tracked</code>
                ) — uncheck for attendance-exempt founders or executives
              </span>
            </label>
          </form>

          <SheetFooter className="flex-row gap-2 border-t border-border bg-muted/30 px-6 py-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => setAddSheetOpen(false)}
              className="min-h-11 min-w-11 flex-1 scroll-mt-24 rounded-lg border-border-strong bg-card text-xs font-semibold text-foreground"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="add-employee-form"
              className="min-h-11 min-w-11 flex-1 scroll-mt-24 rounded-lg text-xs font-semibold"
            >
              Save Active Employee
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* ===================================================================== */}
      {/* BULK CSV IMPORT SHEET (ATOMIC TRANSACTIONAL VALIDATION)               */}
      {/* ===================================================================== */}
      <Sheet open={csvSheetOpen} onOpenChange={setCsvSheetOpen}>
        <SheetContent
          side="right"
          className="w-full max-w-2xl overflow-y-auto bg-card p-0 text-card-foreground sm:max-w-2xl"
        >
          <SheetHeader className="border-b border-border px-6 py-5 pr-12">
            <SheetTitle className="flex items-center gap-2 text-lg font-semibold text-foreground">
              <FileSpreadsheet
                className="size-5 text-brand-teal"
                aria-hidden="true"
              />
              <span>Transactional Bulk CSV Import</span>
            </SheetTitle>
            <SheetDescription className="text-xs leading-relaxed text-muted-foreground">
              Every row is validated before commit. If any row has a shared
              mailbox, duplicate code, invalid unit, domain policy mismatch, or
              reporting cycle, zero rows are committed.
            </SheetDescription>
          </SheetHeader>

          <div className="space-y-5 px-6 py-5">
            <div className="space-y-2 rounded-xl border border-border bg-surface-subtle/50 p-3.5 text-xs">
              <p className="font-semibold text-foreground">
                Required CSV Header Columns
              </p>
              <code className="block break-all rounded bg-card px-2.5 py-2 font-mono text-[11px] text-primary ring-1 ring-border/70">
                {REQUIRED_BULK_CSV_HEADERS.join(",")}
              </code>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setCsvText(
                      buildValidSampleCsv(
                        authorizedOrgUnits,
                        employees,
                        domainRecord.dmn_hostname
                      )
                    );
                    setCsvInlineError(null);
                  }}
                  className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card px-3 text-xs font-semibold text-foreground"
                >
                  Load Valid Sample CSV
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setCsvText(buildErrorSampleCsv(domainRecord.dmn_hostname));
                    setCsvInlineError(null);
                  }}
                  className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-status-overbreak-border bg-card px-3 text-xs font-semibold text-status-overbreak-fg hover:bg-status-overbreak-bg"
                >
                  Load CSV With Validation Errors
                </Button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="bulk-csv-textarea"
                className="block text-xs font-semibold text-foreground"
              >
                CSV payload (active policy:{" "}
                <span className="font-mono text-primary">
                  {emailPolicy.pol_email_mode}
                </span>
                {isCorporateDomainMode ? ` · @${domainRecord.dmn_hostname}` : ""}
                )
              </label>
              <textarea
                id="bulk-csv-textarea"
                rows={6}
                value={csvText}
                onChange={(event) => {
                  setCsvText(event.target.value);
                  setCsvInlineError(null);
                }}
                placeholder={REQUIRED_BULK_CSV_HEADERS.join(",")}
                className="w-full scroll-mt-24 rounded-lg border border-input bg-card p-3 font-mono text-xs leading-relaxed text-foreground placeholder:text-muted-foreground focus-visible:border-ring"
              />
            </div>

            {/* Live Atomic Validation Status & Table */}
            <div aria-live="polite" role="status" className="space-y-3">
              {csvInlineError && (
                <div className="rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs font-medium text-status-overbreak-fg">
                  {csvInlineError}
                </div>
              )}

              {csvValidation.ok && !csvExceedsSeatCap ? (
                <div className="flex items-start gap-2 rounded-xl border border-status-working-border bg-status-working-bg p-3.5 text-xs font-medium text-status-working-fg">
                  <CheckCircle2
                    className="mt-0.5 size-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span>
                    All {csvValidation.validRows.length} staff rows passed
                    validation and are ready for atomic commit.
                  </span>
                </div>
              ) : (
                <div className="flex items-start gap-2 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-3.5 text-xs font-medium text-status-overbreak-fg">
                  <AlertTriangle
                    className="mt-0.5 size-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span>
                    {csvExceedsSeatCap
                      ? `Seat cap exceeded: importing ${csvValidation.validRows.length} rows would exceed ${entitlements.ent_seat_cap} seats. Zero rows can be committed.`
                      : `Atomic guard active: ${csvValidation.errors.length} validation ${csvValidation.errors.length === 1 ? "error" : "errors"} detected. Resolve all errors before committing (zero partial imports).`}
                  </span>
                </div>
              )}

              {/* Validation Error Table */}
              {csvValidation.errors.length > 0 && (
                <div className="rounded-xl border border-status-overbreak-border/80 bg-card">
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="text-xs font-semibold text-muted-foreground">
                          Row
                        </TableHead>
                        <TableHead className="text-xs font-semibold text-muted-foreground">
                          Field &amp; Code
                        </TableHead>
                        <TableHead className="text-xs font-semibold text-muted-foreground">
                          Error Details
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {csvValidation.errors.map((err, index) => (
                        <TableRow
                          key={`${err.rowNumber}-${err.field}-${err.code}-${index}`}
                        >
                          <TableCell className="py-2.5 font-mono text-xs font-semibold text-status-overbreak-fg">
                            Row {err.rowNumber}
                          </TableCell>
                          <TableCell className="py-2.5 whitespace-normal">
                            <span className="block font-mono text-[11px] font-semibold text-foreground">
                              {err.field}
                            </span>
                            <code className="text-[10px] text-status-overbreak-fg">
                              {err.code}
                            </code>
                          </TableCell>
                          <TableCell className="py-2.5 text-xs text-foreground whitespace-normal">
                            {err.message}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}

              {/* Valid Preview Table */}
              {csvValidation.ok && csvValidation.validRows.length > 0 && (
                <div className="rounded-xl border border-border bg-card">
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="text-xs font-semibold text-muted-foreground">
                          Row / Code
                        </TableHead>
                        <TableHead className="text-xs font-semibold text-muted-foreground">
                          Staff &amp; Email
                        </TableHead>
                        <TableHead className="text-xs font-semibold text-muted-foreground">
                          Org Unit
                        </TableHead>
                        <TableHead className="text-xs font-semibold text-muted-foreground">
                          Reports To
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {csvValidation.validRows.map((row) => (
                        <TableRow key={`${row.rowNumber}-${row.employee_code}`}>
                          <TableCell className="py-2.5 font-mono text-xs font-semibold text-foreground">
                            #{row.rowNumber} · {row.employee_code}
                          </TableCell>
                          <TableCell className="py-2.5 whitespace-normal">
                            <p className="text-xs font-semibold text-foreground">
                              {row.legal_full_name}
                            </p>
                            <p className="font-mono text-[11px] text-muted-foreground">
                              {row.email}
                            </p>
                          </TableCell>
                          <TableCell className="py-2.5 text-xs text-foreground">
                            {row.resolved_ou_name}
                          </TableCell>
                          <TableCell className="py-2.5 font-mono text-xs text-muted-foreground">
                            {row.reports_to_code ?? "Top-level"}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>
          </div>

          <SheetFooter className="flex-row gap-2 border-t border-border bg-muted/30 px-6 py-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => setCsvSheetOpen(false)}
              className="min-h-11 min-w-11 flex-1 scroll-mt-24 rounded-lg border-border-strong bg-card text-xs font-semibold text-foreground"
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!csvValidation.ok || csvExceedsSeatCap}
              onClick={handleCommitCsv}
              className="min-h-11 min-w-11 flex-1 scroll-mt-24 rounded-lg text-xs font-semibold"
            >
              Commit All {csvValidation.validRows.length} Rows
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* ===================================================================== */}
      {/* CHANGE REPORTING MANAGER DIALOG (422 CYCLE GUARD)                     */}
      {/* ===================================================================== */}
      <Dialog
        open={managerDialogEmp !== null}
        onOpenChange={(open) => {
          if (!open) {
            setManagerDialogEmp(null);
            setManagerDialogError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
              <GitBranch
                className="size-4 text-primary"
                aria-hidden="true"
              />
              <span>Change Reporting Manager</span>
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
              Update <code>emp_reports_to_emp_id</code> for{" "}
              <strong className="font-semibold text-foreground">
                {managerDialogEmp?.emp_legal_full_name}
              </strong>
              . Self-reporting and multi-hop cycles are blocked with HTTP 422.
            </DialogDescription>
          </DialogHeader>

          <form
            id="change-manager-form"
            onSubmit={handleSubmitChangeManager}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <label
                htmlFor="change-manager-select"
                className="block text-xs font-semibold text-foreground"
              >
                Proposed reporting manager
              </label>
              <Select
                items={activeManagerItems}
                value={proposedManagerId}
                onValueChange={(value) => {
                  if (value) {
                    setProposedManagerId(value);
                    setManagerDialogError(null);
                  }
                }}
              >
                <SelectTrigger
                  id="change-manager-select"
                  className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(activeManagerItems).map(([id, label]) => (
                    <SelectItem key={id} value={id}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div aria-live="polite" role="status">
              {managerDialogError && (
                <div className="flex items-start gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs font-medium text-status-overbreak-fg">
                  <AlertTriangle
                    className="mt-0.5 size-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{managerDialogError}</span>
                </div>
              )}
            </div>
          </form>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setManagerDialogEmp(null);
                setManagerDialogError(null);
              }}
              className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card text-xs font-semibold text-foreground"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="change-manager-form"
              className="min-h-11 min-w-11 scroll-mt-24 rounded-lg text-xs font-semibold"
            >
              Update Manager
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ===================================================================== */}
      {/* 1-CLICK OFFBOARDING KILL SWITCH DIALOG (ATOMIC 4-STEP FLOW)           */}
      {/* ===================================================================== */}
      <Dialog
        open={offboardDialogEmp !== null}
        onOpenChange={(open) => {
          if (!open) {
            setOffboardDialogEmp(null);
            setOffboardDialogError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-semibold text-status-overbreak-fg">
              <ShieldAlert className="size-5 shrink-0" aria-hidden="true" />
              <span>1-Click Offboarding Kill Switch</span>
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
              Atomic 4-step separation for{" "}
              <strong className="font-semibold text-foreground">
                {offboardDialogEmp?.emp_legal_full_name} (
                {offboardDialogEmp?.emp_code})
              </strong>
              . Records are soft-deactivated (<code>SEPARATED</code> /{" "}
              <code>TERMINATED</code>) — never hard-deleted — while sessions and
              delegated scopes are revoked immediately.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {/* Step 1: Last ORG_OWNER Continuity Block (409) */}
            {offboardOwnerGuard && !offboardOwnerGuard.ok && (
              <div
                role="alert"
                className="space-y-2 rounded-xl border border-status-overbreak-border bg-status-overbreak-bg p-3.5 text-xs text-status-overbreak-fg"
              >
                <div className="flex items-start gap-2 font-semibold">
                  <AlertTriangle
                    className="mt-0.5 size-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span>
                    {offboardOwnerGuard.code} — Sole Active ORG_OWNER Protected
                  </span>
                </div>
                <p className="leading-relaxed">{offboardOwnerGuard.message}</p>
                <Link
                  href="/governance"
                  onClick={() => setOffboardDialogEmp(null)}
                  className="inline-flex min-h-9 items-center font-semibold underline underline-offset-4"
                >
                  Open Org &amp; Governance to promote a backup co-owner
                </Link>
              </div>
            )}

            {/* Step 2: Direct Report Re-Parenting Requirement */}
            {offboardDirectReports.length > 0 && (
              <div className="space-y-3 rounded-xl border border-status-break-border bg-status-break-bg/60 p-3.5 text-xs">
                <p className="font-semibold text-status-break-fg">
                  Re-parent {offboardDirectReports.length} direct{" "}
                  {offboardDirectReports.length === 1 ? "report" : "reports"}{" "}
                  first:
                </p>
                <ul className="flex flex-wrap gap-1.5">
                  {offboardDirectReports.map((report) => (
                    <li
                      key={report.emp_id}
                      className="rounded-md bg-card px-2 py-0.5 font-medium text-foreground ring-1 ring-border/70"
                    >
                      {report.emp_legal_full_name} ({report.emp_code})
                    </li>
                  ))}
                </ul>

                <div className="space-y-1.5">
                  <label
                    htmlFor="offboard-replacement-manager"
                    className="block font-semibold text-foreground"
                  >
                    Replacement reporting manager (required)
                  </label>
                  <Select
                    items={replacementManagerItems}
                    value={replacementManagerId}
                    onValueChange={(value) => {
                      if (value) {
                        setReplacementManagerId(value);
                        setOffboardDialogError(null);
                      }
                    }}
                  >
                    <SelectTrigger
                      id="offboard-replacement-manager"
                      className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium text-foreground data-[size=default]:h-11"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(replacementManagerItems).map(
                        ([id, label]) => (
                          <SelectItem key={id} value={id}>
                            {label}
                          </SelectItem>
                        )
                      )}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}

            {/* Steps 3 & 4 Summary */}
            <div className="rounded-xl border border-border bg-surface-subtle/50 p-3.5 text-xs">
              <p className="font-semibold text-foreground">
                Atomic actions executed upon confirmation:
              </p>
              <ol className="mt-2 list-decimal space-y-1 pl-4 text-muted-foreground">
                <li>
                  Verify multi-owner continuity and re-parent{" "}
                  {offboardDirectReports.length} direct{" "}
                  {offboardDirectReports.length === 1 ? "report" : "reports"}.
                </li>
                <li>
                  Set membership to <code>TERMINATED</code> and employee
                  lifecycle to <code>SEPARATED</code> (audit-preserved).
                </li>
                <li>
                  Strip {offboardTargetScopes.length} delegated{" "}
                  {offboardTargetScopes.length === 1 ? "scope" : "scopes"} from{" "}
                  <code>membership_group_scopes</code>.
                </li>
                <li>
                  Revoke all active sessions &amp; AAL2 tokens immediately.
                </li>
              </ol>
            </div>

            {offboardDialogError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs font-medium text-status-overbreak-fg"
              >
                <AlertTriangle
                  className="mt-0.5 size-4 shrink-0"
                  aria-hidden="true"
                />
                <span>{offboardDialogError}</span>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setOffboardDialogEmp(null);
                setOffboardDialogError(null);
              }}
              className="min-h-11 min-w-11 scroll-mt-24 rounded-lg border-border-strong bg-card text-xs font-semibold text-foreground"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={
                (offboardOwnerGuard !== null && !offboardOwnerGuard.ok) ||
                (offboardDirectReports.length > 0 && !replacementManagerId)
              }
              onClick={handleConfirmOffboarding}
              className="min-h-11 min-w-11 scroll-mt-24 rounded-lg bg-destructive text-xs font-semibold text-destructive-foreground hover:bg-destructive/90"
            >
              Confirm Offboarding &amp; Revoke Sessions
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
