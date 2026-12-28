ALTER TABLE "platform_config" ADD COLUMN "complaints_email" text NOT NULL DEFAULT 'placeholder-sudzibas@example.invalid';--> statement-breakpoint
-- The default only backfills the seeded Rīga row, as in 0007. Dropped at once,
-- so no future city row gets a complaints address nobody set.
ALTER TABLE "platform_config" ALTER COLUMN "complaints_email" DROP DEFAULT;
