CREATE TYPE "public"."session_end_reason" AS ENUM('pause', 'switch', 'done', 'reassign');--> statement-breakpoint
ALTER TABLE "work_item" RENAME COLUMN "estimate_hours" TO "estimate_minutes";--> statement-breakpoint
ALTER TABLE "work_item" ADD COLUMN "estimate_set_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "work_item" ADD COLUMN "estimate_set_by_id" text;--> statement-breakpoint
ALTER TABLE "work_item" ADD COLUMN "estimate_warning_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "work_item" ADD COLUMN "estimate_warning_job_id" text;--> statement-breakpoint
ALTER TABLE "work_item" ADD CONSTRAINT "work_item_estimate_set_by_id_user_id_fk" FOREIGN KEY ("estimate_set_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "work_item_assignee_id_index" ON "work_item" USING btree ("assignee_id");--> statement-breakpoint
CREATE TABLE "work_item_session" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"work_item_id" text NOT NULL,
	"user_id" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"end_reason" "session_end_reason",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "work_item_session" ADD CONSTRAINT "work_item_session_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_item_session" ADD CONSTRAINT "work_item_session_work_item_id_work_item_id_fk" FOREIGN KEY ("work_item_id") REFERENCES "public"."work_item"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_item_session" ADD CONSTRAINT "work_item_session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "work_item_session_organization_id_index" ON "work_item_session" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "work_item_session_work_item_id_index" ON "work_item_session" USING btree ("work_item_id");--> statement-breakpoint
CREATE INDEX "work_item_session_user_id_index" ON "work_item_session" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "work_item_session_one_open_per_user" ON "work_item_session" USING btree ("organization_id","user_id") WHERE "ended_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "work_item_session_one_open_per_item" ON "work_item_session" USING btree ("work_item_id") WHERE "ended_at" is null;
