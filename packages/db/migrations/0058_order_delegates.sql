CREATE TABLE "order_delegates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"email" text NOT NULL,
	"phone" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_delegates_filled" CHECK (btrim("order_delegates"."first_name") <> '' and btrim("order_delegates"."last_name") <> '' and btrim("order_delegates"."email") <> ''),
	CONSTRAINT "order_delegates_email_lower" CHECK ("order_delegates"."email" = lower("order_delegates"."email"))
);
--> statement-breakpoint
ALTER TABLE "order_delegates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "order_delegates" ADD CONSTRAINT "order_delegates_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_delegates_order_idx" ON "order_delegates" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "order_delegates_email_idx" ON "order_delegates" USING btree ("email");--> statement-breakpoint
CREATE POLICY "order_delegates: API only" ON "order_delegates" AS RESTRICTIVE FOR ALL TO "anon", "authenticated" USING (false) WITH CHECK (false);