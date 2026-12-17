CREATE TYPE "public"."client_review_status" AS ENUM('open', 'approved', 'changes_requested', 'superseded', 'withdrawn');--> statement-breakpoint
CREATE TABLE "client_review" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" text NOT NULL,
	"page_id" text NOT NULL,
	"artifact_version_id" text NOT NULL,
	"url" text NOT NULL,
	"build_version" integer NOT NULL,
	"status" "client_review_status" DEFAULT 'open' NOT NULL,
	"message" text,
	"shared_by_id" text,
	"decided_by_id" text,
	"decided_at" timestamp with time zone,
	"approval_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "comment" ADD COLUMN "client_review_id" text;--> statement-breakpoint
ALTER TABLE "comment" ADD COLUMN "section" text;--> statement-breakpoint
ALTER TABLE "comment" ADD COLUMN "change_request_id" text;--> statement-breakpoint
ALTER TABLE "client_review" ADD CONSTRAINT "client_review_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_review" ADD CONSTRAINT "client_review_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_review" ADD CONSTRAINT "client_review_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_review" ADD CONSTRAINT "client_review_artifact_version_id_artifact_version_id_fk" FOREIGN KEY ("artifact_version_id") REFERENCES "public"."artifact_version"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_review" ADD CONSTRAINT "client_review_shared_by_id_user_id_fk" FOREIGN KEY ("shared_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_review" ADD CONSTRAINT "client_review_decided_by_id_user_id_fk" FOREIGN KEY ("decided_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_review" ADD CONSTRAINT "client_review_approval_id_approval_id_fk" FOREIGN KEY ("approval_id") REFERENCES "public"."approval"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "client_review_organization_id_index" ON "client_review" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "client_review_project_id_status_index" ON "client_review" USING btree ("project_id","status");--> statement-breakpoint
CREATE INDEX "client_review_page_id_index" ON "client_review" USING btree ("page_id");--> statement-breakpoint
CREATE UNIQUE INDEX "client_review_one_open_per_page" ON "client_review" USING btree ("page_id") WHERE "client_review"."status" = 'open';--> statement-breakpoint
ALTER TABLE "comment" ADD CONSTRAINT "comment_client_review_id_client_review_id_fk" FOREIGN KEY ("client_review_id") REFERENCES "public"."client_review"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment" ADD CONSTRAINT "comment_change_request_id_change_request_id_fk" FOREIGN KEY ("change_request_id") REFERENCES "public"."change_request"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "comment_client_review_id_index" ON "comment" USING btree ("client_review_id");