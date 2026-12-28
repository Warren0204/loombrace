-- =============================================================================
-- Loombrace Post-Migration Security Enforcement (Policy-Grounded Employee
-- Handbook RAG — `HANDBOOK_RAG` PIA Scope):
-- 1. Least-privilege runtime grants for `loombrace_app`:
--    - `ai_handbook_documents`: REVOKE DELETE; GRANT SELECT, INSERT, UPDATE
--    - `ai_handbook_chunks`: REVOKE UPDATE, DELETE; GRANT SELECT, INSERT (append-only)
--    - `ai_handbook_queries`: REVOKE DELETE; GRANT SELECT, INSERT, UPDATE
-- 2. ENABLE + FORCE ROW LEVEL SECURITY on all 3 tables
-- 3. `trg_ai_handbook_documents_guard`:
--    - INSERT: DRAFT only, null publish/archive audit fields, same-tenant ahd_ou_id
--    - DELETE: unconditionally prohibited (405_AI_HANDBOOK_IMMUTABLE)
--    - UPDATE: DRAFT edits/archive (no publish metadata), DRAFT -> PUBLISHED
--      requiring exact chunk count match (> 0), PUBLISHED -> ARCHIVED strictly
--      locking all 16 content/identity/publication columns, ARCHIVED locked
-- 4. `trg_ai_handbook_chunks_immutable`:
--    - INSERT: parent document must match ahc_org_id and have ahd_status = 'DRAFT'
--    - UPDATE / DELETE: unconditionally prohibited (405_AI_HANDBOOK_IMMUTABLE)
-- 5. `trg_ai_handbook_queries_guard`:
--    - INSERT: org_ai_features_enabled = true, active PIA covering HANDBOOK_RAG,
--      same-tenant ahq_requester_ou_id if non-null, UNREVIEWED feedback state
--    - DELETE: unconditionally prohibited (405_AI_HANDBOOK_QUERY_IMMUTABLE)
--    - UPDATE: strictly UNREVIEWED -> HELPFUL | FLAGGED_FOR_HR_REVIEW locking
--      all 14 immutable Q&A columns
--
-- Strictly idempotent. Intentionally excluded from `drizzle/meta/_journal.json`
-- so it executes safely right after `drizzle-kit migrate` and prior RLS scripts.
-- =============================================================================

-- 1. Least-Privilege Runtime Grants
REVOKE DELETE ON TABLE public.ai_handbook_documents FROM loombrace_app;
GRANT SELECT, INSERT, UPDATE ON TABLE public.ai_handbook_documents TO loombrace_app;

REVOKE UPDATE, DELETE ON TABLE public.ai_handbook_chunks FROM loombrace_app;
GRANT SELECT, INSERT ON TABLE public.ai_handbook_chunks TO loombrace_app;

REVOKE DELETE ON TABLE public.ai_handbook_queries FROM loombrace_app;
GRANT SELECT, INSERT, UPDATE ON TABLE public.ai_handbook_queries TO loombrace_app;

-- 2. Enable & Force Row Level Security on all 3 handbook RAG tables
ALTER TABLE public.ai_handbook_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_handbook_documents FORCE ROW LEVEL SECURITY;

ALTER TABLE public.ai_handbook_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_handbook_chunks FORCE ROW LEVEL SECURITY;

ALTER TABLE public.ai_handbook_queries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_handbook_queries FORCE ROW LEVEL SECURITY;

