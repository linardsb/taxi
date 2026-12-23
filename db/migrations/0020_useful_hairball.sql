CREATE TYPE "public"."carrier_status" AS ENUM('pending', 'active', 'suspended', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."licence_verification" AS ENUM('carrier_attestation', 'admin_document_check', 'atd_lookup');--> statement-breakpoint
CREATE TYPE "public"."vat_status" AS ENUM('registered', 'not_registered');--> statement-breakpoint
CREATE TABLE "carriers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legal_name" text NOT NULL,
	"register_number" text NOT NULL,
	"vat_status" "vat_status" NOT NULL,
	"status" "carrier_status" DEFAULT 'pending' NOT NULL,
	"licence_number" text NOT NULL,
	"licence_expires_on" date NOT NULL,
	"licence_verified_by" "licence_verification" NOT NULL,
	"licence_document_ref" text NOT NULL,
	"payout_account_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "carrier_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "carrier_versions_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"carrier_id" uuid NOT NULL,
	"previous" jsonb NOT NULL,
	"replaced_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "carrier_versions_seq_unique" UNIQUE("seq")
);
--> statement-breakpoint
CREATE TABLE "vehicle_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "vehicle_versions_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"vehicle_id" uuid NOT NULL,
	"previous" jsonb NOT NULL,
	"replaced_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "vehicle_versions_seq_unique" UNIQUE("seq")
);
--> statement-breakpoint
ALTER TABLE "drivers" RENAME COLUMN "fleet_id" TO "carrier_id";--> statement-breakpoint
ALTER TABLE "vehicles" ADD COLUMN "carrier_id" uuid;--> statement-breakpoint
ALTER TABLE "vehicles" ADD COLUMN "licence_card_number" text;--> statement-breakpoint
ALTER TABLE "vehicles" ADD COLUMN "licence_card_expires_on" date;--> statement-breakpoint
ALTER TABLE "vehicles" ADD COLUMN "licence_card_verified_by" "licence_verification";--> statement-breakpoint
ALTER TABLE "vehicles" ADD COLUMN "licence_card_document_ref" text;--> statement-breakpoint
ALTER TABLE "vehicles" ADD COLUMN "wheelchair_accessible" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "carrier_versions" ADD CONSTRAINT "carrier_versions_carrier_id_carriers_id_fk" FOREIGN KEY ("carrier_id") REFERENCES "public"."carriers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_versions" ADD CONSTRAINT "vehicle_versions_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "carriers_register_number_uix" ON "carriers" USING btree ("register_number");--> statement-breakpoint
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_carrier_id_carriers_id_fk" FOREIGN KEY ("carrier_id") REFERENCES "public"."carriers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_carrier_id_carriers_id_fk" FOREIGN KEY ("carrier_id") REFERENCES "public"."carriers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_licence_card_ck" CHECK (num_nulls("vehicles"."licence_card_number", "vehicles"."licence_card_expires_on", "vehicles"."licence_card_verified_by", "vehicles"."licence_card_document_ref") IN (0, 4));