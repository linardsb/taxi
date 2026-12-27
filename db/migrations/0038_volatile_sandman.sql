-- #391: when a car was added. Two statements where drizzle generates one:
-- `ADD COLUMN ... DEFAULT now()` would date every existing car with the time of
-- this migration. Their real date was never stored, so they stay NULL, and only
-- cars inserted from here on get the default. No UPDATE: each changed car would
-- write a protected `vehicle_versions` row (migration 0021).
ALTER TABLE "vehicles" ADD COLUMN "created_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "vehicles" ALTER COLUMN "created_at" SET DEFAULT now();
