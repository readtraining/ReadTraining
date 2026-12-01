CREATE TYPE "public"."payment_status" AS ENUM('pending', 'paid', 'failed');--> statement-breakpoint
ALTER TYPE "public"."order_status" ADD VALUE 'pending';--> statement-breakpoint
ALTER TYPE "public"."order_status" ADD VALUE 'failed';--> statement-breakpoint
ALTER TYPE "public"."payment_method" ADD VALUE 'wallet';--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ref" text NOT NULL,
	"buyer_user_id" uuid,
	"stripe_payment_intent_id" text,
	"amount_pence" integer NOT NULL,
	"discount_pence" integer DEFAULT 0 NOT NULL,
	"wallet_pence" integer DEFAULT 0 NOT NULL,
	"status" "payment_status" DEFAULT 'pending' NOT NULL,
	"hold_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_amounts" CHECK ("payments"."amount_pence" >= 0 and "payments"."discount_pence" >= 0 and "payments"."wallet_pence" >= 0),
	CONSTRAINT "payments_pending_hold" CHECK ("payments"."status" <> 'pending' or "payments"."hold_expires_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "payment_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "discount_pence" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "vat_pence" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "coupon_code" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "package_name" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "buyer_phone" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "billing_line1" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "billing_city" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "billing_postcode" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "company_role" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "company_size" text;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_buyer_user_id_users_id_fk" FOREIGN KEY ("buyer_user_id") REFERENCES "auth"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payments_ref_key" ON "payments" USING btree ("ref");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_intent_key" ON "payments" USING btree ("stripe_payment_intent_id");--> statement-breakpoint
CREATE INDEX "payments_buyer_idx" ON "payments" USING btree ("buyer_user_id");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "orders_payment_idx" ON "orders" USING btree ("payment_id");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_discount_vat" CHECK ("orders"."discount_pence" between 0 and "orders"."gross_pence" and "orders"."vat_pence" >= 0);--> statement-breakpoint
CREATE POLICY "payments: API only" ON "payments" AS RESTRICTIVE FOR ALL TO "anon", "authenticated" USING (false) WITH CHECK (false);