CREATE TABLE "enquiries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ref" text NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"course_id" integer,
	"about" text NOT NULL,
	"provider_id" uuid,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"phone" text,
	"company" text,
	"people" integer,
	"location" text,
	"preferred_dates" text,
	"message" text,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "enquiries_kind" CHECK ("enquiries"."kind" in ('group', 'onsite')),
	CONSTRAINT "enquiries_status" CHECK ("enquiries"."status" in ('new', 'contacted', 'won', 'lost')),
	CONSTRAINT "enquiries_people" CHECK ("enquiries"."people" is null or "enquiries"."people" between 1 and 1000),
	CONSTRAINT "enquiries_email_lower" CHECK ("enquiries"."email" = lower("enquiries"."email")),
	CONSTRAINT "enquiries_filled" CHECK (length(trim("enquiries"."name")) > 0 and length(trim("enquiries"."about")) > 0 and length(trim("enquiries"."email")) > 0)
);
--> statement-breakpoint
ALTER TABLE "enquiries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "enquiries" ADD CONSTRAINT "enquiries_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiries" ADD CONSTRAINT "enquiries_provider_id_organisations_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "enquiries_ref_key" ON "enquiries" USING btree ("ref");--> statement-breakpoint
CREATE INDEX "enquiries_provider_idx" ON "enquiries" USING btree ("provider_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "enquiries_status_idx" ON "enquiries" USING btree ("status");--> statement-breakpoint
CREATE INDEX "enquiries_course_idx" ON "enquiries" USING btree ("course_id");--> statement-breakpoint
CREATE POLICY "enquiries: API only" ON "enquiries" AS RESTRICTIVE FOR ALL TO "anon", "authenticated" USING (false) WITH CHECK (false);