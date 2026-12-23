CREATE TYPE "public"."approval_decision" AS ENUM('approve', 'reject', 'suspend', 'reinstate', 'review_requested');--> statement-breakpoint
CREATE TYPE "public"."approval_reason_code" AS ENUM('approve_checks_passed', 'approve_decision_reviewed', 'approve_other', 'reject_documents_missing', 'reject_documents_invalid', 'reject_requirements_not_met', 'reject_safety_concern', 'reject_other', 'suspend_documents_expired', 'suspend_requirements_not_met', 'suspend_safety_concern', 'suspend_complaint_under_review', 'suspend_own_request', 'suspend_other', 'reinstate_issue_resolved', 'reinstate_decision_reviewed', 'reinstate_own_request', 'reinstate_other', 'review_requested_by_subject');--> statement-breakpoint
CREATE TABLE "approval_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "approval_decisions_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"carrier_id" uuid,
	"driver_id" uuid,
	"vehicle_id" uuid,
	"decision" "approval_decision" NOT NULL,
	"reason_code" "approval_reason_code" NOT NULL,
	"reason_text" text,
	"actor_id" uuid NOT NULL,
	"decided_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "approval_decisions_seq_unique" UNIQUE("seq"),
	CONSTRAINT "approval_decisions_one_subject_ck" CHECK (num_nonnulls("approval_decisions"."carrier_id", "approval_decisions"."driver_id", "approval_decisions"."vehicle_id") = 1),
	CONSTRAINT "approval_decisions_reason_matches_ck" CHECK (starts_with("approval_decisions"."reason_code"::text, "approval_decisions"."decision"::text || '_')),
	CONSTRAINT "approval_decisions_reason_text_ck" CHECK ("approval_decisions"."reason_text" IS NULL OR char_length("approval_decisions"."reason_text") <= 280)
);
--> statement-breakpoint
ALTER TABLE "approval_decisions" ADD CONSTRAINT "approval_decisions_carrier_id_carriers_id_fk" FOREIGN KEY ("carrier_id") REFERENCES "public"."carriers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_decisions" ADD CONSTRAINT "approval_decisions_driver_id_drivers_user_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_decisions" ADD CONSTRAINT "approval_decisions_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_decisions" ADD CONSTRAINT "approval_decisions_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;