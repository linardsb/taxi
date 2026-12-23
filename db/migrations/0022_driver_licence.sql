CREATE TABLE "driver_licence_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "driver_licence_versions_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"driver_id" uuid NOT NULL,
	"previous" jsonb NOT NULL,
	"replaced_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "driver_licence_versions_seq_unique" UNIQUE("seq")
);
--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "taxi_register_number" text;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "person_code_encrypted" text;--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "licence_verified_by" "licence_verification";--> statement-breakpoint
ALTER TABLE "drivers" ADD COLUMN "licence_document_ref" text;--> statement-breakpoint
ALTER TABLE "driver_licence_versions" ADD CONSTRAINT "driver_licence_versions_driver_id_drivers_user_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_licence_ck" CHECK (num_nulls("drivers"."taxi_register_number", "drivers"."licence_verified_by", "drivers"."licence_document_ref") IN (0, 3) AND ("drivers"."person_code_encrypted" IS NULL OR "drivers"."taxi_register_number" IS NOT NULL));