-- 3. Handbook Document Lifecycle & Immutability Guard Trigger
CREATE OR REPLACE FUNCTION public.fn_guard_ai_handbook_documents()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_ou_in_org boolean;
  v_actual_chunk_count integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.ahd_status IS DISTINCT FROM 'DRAFT'
       OR NEW.ahd_published_at IS NOT NULL
       OR NEW.ahd_published_by_usr_id IS NOT NULL
       OR NEW.ahd_archived_at IS NOT NULL
       OR NEW.ahd_archived_by_usr_id IS NOT NULL THEN
      RAISE EXCEPTION
        'ai_handbook_documents must be inserted in DRAFT status with null publish and archive metadata (405_AI_HANDBOOK_IMMUTABLE)'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.ahd_ou_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
          FROM public.org_units
         WHERE ou_id = NEW.ahd_ou_id
           AND ou_org_id = NEW.ahd_org_id
      ) INTO v_ou_in_org;

      IF v_ou_in_org IS DISTINCT FROM true THEN
        RAISE EXCEPTION
          'Target organization unit does not belong to this organization (403_OUT_OF_OU_SCOPE)'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION
      'ai_handbook_documents records are immutable; DELETE is prohibited (405_AI_HANDBOOK_IMMUTABLE)'
      USING ERRCODE = '42501';
  END IF;

  -- TG_OP = 'UPDATE'
  IF OLD.ahd_status = 'DRAFT' THEN
    IF NEW.ahd_id IS DISTINCT FROM OLD.ahd_id
       OR NEW.ahd_org_id IS DISTINCT FROM OLD.ahd_org_id
       OR NEW.ahd_authored_by_usr_id IS DISTINCT FROM OLD.ahd_authored_by_usr_id
       OR NEW.ahd_created_at IS DISTINCT FROM OLD.ahd_created_at THEN
      RAISE EXCEPTION
        'ai_handbook_documents identity and authorship columns cannot be mutated (405_AI_HANDBOOK_IMMUTABLE)'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.ahd_ou_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
          FROM public.org_units
         WHERE ou_id = NEW.ahd_ou_id
           AND ou_org_id = NEW.ahd_org_id
      ) INTO v_ou_in_org;

      IF v_ou_in_org IS DISTINCT FROM true THEN
        RAISE EXCEPTION
          'Target organization unit does not belong to this organization (403_OUT_OF_OU_SCOPE)'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    IF NEW.ahd_status = 'DRAFT' THEN
      IF NEW.ahd_published_at IS NOT NULL
         OR NEW.ahd_published_by_usr_id IS NOT NULL
         OR NEW.ahd_archived_at IS NOT NULL
         OR NEW.ahd_archived_by_usr_id IS NOT NULL THEN
        RAISE EXCEPTION
          'DRAFT handbook documents cannot carry publish or archive audit timestamps/actors (405_AI_HANDBOOK_IMMUTABLE)'
          USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    END IF;

    IF NEW.ahd_status = 'ARCHIVED' THEN
      IF NEW.ahd_published_at IS NOT NULL
         OR NEW.ahd_published_by_usr_id IS NOT NULL
         OR NEW.ahd_archived_at IS NULL THEN
        RAISE EXCEPTION
          'DRAFT -> ARCHIVED transition forbids publish metadata and requires ahd_archived_at (405_AI_HANDBOOK_IMMUTABLE)'
          USING ERRCODE = '42501';
      END IF;
      RETURN NEW;
    END IF;

    IF NEW.ahd_status = 'PUBLISHED' THEN
      IF NEW.ahd_published_by_usr_id IS NULL
         OR NEW.ahd_published_at IS NULL
         OR NEW.ahd_archived_at IS NOT NULL
         OR NEW.ahd_archived_by_usr_id IS NOT NULL
         OR NEW.ahd_chunk_count IS NULL
         OR NEW.ahd_chunk_count <= 0 THEN
        RAISE EXCEPTION
          'DRAFT -> PUBLISHED requires publisher, publish timestamp, no archive metadata, and positive chunk count (405_AI_HANDBOOK_IMMUTABLE)'
          USING ERRCODE = '42501';
      END IF;

      SELECT count(*)::int
        INTO v_actual_chunk_count
        FROM public.ai_handbook_chunks
       WHERE ahc_ahd_id = NEW.ahd_id
         AND ahc_org_id = NEW.ahd_org_id;

      IF v_actual_chunk_count <= 0
         OR NEW.ahd_chunk_count IS DISTINCT FROM v_actual_chunk_count THEN
        RAISE EXCEPTION
          'DRAFT -> PUBLISHED requires ahd_chunk_count to exactly match persisted ai_handbook_chunks count (> 0) (405_AI_HANDBOOK_IMMUTABLE)'
          USING ERRCODE = '42501';
      END IF;

      RETURN NEW;
    END IF;

    RAISE EXCEPTION
      'Invalid ai_handbook_documents status transition from DRAFT (405_AI_HANDBOOK_IMMUTABLE)'
      USING ERRCODE = '42501';
  END IF;

  IF OLD.ahd_status = 'PUBLISHED' THEN
    IF NEW.ahd_status = 'ARCHIVED'
       AND NEW.ahd_archived_at IS NOT NULL
       AND NOT (NEW.ahd_id IS DISTINCT FROM OLD.ahd_id)
       AND NOT (NEW.ahd_org_id IS DISTINCT FROM OLD.ahd_org_id)
       AND NOT (NEW.ahd_ou_id IS DISTINCT FROM OLD.ahd_ou_id)
       AND NOT (NEW.ahd_slug IS DISTINCT FROM OLD.ahd_slug)
       AND NOT (NEW.ahd_title IS DISTINCT FROM OLD.ahd_title)
       AND NOT (NEW.ahd_category IS DISTINCT FROM OLD.ahd_category)
       AND NOT (NEW.ahd_version_label IS DISTINCT FROM OLD.ahd_version_label)
       AND NOT (NEW.ahd_audience_scope IS DISTINCT FROM OLD.ahd_audience_scope)
       AND NOT (NEW.ahd_effective_date IS DISTINCT FROM OLD.ahd_effective_date)
       AND NOT (NEW.ahd_source_markdown IS DISTINCT FROM OLD.ahd_source_markdown)
       AND NOT (NEW.ahd_content_sha256 IS DISTINCT FROM OLD.ahd_content_sha256)
       AND NOT (NEW.ahd_chunk_count IS DISTINCT FROM OLD.ahd_chunk_count)
       AND NOT (NEW.ahd_authored_by_usr_id IS DISTINCT FROM OLD.ahd_authored_by_usr_id)
       AND NOT (NEW.ahd_published_by_usr_id IS DISTINCT FROM OLD.ahd_published_by_usr_id)
       AND NOT (NEW.ahd_published_at IS DISTINCT FROM OLD.ahd_published_at)
       AND NOT (NEW.ahd_created_at IS DISTINCT FROM OLD.ahd_created_at) THEN
      RETURN NEW;
    END IF;

    RAISE EXCEPTION
      'PUBLISHED ai_handbook_documents only permit PUBLISHED -> ARCHIVED without mutating content or publication metadata (405_AI_HANDBOOK_IMMUTABLE)'
      USING ERRCODE = '42501';
  END IF;

  RAISE EXCEPTION
    'ARCHIVED ai_handbook_documents are permanently immutable (405_AI_HANDBOOK_IMMUTABLE)'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_ai_handbook_documents_guard ON public.ai_handbook_documents;
