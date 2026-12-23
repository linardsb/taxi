-- #319 (architecture K1, K3): correcting a driver's licence data, or moving
-- the driver to another carrier, keeps the previous values. The database
-- writes them, as for carriers and cars (0021).
-- The `drivers` row also changes on every shift (status, balance, push token),
-- and history can never be cleaned up, so this trigger watches and keeps five
-- named columns instead of the whole row. The person code among them is
-- ciphertext in `drivers` and stays ciphertext here. Trigger names are
-- mirrored in `db/src/protected-tables.ts`.

-- TG_ARGV[0]: the version table; TG_ARGV[1]: its column naming the record.
-- TG_ARGV[2] (optional): the record's key column, `id` when absent.
-- TG_ARGV[3..] (optional): the columns to keep, the whole row when absent.
-- The carrier and vehicle triggers pass two arguments and behave as before.
CREATE OR REPLACE FUNCTION record_previous_version() RETURNS trigger AS $$
DECLARE
  kept jsonb := to_jsonb(OLD);
  record_id uuid := (kept ->> COALESCE(TG_ARGV[2], 'id'))::uuid;
BEGIN
  IF TG_NARGS > 3 THEN
    SELECT jsonb_object_agg(key, value) INTO kept
      FROM jsonb_each(kept) WHERE key = ANY (TG_ARGV[3:]);
  END IF;
  EXECUTE format('INSERT INTO %I (%I, previous) VALUES ($1, $2)', TG_ARGV[0], TG_ARGV[1])
    USING record_id, kept;
  RETURN NULL;
END; $$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS drivers_record_version ON drivers;
--> statement-breakpoint
-- The five columns are named three times: what counts as a change, what counts
-- as a previous value (none when all five were empty), and what is kept.
CREATE TRIGGER drivers_record_version AFTER UPDATE ON drivers FOR EACH ROW
  WHEN (
    (OLD.carrier_id, OLD.taxi_register_number, OLD.person_code_encrypted, OLD.licence_verified_by, OLD.licence_document_ref)
      IS DISTINCT FROM
    (NEW.carrier_id, NEW.taxi_register_number, NEW.person_code_encrypted, NEW.licence_verified_by, NEW.licence_document_ref)
    AND num_nonnulls(OLD.carrier_id, OLD.taxi_register_number, OLD.person_code_encrypted, OLD.licence_verified_by, OLD.licence_document_ref) > 0
  )
  EXECUTE FUNCTION record_previous_version(
    'driver_licence_versions', 'driver_id', 'user_id',
    'carrier_id', 'taxi_register_number', 'person_code_encrypted', 'licence_verified_by', 'licence_document_ref'
  );
--> statement-breakpoint
-- Append-only, like the other version tables (protected_record_refuse() is 0018's).
DROP TRIGGER IF EXISTS driver_licence_versions_protect ON driver_licence_versions;
--> statement-breakpoint
CREATE TRIGGER driver_licence_versions_protect BEFORE UPDATE OR DELETE ON driver_licence_versions FOR EACH ROW EXECUTE FUNCTION protected_record_refuse();
--> statement-breakpoint
DROP TRIGGER IF EXISTS driver_licence_versions_protect_truncate ON driver_licence_versions;
--> statement-breakpoint
-- Row triggers do not fire on TRUNCATE.
CREATE TRIGGER driver_licence_versions_protect_truncate BEFORE TRUNCATE ON driver_licence_versions FOR EACH STATEMENT EXECUTE FUNCTION protected_record_refuse();
