CREATE TABLE "review_screenshot" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" text NOT NULL,
	"page_id" text NOT NULL,
	"client_review_id" text NOT NULL,
	"caption" text,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size" integer NOT NULL,
	"storage_path" text NOT NULL,
	"uploaded_by_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "comment" ADD COLUMN "screenshot_id" text;--> statement-breakpoint
ALTER TABLE "comment" ADD COLUMN "pin_x" double precision;--> statement-breakpoint
ALTER TABLE "comment" ADD COLUMN "pin_y" double precision;--> statement-breakpoint
ALTER TABLE "review_screenshot" ADD CONSTRAINT "review_screenshot_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_screenshot" ADD CONSTRAINT "review_screenshot_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_screenshot" ADD CONSTRAINT "review_screenshot_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_screenshot" ADD CONSTRAINT "review_screenshot_client_review_id_client_review_id_fk" FOREIGN KEY ("client_review_id") REFERENCES "public"."client_review"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_screenshot" ADD CONSTRAINT "review_screenshot_uploaded_by_id_user_id_fk" FOREIGN KEY ("uploaded_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "review_screenshot_organization_id_index" ON "review_screenshot" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "review_screenshot_page_id_index" ON "review_screenshot" USING btree ("page_id");--> statement-breakpoint
CREATE INDEX "review_screenshot_client_review_id_index" ON "review_screenshot" USING btree ("client_review_id");--> statement-breakpoint
ALTER TABLE "comment" ADD CONSTRAINT "comment_screenshot_id_review_screenshot_id_fk" FOREIGN KEY ("screenshot_id") REFERENCES "public"."review_screenshot"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment" ADD CONSTRAINT "comment_pin_complete" CHECK (("comment"."pin_x" is null) = ("comment"."pin_y" is null) and ("comment"."screenshot_id" is null or "comment"."pin_x" is not null));