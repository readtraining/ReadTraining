CREATE TYPE "public"."wallet_kind" AS ENUM('credit', 'spend', 'return');--> statement-breakpoint
CREATE TABLE "provider_terms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"hash" text NOT NULL,
	"cancellation_policy" text,
	"booking_terms" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_terms_some" CHECK (coalesce(btrim("provider_terms"."cancellation_policy"), '') <> '' or coalesce(btrim("provider_terms"."booking_terms"), '') <> '')
);
--> statement-breakpoint
ALTER TABLE "provider_terms" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "discount_pence" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "saver_pence" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "wallet_pence" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "seller_name" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "seller_vat_number" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "seller_city" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "provider_terms_id" uuid;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "buyer_email" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "idempotency_key" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "stripe_charge_id" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "paid_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "livemode" boolean;--> statement-breakpoint
ALTER TABLE "wallet_entries" ADD COLUMN "kind" "wallet_kind" NOT NULL;--> statement-breakpoint
ALTER TABLE "provider_terms" ADD CONSTRAINT "provider_terms_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "provider_terms_version_key" ON "provider_terms" USING btree ("organisation_id","hash");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_provider_terms_id_provider_terms_id_fk" FOREIGN KEY ("provider_terms_id") REFERENCES "public"."provider_terms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "orders_provider_terms_idx" ON "orders" USING btree ("provider_terms_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_idempotency_key" ON "payments" USING btree ("idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_charge_key" ON "payments" USING btree ("stripe_charge_id");--> statement-breakpoint
CREATE INDEX "payments_pending_hold_idx" ON "payments" USING btree ("hold_expires_at") WHERE "payments"."status" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "wallet_payment_spend_key" ON "wallet_entries" USING btree ("payment_id") WHERE "wallet_entries"."kind" = 'spend';--> statement-breakpoint
CREATE UNIQUE INDEX "wallet_payment_return_key" ON "wallet_entries" USING btree ("payment_id") WHERE "wallet_entries"."kind" = 'return' and "wallet_entries"."order_id" is null;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_discount" CHECK ("ledger_entries"."discount_pence" = 0 or ("ledger_entries"."type" in ('purchase', 'refund', 'cancel', 'dispute') and ("ledger_entries"."discount_pence" between 0 and "ledger_entries"."gross_pence" or "ledger_entries"."discount_pence" between "ledger_entries"."gross_pence" and 0)));--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_link_own_site" CHECK ("notifications"."link" is null or ("notifications"."link" ~ '^/' and "notifications"."link" !~ '^//' and position(E'\\' in "notifications"."link") = 0));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_saver_wallet" CHECK ("orders"."saver_pence" between 0 and "orders"."discount_pence" and "orders"."wallet_pence" between 0 and "orders"."gross_pence" - "orders"."discount_pence");--> statement-breakpoint
ALTER TABLE "wallet_entries" ADD CONSTRAINT "wallet_kind_sign" CHECK (("wallet_entries"."kind" = 'spend') = ("wallet_entries"."amount_pence" < 0) and ("wallet_entries"."kind" = 'credit' or "wallet_entries"."payment_id" is not null));--> statement-breakpoint
CREATE POLICY "provider_terms: API only" ON "provider_terms" AS RESTRICTIVE FOR ALL TO "anon", "authenticated" USING (false) WITH CHECK (false);