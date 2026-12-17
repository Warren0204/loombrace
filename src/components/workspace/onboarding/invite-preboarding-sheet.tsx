"use client";

import * as React from "react";
import { AlertTriangle, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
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
import type { HrOnboardingNoticePayload } from "@/components/workspace/hr-onboarding-panel";
import { useWorkspaceState } from "@/components/workspace/workspace-state-provider";
import { cn } from "@/lib/utils";
import { getAuthorizedOrgUnits } from "@/lib/workspace/team-access";

export interface InvitePreBoardingSheetProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onNotify: (notice: HrOnboardingNoticePayload) => void;
}

const INPUT_CLASS =
  "w-full min-h-11 scroll-mt-24 rounded-lg border border-input bg-card px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:border-ring aria-invalid:border-destructive";

export function InvitePreBoardingSheet({
  open,
  onOpenChange,
  onNotify,
}: InvitePreBoardingSheetProps) {
  const {
    activeMember,
    orgUnits,
    employees,
    checklistTemplates,
    invitePreBoardingHire,
  } = useWorkspaceState();

  const authorizedOus = React.useMemo(
    () => getAuthorizedOrgUnits(activeMember, orgUnits),
    [activeMember, orgUnits]
  );

  const activeManagers = React.useMemo(
    () => employees.filter((emp) => emp.emp_lifecycle_status === "ACTIVE"),
    [employees]
  );

  const [fullName, setFullName] = React.useState("");
  const [jobTitle, setJobTitle] = React.useState("");
  const [personalEmail, setPersonalEmail] = React.useState("");
  const [ouId, setOuId] = React.useState<string>("");
  const [managerId, setManagerId] = React.useState<string>("");
  const [checklistTplId, setChecklistTplId] =
    React.useState<string>("chk-ph-standard");
  const [startDate, setStartDate] = React.useState("2027-01-05");
  const [formError, setFormError] = React.useState<string | null>(null);

  const resolvedOuId = authorizedOus.some((unit) => unit.ou_id === ouId)
    ? ouId
    : (authorizedOus.find((u) => !u.ou_is_root)?.ou_id ??
      authorizedOus[0]?.ou_id ??
      "");

  const resolvedManagerId = activeManagers.some(
    (emp) => emp.emp_id === managerId
  )
    ? managerId
    : (activeManagers.find((emp) => emp.emp_ou_id === resolvedOuId)?.emp_id ??
      activeManagers[0]?.emp_id ??
      "");

  const ouItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const unit of authorizedOus) {
      map[unit.ou_id] = `${unit.ou_name} (${unit.ou_materialized_path})`;
    }
    return map;
  }, [authorizedOus]);

  const managerItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const emp of activeManagers) {
      map[emp.emp_id] = `${emp.emp_legal_full_name} (${emp.emp_code})`;
    }
    return map;
  }, [activeManagers]);

  const checklistItems = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const tpl of checklistTemplates) {
      map[tpl.chk_id] = tpl.chk_name;
    }
    return map;
  }, [checklistTemplates]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setFormError(null);
    }
    onOpenChange(nextOpen);
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = await invitePreBoardingHire({
      emp_legal_full_name: fullName,
      emp_job_title: jobTitle,
      emp_personal_email: personalEmail,
      emp_ou_id: resolvedOuId,
      emp_reports_to_emp_id: resolvedManagerId,
      emp_checklist_tpl_id: checklistTplId,
      emp_target_start_date: startDate,
    });

    if (!result.ok) {
      setFormError(result.message);
      onNotify({
        tone: "error",
        code: result.code,
        message: result.message,
      });
      return;
    }

    setFullName("");
    setJobTitle("");
    setPersonalEmail("");
    setFormError(null);
    onOpenChange(false);
    onNotify({
      tone: "success",
      message: result.message,
    });
  };

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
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
            <span>Invite Pre-Boarding Hire</span>
          </SheetTitle>
          <SheetDescription className="text-xs leading-relaxed text-muted-foreground">
            Creates a sandboxed PRE_BOARDING candidate using an individual
            personal email (rejects generic shared mailboxes like hr@, admin@,
            info@) strictly inside your authorized organization units.
          </SheetDescription>
        </SheetHeader>

        <form
          id="invite-preboarding-form"
          onSubmit={handleSubmit}
          noValidate
          className="space-y-4 px-6 py-5"
        >
          {formError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-status-overbreak-border bg-status-overbreak-bg p-3 text-xs font-medium text-status-overbreak-fg"
            >
              <AlertTriangle
                className="mt-0.5 size-4 shrink-0"
                aria-hidden="true"
              />
              <span>{formError}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="pre-legal-name"
              className="block text-xs font-semibold text-foreground"
            >
              Candidate legal full name
            </label>
            <input
              id="pre-legal-name"
              type="text"
              required
              value={fullName}
              onChange={(event) => {
                setFullName(event.target.value);
                setFormError(null);
              }}
              placeholder="e.g., Bianca Aquino"
              className={INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="pre-job-title"
              className="block text-xs font-semibold text-foreground"
            >
              Job title (display-only metadata)
            </label>
            <input
              id="pre-job-title"
              type="text"
              required
              value={jobTitle}
              onChange={(event) => {
                setJobTitle(event.target.value);
                setFormError(null);
              }}
              placeholder="e.g., Workforce Support Analyst"
              className={INPUT_CLASS}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="pre-personal-email"
              className="block text-xs font-semibold text-foreground"
            >
              Personal pre-boarding email (
              <code className="font-mono">emp_personal_email</code>)
            </label>
            <input
              id="pre-personal-email"
              type="email"
              required
              value={personalEmail}
              onChange={(event) => {
                setPersonalEmail(event.target.value);
                setFormError(null);
              }}
              placeholder="bianca.aquino@personal.example"
              aria-describedby="pre-personal-email-hint"
              className={cn(INPUT_CLASS, "font-mono")}
            />
            <p
              id="pre-personal-email-hint"
              className="text-[11px] text-muted-foreground"
            >
              Shared role mailboxes (hr@, admin@, info@, payroll@) are blocked
              automatically.
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="pre-target-ou"
              className="block text-xs font-semibold text-foreground"
            >
              Target organization unit (authorized scope only)
            </label>
            <Select
              items={ouItems}
              value={resolvedOuId}
              onValueChange={(value) => {
                if (value) setOuId(value);
              }}
            >
              <SelectTrigger
                id="pre-target-ou"
                className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(ouItems).map(([id, label]) => (
                  <SelectItem key={id} value={id}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="pre-manager"
              className="block text-xs font-semibold text-foreground"
            >
              Reporting manager (
              <code className="font-mono">emp_reports_to_emp_id</code>)
            </label>
            <Select
              items={managerItems}
              value={resolvedManagerId}
              onValueChange={(value) => {
                if (value) setManagerId(value);
              }}
            >
              <SelectTrigger
                id="pre-manager"
                className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(managerItems).map(([id, label]) => (
                  <SelectItem key={id} value={id}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="pre-checklist-tpl"
                className="block text-xs font-semibold text-foreground"
              >
                201 checklist template
              </label>
              <Select
                items={checklistItems}
                value={checklistTplId}
                onValueChange={(value) => {
                  if (value) setChecklistTplId(value);
                }}
              >
                <SelectTrigger
                  id="pre-checklist-tpl"
                  className="min-h-11 w-full scroll-mt-24 rounded-lg border-input bg-card px-3 text-xs font-medium data-[size=default]:h-11"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(checklistItems).map(([id, label]) => (
                    <SelectItem key={id} value={id}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="pre-start-date"
                className="block text-xs font-semibold text-foreground"
              >
                Target start date
              </label>
              <input
                id="pre-start-date"
                type="date"
                required
                value={startDate}
                onChange={(event) => setStartDate(event.target.value)}
                className={cn(INPUT_CLASS, "font-mono text-xs")}
              />
            </div>
          </div>
        </form>

        <SheetFooter className="flex-row gap-2 border-t border-border bg-muted/30 px-6 py-4">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            className="min-h-11 min-w-11 flex-1 scroll-mt-24 rounded-lg border-border-strong bg-card text-xs font-semibold"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form="invite-preboarding-form"
            className="min-h-11 min-w-11 flex-1 scroll-mt-24 rounded-lg text-xs font-semibold"
          >
            Send Pre-Boarding Invite
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
