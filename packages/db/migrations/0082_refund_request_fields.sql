-- Milestone 5's refund requests (M5-04). kind, asked_by and asked_pence have no default, so each is added empty, filled for the
-- refunds made so far (each asked for by our team, for the amount that counts), then made required. Hand-edited from drizzle's
-- output, which adds them NOT NULL straight away and fails on a table with rows. Nothing here names a refund status: 0081 added four
-- in this release, and live runs every waiting migration in one transaction.
ALTER TABLE "refunds" ADD COLUMN "kind" text;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "asked_by" text;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "asked_pence" integer;--> statement-breakpoint
UPDATE "refunds" SET "kind" = 'refund', "asked_by" = 'staff', "asked_pence" = "amount_pence";--> statement-breakpoint
ALTER TABLE "refunds" ALTER COLUMN "kind" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "refunds" ALTER COLUMN "asked_by" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "refunds" ALTER COLUMN "asked_pence" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "provider_reply" text;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "provider_decided_by" uuid;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "provider_decided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "back_via" text;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "back_outside_pence" integer;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "stripe_refund_id" text;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "refunded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "failure_reason" text;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_provider_decided_by_users_id_fk" FOREIGN KEY ("provider_decided_by") REFERENCES "auth"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "refunds_provider_decided_by_idx" ON "refunds" USING btree ("provider_decided_by");--> statement-breakpoint
CREATE UNIQUE INDEX "refunds_stripe_refund_key" ON "refunds" USING btree ("stripe_refund_id");--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_kind" CHECK ("refunds"."kind" in ('refund', 'cancel'));--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_asked_by" CHECK ("refunds"."asked_by" in ('learner', 'staff', 'system'));--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_asked" CHECK ("refunds"."asked_pence" > 0 and "refunds"."amount_pence" <= "refunds"."asked_pence");--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_cancel" CHECK ("refunds"."kind" <> 'cancel' or ("refunds"."extra_id" is null and "refunds"."asked_by" = 'staff'));--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_provider" CHECK ("refunds"."provider_decided_at" is null or "refunds"."asked_by" = 'learner');--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_provider_decision" CHECK (("refunds"."provider_reply" is null and "refunds"."provider_decided_by" is null) or "refunds"."provider_decided_at" is not null);--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_back" CHECK (("refunds"."back_via" is null) = ("refunds"."back_outside_pence" is null) and ("refunds"."back_via" is null or ("refunds"."back_via" in ('stripe', 'bank', 'none') and "refunds"."back_outside_pence" between 0 and "refunds"."amount_pence" and ("refunds"."back_via" = 'none') = ("refunds"."back_outside_pence" = 0))));--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_stripe" CHECK (("refunds"."stripe_refund_id" is null and "refunds"."failure_reason" is null) or coalesce("refunds"."back_via" = 'stripe', false));