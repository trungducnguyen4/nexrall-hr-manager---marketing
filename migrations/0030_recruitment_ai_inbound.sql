-- ════════════════════════════════════════════════════════════════════════════
--  Migration 0030: Inbound Gmail CV Intake & AI CV Scanner Fields
-- ════════════════════════════════════════════════════════════════════════════

-- Note: Columns on candidates and recruitment_automation_settings are also
-- idempotently ensured by ensureRecruitmentSchema() using prepare().run().
CREATE INDEX IF NOT EXISTS idx_candidates_ext_msg_id ON candidates(external_message_id);
