CREATE TYPE "public"."document_category" AS ENUM('prd', 'scope_of_work', 'mom', 'sitemap', 'design_brief', 'content', 'contract', 'other');--> statement-breakpoint
ALTER TABLE "project_document" ADD COLUMN "category" "document_category" DEFAULT 'other' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_document" ADD COLUMN "document_date" date;--> statement-breakpoint
ALTER TABLE "project_document" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "project_document" ADD COLUMN "series_id" text;--> statement-breakpoint
-- Existing uploads become version 1 of their own series.
UPDATE "project_document" SET "series_id" = "id";--> statement-breakpoint
ALTER TABLE "project_document" ALTER COLUMN "series_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "project_document" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "project_document" ADD COLUMN "superseded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_document" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_document" ADD COLUMN "deleted_by_id" text;--> statement-breakpoint
ALTER TABLE "project_document" ADD CONSTRAINT "project_document_deleted_by_id_user_id_fk" FOREIGN KEY ("deleted_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_document_series_id_index" ON "project_document" USING btree ("series_id");--> statement-breakpoint
ALTER TABLE "project_document" ADD CONSTRAINT "project_document_mom_dated" CHECK ("project_document"."category" <> 'mom' OR "project_document"."document_date" IS NOT NULL);