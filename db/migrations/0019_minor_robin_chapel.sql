-- #317 (architecture K5): card only. Two statements, in this order, in ONE
-- transaction (drizzle's migrator wraps every pending migration in one).
-- 1. NOT VALID: existing rows are protected trip records (35.² (5)); they are
--    not scanned and not rewritten. Every new INSERT/UPDATE is checked. The
--    ALTER's ACCESS EXCLUSIVE lock is held to commit, so no cash ride can be
--    written between this line and the guard below by the API still running.
-- 2. Guard: refuse to migrate while a cash ride is in flight. After the CHECK,
--    any UPDATE of a cash row fails, so an in-flight one could never change
--    status again and would abort every DispatchSweeper pass that reaches it.
--    The error names the rides: let the driver finish each one, or cancel it
--    through the API (runbook §5.1, "Migration 0019"), then deploy again.
--    `completed` is excluded: only settlement writes a completed
--    row, and it refuses non-card before any UPDATE.
ALTER TABLE "rides" ADD CONSTRAINT "rides_payment_method_not_cash_ck" CHECK ("rides"."payment_method" <> 'cash') NOT VALID;
--> statement-breakpoint
DO $$
DECLARE ids text;
BEGIN
  SELECT string_agg(id::text, ', ' ORDER BY created_at) INTO ids FROM rides
   WHERE payment_method = 'cash'
     AND status IN ('scheduled','requested','offered','queued','accepted','arriving','arrived','in_progress');
  IF ids IS NOT NULL THEN
    RAISE EXCEPTION 'cash_rides_in_flight: %; finish or cancel these rides, then migrate again', ids;
  END IF;
END $$;
