ALTER TABLE "work_item" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "work_item" ADD COLUMN "started_by_id" text;--> statement-breakpoint
ALTER TABLE "work_item" ADD COLUMN "completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "work_item" ADD CONSTRAINT "work_item_started_by_id_user_id_fk" FOREIGN KEY ("started_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;