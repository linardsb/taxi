ALTER TABLE "ride_offers" ADD COLUMN "carrier_id" uuid;--> statement-breakpoint
ALTER TABLE "ride_offers" ADD CONSTRAINT "ride_offers_carrier_id_carriers_id_fk" FOREIGN KEY ("carrier_id") REFERENCES "public"."carriers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ride_offers_carrier_sent_idx" ON "ride_offers" USING btree ("carrier_id","sent_at");