CREATE TABLE "skill_saver_levels" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"level" smallint NOT NULL,
	"reached_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_saver_levels_level" CHECK ("skill_saver_levels"."level" between 2 and 3)
);
--> statement-breakpoint
ALTER TABLE "skill_saver_levels" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "skill_saver_levels" ADD CONSTRAINT "skill_saver_levels_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "skill_saver_levels: API only" ON "skill_saver_levels" AS RESTRICTIVE FOR ALL TO "anon", "authenticated" USING (false) WITH CHECK (false);