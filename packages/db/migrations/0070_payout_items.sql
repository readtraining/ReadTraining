CREATE TABLE "payout_items" (
	"payout_id" uuid NOT NULL,
	"ledger_entry_id" bigint NOT NULL,
	"provider_pence" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payout_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "kind" text DEFAULT 'recorded' NOT NULL;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "stripe_transfer_id" text;--> statement-breakpoint
ALTER TABLE "payout_items" ADD CONSTRAINT "payout_items_payout_id_payouts_id_fk" FOREIGN KEY ("payout_id") REFERENCES "public"."payouts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_items" ADD CONSTRAINT "payout_items_ledger_entry_id_ledger_entries_id_fk" FOREIGN KEY ("ledger_entry_id") REFERENCES "public"."ledger_entries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payout_items_entry_key" ON "payout_items" USING btree ("ledger_entry_id");--> statement-breakpoint
CREATE INDEX "payout_items_payout_idx" ON "payout_items" USING btree ("payout_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payouts_stripe_transfer_key" ON "payouts" USING btree ("stripe_transfer_id");--> statement-breakpoint
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_kind" CHECK ("payouts"."kind" in ('transfer', 'recorded'));--> statement-breakpoint
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_transfer_id" CHECK ("payouts"."stripe_transfer_id" is null or ("payouts"."kind" = 'transfer' and "payouts"."status" = 'sent'));--> statement-breakpoint
CREATE POLICY "payout_items: API only" ON "payout_items" AS RESTRICTIVE FOR ALL TO "anon", "authenticated" USING (false) WITH CHECK (false);--> statement-breakpoint
-- Payouts made before M4-47 paid a provider's balance up to their day: give each the ledger entries it covered (sent ones first,
-- then the rest in the order they were made; an entry goes to the first payout that covered it), so nothing they paid shows as owed
-- again. They stay "recorded" payouts. On a database without payouts this does nothing.
DO $$
DECLARE w record;
BEGIN
  FOR w IN SELECT id, provider_id, period_end FROM public.payouts ORDER BY (status <> 'sent'), coalesce(sent_at, created_at), created_at, id LOOP
    INSERT INTO public.payout_items (payout_id, ledger_entry_id, provider_pence)
    SELECT w.id, l.id, l.provider_pence FROM public.ledger_entries l
    WHERE l.provider_id = w.provider_id AND l.type <> 'payout'
      AND l.at < ((w.period_end + 1)::timestamp AT TIME ZONE 'Europe/London')
      AND NOT EXISTS (SELECT 1 FROM public.payout_items i WHERE i.ledger_entry_id = l.id);
  END LOOP;
END $$;
