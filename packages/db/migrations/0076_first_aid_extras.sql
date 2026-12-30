CREATE TABLE "order_extras" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"price_pence" integer NOT NULL,
	"delegate_id" uuid,
	"place" integer NOT NULL,
	"refunded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_extras_kind" CHECK ("order_extras"."kind" in ('first_aid')),
	CONSTRAINT "order_extras_amounts" CHECK ("order_extras"."price_pence" > 0 and "order_extras"."place" between 1 and 500)
);
--> statement-breakpoint
ALTER TABLE "order_extras" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "orders" DROP CONSTRAINT "orders_amounts";--> statement-breakpoint
ALTER TABLE "courses" ADD COLUMN "first_aid_pence" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "extras_pence" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "order_extras" ADD CONSTRAINT "order_extras_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_extras" ADD CONSTRAINT "order_extras_delegate_id_order_delegates_id_fk" FOREIGN KEY ("delegate_id") REFERENCES "public"."order_delegates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_extras_ref_key" ON "order_extras" USING btree ("ref");--> statement-breakpoint
CREATE UNIQUE INDEX "order_extras_one_each" ON "order_extras" USING btree ("order_id","kind","place");--> statement-breakpoint
CREATE INDEX "order_extras_delegate_idx" ON "order_extras" USING btree ("delegate_id");--> statement-breakpoint
ALTER TABLE "courses" ADD CONSTRAINT "courses_first_aid_price" CHECK ("courses"."first_aid_pence" is null or "courses"."first_aid_pence" between 100 and 100000);--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_amounts" CHECK ("orders"."quantity" between 1 and 500 and "orders"."unit_pence" >= 0 and "orders"."extras_pence" >= 0 and "orders"."gross_pence" = "orders"."unit_pence" * "orders"."quantity" + "orders"."extras_pence");--> statement-breakpoint
CREATE POLICY "order_extras: API only" ON "order_extras" AS RESTRICTIVE FOR ALL TO "anon", "authenticated" USING (false) WITH CHECK (false);