CREATE TABLE "project_document" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" text NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size" integer NOT NULL,
	"storage_path" text NOT NULL,
	"uploaded_by_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "designer_id" text;--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "developer_id" text;--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "qa_id" text;--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "seo_id" text;--> statement-breakpoint
ALTER TABLE "project_member" ADD COLUMN "is_lead" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "project_document" ADD CONSTRAINT "project_document_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_document" ADD CONSTRAINT "project_document_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_document" ADD CONSTRAINT "project_document_uploaded_by_id_user_id_fk" FOREIGN KEY ("uploaded_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_document_organization_id_index" ON "project_document" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "project_document_project_id_index" ON "project_document" USING btree ("project_id");--> statement-breakpoint
ALTER TABLE "page" ADD CONSTRAINT "page_designer_id_user_id_fk" FOREIGN KEY ("designer_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page" ADD CONSTRAINT "page_developer_id_user_id_fk" FOREIGN KEY ("developer_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page" ADD CONSTRAINT "page_qa_id_user_id_fk" FOREIGN KEY ("qa_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page" ADD CONSTRAINT "page_seo_id_user_id_fk" FOREIGN KEY ("seo_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;