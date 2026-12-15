ALTER TABLE "disputes" ADD COLUMN "stripe_dispute_id" text;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "sending_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "disputes_stripe_idx" ON "disputes" USING btree ("stripe_dispute_id");