-- #327 (architecture K9): a ride's VID snapshot is append-only, like the other
-- protected records (protected_record_refuse() is 0018's). Trigger names are
-- mirrored in `db/src/protected-tables.ts`.
DROP TRIGGER IF EXISTS ride_snapshots_protect ON ride_snapshots;
--> statement-breakpoint
CREATE TRIGGER ride_snapshots_protect BEFORE UPDATE OR DELETE ON ride_snapshots FOR EACH ROW EXECUTE FUNCTION protected_record_refuse();
--> statement-breakpoint
DROP TRIGGER IF EXISTS ride_snapshots_protect_truncate ON ride_snapshots;
--> statement-breakpoint
-- Row triggers do not fire on TRUNCATE.
CREATE TRIGGER ride_snapshots_protect_truncate BEFORE TRUNCATE ON ride_snapshots FOR EACH STATEMENT EXECUTE FUNCTION protected_record_refuse();
--> statement-breakpoint
-- The outbox row is mutable; its updated_at is the database's (0003's function).
DROP TRIGGER IF EXISTS vid_deliveries_set_updated_at ON vid_deliveries;
--> statement-breakpoint
CREATE TRIGGER vid_deliveries_set_updated_at BEFORE UPDATE ON vid_deliveries FOR EACH ROW EXECUTE FUNCTION set_updated_at();
