import { z } from "zod";

export const auditTamperProbeSchema = z
  .object({
    operation: z.enum(["UPDATE", "DELETE"]),
    audId: z.string().uuid().optional(),
  })
  .strict();

export const createSecurityIncidentSchema = z
  .object({
    inc_title: z.string().min(5).max(200),
    inc_description: z.string().min(10).max(4000),
    inc_status: z
      .enum(["TRIAGE", "INVESTIGATING", "NPC_NOTIFIED", "CONTAINED", "CLOSED"])
      .optional(),
    inc_impact_confidentiality: z.boolean(),
    inc_impact_integrity: z.boolean(),
    inc_impact_availability: z.boolean(),
    inc_involves_spi: z.boolean(),
    inc_affected_subjects_count: z.number().int().min(0).max(10_000_000),
    inc_discovered_at: z.string().min(10).max(64),
    inc_npc_notified_at: z.string().max(64).nullable().optional(),
    inc_dbnms_ticket_ref: z.string().max(128).nullable().optional(),
    inc_remediation_summary: z.string().max(4000).optional(),
  })
  .strict();

export const updateSecurityIncidentSchema = z
  .object({
    incId: z.string().uuid(),
    inc_status: z.enum([
      "TRIAGE",
      "INVESTIGATING",
      "NPC_NOTIFIED",
      "CONTAINED",
      "CLOSED",
    ]),
    inc_dbnms_ticket_ref: z.string().max(128).nullable().optional(),
    inc_remediation_summary: z.string().min(5).max(4000),
  })
  .strict();

export const toggleAiGovernanceSchema = z
  .object({
    nextEnabled: z.boolean(),
    piaAttested: z.boolean(),
  })
  .strict();

export const asirYearQuerySchema = z.coerce.number().int().min(2020).max(2100);
