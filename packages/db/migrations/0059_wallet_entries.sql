CREATE TABLE "wallet_entries" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "wallet_entries_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"amount_pence" integer NOT NULL,
	"order_id" uuid,
	"payment_id" uuid,
	"note" text,
	"created_by" uuid,
	CONSTRAINT "wallet_amount_not_zero" CHECK ("wallet_entries"."amount_pence" <> 0)
);
--> statement-breakpoint
ALTER TABLE "wallet_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "wallet_user_idx" ON "wallet_entries" USING btree ("user_id","at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "wallet_payment_idx" ON "wallet_entries" USING btree ("payment_id");--> statement-breakpoint
CREATE POLICY "wallet_entries: API only" ON "wallet_entries" AS RESTRICTIVE FOR ALL TO "anon", "authenticated" USING (false) WITH CHECK (false);