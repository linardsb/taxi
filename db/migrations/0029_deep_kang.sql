CREATE TYPE "public"."vid_delivery_status" AS ENUM('pending', 'delivered', 'duplicate', 'rejected', 'blocked');--> statement-breakpoint
CREATE TYPE "public"."vid_distance_source" AS ENUM('routed');--> statement-breakpoint
CREATE TABLE "ride_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ride_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"supersedes" uuid,
	"carrier_register_number" text NOT NULL,
	"plate" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone NOT NULL,
	"distance_meters" integer NOT NULL,
	"distance_source" "vid_distance_source" NOT NULL,
	"fare_cents" integer NOT NULL,
	"commission_cents" integer NOT NULL,
	"payment_type" text NOT NULL,
	"body_encrypted" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "ride_snapshots_revision_ck" CHECK ("ride_snapshots"."revision" >= 1),
	CONSTRAINT "ride_snapshots_supersedes_ck" CHECK (("ride_snapshots"."revision" = 1) = ("ride_snapshots"."supersedes" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "vid_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"status" "vid_delivery_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_response" text,
	"receipt" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vid_deliveries_snapshot_id_unique" UNIQUE("snapshot_id")
);
--> statement-breakpoint
ALTER TABLE "ride_snapshots" ADD CONSTRAINT "ride_snapshots_ride_id_rides_id_fk" FOREIGN KEY ("ride_id") REFERENCES "public"."rides"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ride_snapshots" ADD CONSTRAINT "ride_snapshots_supersedes_ride_snapshots_id_fk" FOREIGN KEY ("supersedes") REFERENCES "public"."ride_snapshots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vid_deliveries" ADD CONSTRAINT "vid_deliveries_snapshot_id_ride_snapshots_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."ride_snapshots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ride_snapshots_ride_revision_uix" ON "ride_snapshots" USING btree ("ride_id","revision");