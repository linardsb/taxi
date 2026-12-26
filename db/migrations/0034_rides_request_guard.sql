-- #320 (GDPR art. 17): a ride's `request` snapshot changes only inside an
-- erasure, which sets the transaction-local `taxi.erasure` to 'on' first
-- (`eraseRider` in the api). Any other UPDATE that changes it raises.
-- Trigger names are mirrored in `db/src/protected-tables.ts`.
CREATE OR REPLACE FUNCTION rides_request_guard() RETURNS trigger AS $$
BEGIN
  IF current_setting('taxi.erasure', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'protected_record: rides.request may only change by erasure';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS rides_request_guard ON rides;
--> statement-breakpoint
CREATE TRIGGER rides_request_guard BEFORE UPDATE OF request ON rides FOR EACH ROW WHEN (OLD.request IS DISTINCT FROM NEW.request) EXECUTE FUNCTION rides_request_guard();
