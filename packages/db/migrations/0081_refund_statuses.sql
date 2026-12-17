ALTER TYPE "public"."refund_status" ADD VALUE 'accepted';--> statement-breakpoint
ALTER TYPE "public"."refund_status" ADD VALUE 'rejected';--> statement-breakpoint
ALTER TYPE "public"."refund_status" ADD VALUE 'refunded';--> statement-breakpoint
ALTER TYPE "public"."refund_status" ADD VALUE 'failed';