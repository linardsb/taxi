-- #319 (architecture K1 "corrections are appends", K3): every change to a
-- carrier or a car keeps its previous values. The database writes the
-- history, so no code path (driver route, admin route, raw SQL) can skip it.
-- The whole previous row is stored as jsonb, so a column added later is in
-- the history by default. The trigger fires only when the row changed: a
-- no-op save writes nothing. Trigger names are mirrored in
-- `db/src/protected-tables.ts`, whose test checks each exists and is enabled.

-- TG_ARGV[0]: the version table; TG_ARGV[1]: its column naming the record.
-- Uses OLD.id, which fits carriers and vehicles; `drivers` (keyed by
-- user_id) needs its own argument when its history arrives.
CREATE OR REPLACE FUNCTION record_previous_version() RETURNS trigger AS $$
BEGIN
  EXECUTE format('INSERT INTO %I (%I, previous) VALUES ($1, $2)', TG_ARGV[0], TG_ARGV[1])
    USING OLD.id, to_jsonb(OLD);
  RETURN NULL;
END; $$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS carriers_record_version ON carriers;
--> statement-breakpoint
CREATE TRIGGER carriers_record_version AFTER UPDATE ON carriers FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION record_previous_version('carrier_versions', 'carrier_id');
--> statement-breakpoint
DROP TRIGGER IF EXISTS vehicles_record_version ON vehicles;
--> statement-breakpoint
CREATE TRIGGER vehicles_record_version AFTER UPDATE ON vehicles FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION record_previous_version('vehicle_versions', 'vehicle_id');
--> statement-breakpoint
-- The version tables: append-only (protected_record_refuse() is 0018's).
DROP TRIGGER IF EXISTS carrier_versions_protect ON carrier_versions;
--> statement-breakpoint
CREATE TRIGGER carrier_versions_protect BEFORE UPDATE OR DELETE ON carrier_versions FOR EACH ROW EXECUTE FUNCTION protected_record_refuse();
--> statement-breakpoint
DROP TRIGGER IF EXISTS carrier_versions_protect_truncate ON carrier_versions;
--> statement-breakpoint
-- Row triggers do not fire on TRUNCATE.
CREATE TRIGGER carrier_versions_protect_truncate BEFORE TRUNCATE ON carrier_versions FOR EACH STATEMENT EXECUTE FUNCTION protected_record_refuse();
--> statement-breakpoint
DROP TRIGGER IF EXISTS vehicle_versions_protect ON vehicle_versions;
--> statement-breakpoint
CREATE TRIGGER vehicle_versions_protect BEFORE UPDATE OR DELETE ON vehicle_versions FOR EACH ROW EXECUTE FUNCTION protected_record_refuse();
--> statement-breakpoint
DROP TRIGGER IF EXISTS vehicle_versions_protect_truncate ON vehicle_versions;
--> statement-breakpoint
-- Row triggers do not fire on TRUNCATE.
CREATE TRIGGER vehicle_versions_protect_truncate BEFORE TRUNCATE ON vehicle_versions FOR EACH STATEMENT EXECUTE FUNCTION protected_record_refuse();
--> statement-breakpoint
-- carriers: corrected, never deleted.
DROP TRIGGER IF EXISTS carriers_no_delete ON carriers;
--> statement-breakpoint
CREATE TRIGGER carriers_no_delete BEFORE DELETE ON carriers FOR EACH ROW EXECUTE FUNCTION protected_record_refuse();
--> statement-breakpoint
DROP TRIGGER IF EXISTS carriers_no_truncate ON carriers;
--> statement-breakpoint
-- Row triggers do not fire on TRUNCATE.
CREATE TRIGGER carriers_no_truncate BEFORE TRUNCATE ON carriers FOR EACH STATEMENT EXECUTE FUNCTION protected_record_refuse();