CREATE TRIGGER trg_ai_handbook_documents_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.ai_handbook_documents
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_guard_ai_handbook_documents();

-- 4. Append-Only Handbook Chunks Immutability Trigger
CREATE OR REPLACE FUNCTION public.fn_guard_ai_handbook_chunks()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_doc_org_id uuid;
  v_doc_status public.enum_ahd_status;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT ahd_org_id, ahd_status
      INTO v_doc_org_id, v_doc_status
      FROM public.ai_handbook_documents
     WHERE ahd_id = NEW.ahc_ahd_id;

    IF NOT FOUND OR v_doc_org_id IS DISTINCT FROM NEW.ahc_org_id THEN
      RAISE EXCEPTION
        'Target ai_handbook_documents record does not belong to this organization (403_CROSS_TENANT_DOCUMENT_FORBIDDEN)'
        USING ERRCODE = '42501';
    END IF;

    IF v_doc_status IS DISTINCT FROM 'DRAFT' THEN
      RAISE EXCEPTION
        'ai_handbook_chunks may only be inserted while parent handbook document is in DRAFT status (405_AI_HANDBOOK_IMMUTABLE)'
        USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
  END IF;

  RAISE EXCEPTION
    'ai_handbook_chunks is strictly append-only; UPDATE and DELETE are prohibited (405_AI_HANDBOOK_IMMUTABLE)'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_ai_handbook_chunks_immutable ON public.ai_handbook_chunks;
CREATE TRIGGER trg_ai_handbook_chunks_immutable
  BEFORE INSERT OR UPDATE OR DELETE ON public.ai_handbook_chunks
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_guard_ai_handbook_chunks();

