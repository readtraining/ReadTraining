DROP INDEX "disputes_stripe_idx";--> statement-breakpoint
ALTER TABLE "disputes" ADD COLUMN "stripe_status" text;--> statement-breakpoint
ALTER TABLE "disputes" ADD COLUMN "stripe_reason" text;--> statement-breakpoint
ALTER TABLE "disputes" ADD COLUMN "stripe_fee_pence" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "disputes_stripe_order_key" ON "disputes" USING btree ("stripe_dispute_id","order_id");--> statement-breakpoint
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_stripe_fields" CHECK ("disputes"."stripe_dispute_id" is not null or ("disputes"."stripe_status" is null and "disputes"."stripe_reason" is null and "disputes"."stripe_fee_pence" is null));--> statement-breakpoint
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_stripe_fee" CHECK ("disputes"."stripe_fee_pence" is null or "disputes"."stripe_fee_pence" >= 0);