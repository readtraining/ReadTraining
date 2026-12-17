-- Who booked each order (M5-47): online, staff (our team) or provider. Hand-edited from drizzle's output, which adds the column NOT
-- NULL with no value and fails on a table with rows. The column comes in with a passing default of 'staff' (adding a column this
-- way rewrites no row and re-checks nothing), the orders with a payment are set to 'online', and the default is dropped, so every
-- insert must say its channel. Filling every row with one UPDATE would re-check each row against orders_pending_has_payment, which
-- 0067 added NOT VALID: older test orders on a development database don't meet it, and an UPDATE of them would stop the migration.
-- Nothing here names an enum value.
ALTER TABLE "orders" ADD COLUMN "channel" text DEFAULT 'staff' NOT NULL;--> statement-breakpoint
UPDATE "orders" SET "channel" = 'online' WHERE "payment_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ALTER COLUMN "channel" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "send_receipt" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "send_joining" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_channel" CHECK ("orders"."channel" in ('online', 'staff', 'provider') and ("orders"."channel" <> 'online' or "orders"."payment_id" is not null));