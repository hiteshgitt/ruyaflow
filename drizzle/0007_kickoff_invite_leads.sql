ALTER TABLE "invitation" ADD COLUMN "is_lead" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "baseline_approved_by_id" text;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "baseline_note" text;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_baseline_approved_by_id_user_id_fk" FOREIGN KEY ("baseline_approved_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;