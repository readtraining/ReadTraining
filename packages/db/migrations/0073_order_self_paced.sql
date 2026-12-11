ALTER TABLE "orders" ADD COLUMN "self_paced" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Orders already made: a booking with no date and no first day is a self-paced place when its course offers that option (as the
-- checkout and staff bookings decided it then); the rest without a date are "date to be arranged". From now on each order keeps it.
UPDATE "orders" o SET "self_paced" = true
WHERE o."cohort_id" IS NULL AND o."starts_on" IS NULL
  AND EXISTS (SELECT 1 FROM "courses" c WHERE c."id" = o."course_id" AND 'self-paced' = ANY (coalesce(c."methods", '{}')));
