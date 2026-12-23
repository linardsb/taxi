-- #319 (architecture K3): approval decisions are append-only, like the other
-- protected records (protected_record_refuse() is 0018's). Trigger names are
-- mirrored in `db/src/protected-tables.ts`.
DROP TRIGGER IF EXISTS approval_decisions_protect ON approval_decisions;
--> statement-breakpoint
CREATE TRIGGER approval_decisions_protect BEFORE UPDATE OR DELETE ON approval_decisions FOR EACH ROW EXECUTE FUNCTION protected_record_refuse();
--> statement-breakpoint
DROP TRIGGER IF EXISTS approval_decisions_protect_truncate ON approval_decisions;
--> statement-breakpoint
-- Row triggers do not fire on TRUNCATE.
CREATE TRIGGER approval_decisions_protect_truncate BEFORE TRUNCATE ON approval_decisions FOR EACH STATEMENT EXECUTE FUNCTION protected_record_refuse();
