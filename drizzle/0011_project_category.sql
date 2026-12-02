CREATE TYPE "public"."project_category" AS ENUM('website', 'landing_page', 'daily_changes');--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "category" "project_category" DEFAULT 'website' NOT NULL;--> statement-breakpoint
CREATE INDEX "project_organization_id_category_index" ON "project" USING btree ("organization_id","category");
