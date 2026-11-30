ALTER TABLE "orders" ADD COLUMN "cohort_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_cohort_id_cohorts_id_fk" FOREIGN KEY ("cohort_id") REFERENCES "public"."cohorts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "orders_cohort_idx" ON "orders" USING btree ("cohort_id");--> statement-breakpoint
-- Existing bookings take their date where it is certain: their course has exactly one date starting on the day they booked (the
-- link the counts used until now). Any other order (self-paced, "date to be arranged", or a day with several or no dates) stays
-- without one.
UPDATE "orders" o SET "cohort_id" = k."id"
FROM "cohorts" k
WHERE o."cohort_id" IS NULL AND o."starts_on" IS NOT NULL AND k."course_id" = o."course_id" AND k."starts_on" = o."starts_on"
  AND (SELECT count(*) FROM "cohorts" k2 WHERE k2."course_id" = o."course_id" AND k2."starts_on" = o."starts_on") = 1;
