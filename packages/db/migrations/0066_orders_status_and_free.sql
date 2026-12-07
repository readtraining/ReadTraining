ALTER TABLE "orders" DROP CONSTRAINT "orders_free_is_zero";--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "status" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_free_nothing_paid" CHECK (("orders"."method" <> 'free' or "orders"."gross_pence" = "orders"."discount_pence") and ("orders"."gross_pence" <> 0 or "orders"."method" = 'free'));