-- 5. Handbook Q&A Ledger Defense-in-Depth Guard & Immutability Trigger
CREATE OR REPLACE FUNCTION public.fn_guard_ai_handbook_queries()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_ai_enabled boolean;
  v_has_rag_pia boolean;
  v_ou_in_org boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT org_ai_features_enabled
      INTO v_ai_enabled
      FROM public.organizations
     WHERE org_id = NEW.ahq_org_id;

    IF NOT FOUND OR v_ai_enabled IS DISTINCT FROM true THEN
      RAISE EXCEPTION
        'Optional AI features are disabled for this organization (403_AI_FEATURES_DISABLED)'
        USING ERRCODE = '42501';
    END IF;

    SELECT EXISTS (
      SELECT 1
        FROM public.ai_pia_attestations
       WHERE pia_id = NEW.ahq_pia_id
         AND pia_org_id = NEW.ahq_org_id
         AND pia_status = 'ACTIVE'
         AND pia_enabled_scopes_json @> '["HANDBOOK_RAG"]'::jsonb
    ) INTO v_has_rag_pia;

    IF v_has_rag_pia IS DISTINCT FROM true THEN
      RAISE EXCEPTION
        'Active NPC Circular No. 2026-01 PIA attestation covering HANDBOOK_RAG is required (403_AI_PIA_SCOPE_REQUIRED)'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.ahq_requester_ou_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
          FROM public.org_units
         WHERE ou_id = NEW.ahq_requester_ou_id
           AND ou_org_id = NEW.ahq_org_id
      ) INTO v_ou_in_org;

      IF v_ou_in_org IS DISTINCT FROM true THEN
        RAISE EXCEPTION
          'Requester organization unit does not belong to this organization (403_OUT_OF_OU_SCOPE)'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    IF NEW.ahq_feedback_status IS DISTINCT FROM 'UNREVIEWED'
       OR NEW.ahq_feedback_by_usr_id IS NOT NULL
       OR NEW.ahq_feedback_at IS NOT NULL THEN
      RAISE EXCEPTION
        'ai_handbook_queries must be inserted with UNREVIEWED feedback and null feedback metadata (405_AI_HANDBOOK_QUERY_IMMUTABLE)'
        USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION
      'ai_handbook_queries records are immutable; DELETE is prohibited (405_AI_HANDBOOK_QUERY_IMMUTABLE)'
      USING ERRCODE = '42501';
  END IF;

  -- TG_OP = 'UPDATE': permit strictly the single forward human-review transition
  -- UNREVIEWED -> HELPFUL | FLAGGED_FOR_HR_REVIEW locking all 14 Q&A columns.
  IF OLD.ahq_feedback_status = 'UNREVIEWED'
     AND NEW.ahq_feedback_status IN ('HELPFUL', 'FLAGGED_FOR_HR_REVIEW')
     AND NEW.ahq_feedback_by_usr_id IS NOT NULL
     AND NEW.ahq_feedback_at IS NOT NULL
     AND NOT (NEW.ahq_id IS DISTINCT FROM OLD.ahq_id)
     AND NOT (NEW.ahq_org_id IS DISTINCT FROM OLD.ahq_org_id)
     AND NOT (NEW.ahq_pia_id IS DISTINCT FROM OLD.ahq_pia_id)
     AND NOT (NEW.ahq_requested_by_usr_id IS DISTINCT FROM OLD.ahq_requested_by_usr_id)
     AND NOT (NEW.ahq_requester_role_snapshot IS DISTINCT FROM OLD.ahq_requester_role_snapshot)
     AND NOT (NEW.ahq_requester_ou_id IS DISTINCT FROM OLD.ahq_requester_ou_id)
     AND NOT (NEW.ahq_question_text IS DISTINCT FROM OLD.ahq_question_text)
     AND NOT (NEW.ahq_question_fingerprint IS DISTINCT FROM OLD.ahq_question_fingerprint)
     AND NOT (NEW.ahq_provider_mode IS DISTINCT FROM OLD.ahq_provider_mode)
     AND NOT (NEW.ahq_model_identifier IS DISTINCT FROM OLD.ahq_model_identifier)
     AND NOT (NEW.ahq_grounded_citation_count IS DISTINCT FROM OLD.ahq_grounded_citation_count)
     AND NOT (NEW.ahq_abstained IS DISTINCT FROM OLD.ahq_abstained)
     AND NOT (NEW.ahq_response_json IS DISTINCT FROM OLD.ahq_response_json)
     AND NOT (NEW.ahq_created_at IS DISTINCT FROM OLD.ahq_created_at) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION
    'ai_handbook_queries only permits UNREVIEWED -> HELPFUL | FLAGGED_FOR_HR_REVIEW without mutating Q&A columns (405_AI_HANDBOOK_QUERY_IMMUTABLE)'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_ai_handbook_queries_guard ON public.ai_handbook_queries;
CREATE TRIGGER trg_ai_handbook_queries_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.ai_handbook_queries
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_guard_ai_handbook_queries();
