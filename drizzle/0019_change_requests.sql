CREATE TYPE "public"."change_request_source" AS ENUM('client', 'internal');--> statement-breakpoint
CREATE TABLE "change_request_page" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"change_request_id" text NOT NULL,
	"page_id" text NOT NULL
);
--> statement-breakpoint
DROP INDEX "change_request_page_id_index";--> statement-breakpoint
ALTER TABLE "change_request" ALTER COLUMN "page_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "change_request" ADD COLUMN "project_id" text NOT NULL;--> statement-breakpoint
ALTER TABLE "change_request" ADD COLUMN "key" text NOT NULL;--> statement-breakpoint
ALTER TABLE "change_request" ADD COLUMN "source" "change_request_source" DEFAULT 'client' NOT NULL;--> statement-breakpoint
ALTER TABLE "change_request" ADD COLUMN "requested_by_name" text;--> statement-breakpoint
ALTER TABLE "change_request" ADD COLUMN "estimate_minutes" integer;--> statement-breakpoint
ALTER TABLE "change_request" ADD COLUMN "schedule_impact_days" integer;--> statement-breakpoint
ALTER TABLE "change_request" ADD COLUMN "billable" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "change_request" ADD COLUMN "estimated_by_id" text;--> statement-breakpoint
ALTER TABLE "change_request" ADD COLUMN "estimated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "change_request" ADD COLUMN "decided_by_id" text;--> statement-breakpoint
ALTER TABLE "change_request" ADD COLUMN "decided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "change_request" ADD COLUMN "decision_reason" text;--> statement-breakpoint
ALTER TABLE "change_request" ADD COLUMN "completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "next_change_number" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "work_item" ADD COLUMN "change_request_id" text;--> statement-breakpoint
ALTER TABLE "change_request_page" ADD CONSTRAINT "change_request_page_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_request_page" ADD CONSTRAINT "change_request_page_change_request_id_change_request_id_fk" FOREIGN KEY ("change_request_id") REFERENCES "public"."change_request"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_request_page" ADD CONSTRAINT "change_request_page_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "change_request_page_organization_id_index" ON "change_request_page" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "change_request_page_page_id_index" ON "change_request_page" USING btree ("page_id");--> statement-breakpoint
CREATE UNIQUE INDEX "change_request_page_change_request_id_page_id_index" ON "change_request_page" USING btree ("change_request_id","page_id");--> statement-breakpoint
ALTER TABLE "change_request" ADD CONSTRAINT "change_request_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_request" ADD CONSTRAINT "change_request_estimated_by_id_user_id_fk" FOREIGN KEY ("estimated_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_request" ADD CONSTRAINT "change_request_decided_by_id_user_id_fk" FOREIGN KEY ("decided_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_item" ADD CONSTRAINT "work_item_change_request_id_change_request_id_fk" FOREIGN KEY ("change_request_id") REFERENCES "public"."change_request"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "change_request_project_id_key_index" ON "change_request" USING btree ("project_id","key");--> statement-breakpoint
ALTER TABLE "change_request" ADD CONSTRAINT "change_request_estimate_non_negative" CHECK ("change_request"."estimate_minutes" IS NULL OR "change_request"."estimate_minutes" >= 0);