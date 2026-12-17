CREATE TABLE "document_link" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" text NOT NULL,
	"series_id" text NOT NULL,
	"page_id" text,
	"change_request_id" text,
	"note" text,
	"created_by_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_link_one_target" CHECK (("document_link"."page_id" IS NULL) <> ("document_link"."change_request_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "document_link" ADD CONSTRAINT "document_link_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_link" ADD CONSTRAINT "document_link_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_link" ADD CONSTRAINT "document_link_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_link" ADD CONSTRAINT "document_link_change_request_id_change_request_id_fk" FOREIGN KEY ("change_request_id") REFERENCES "public"."change_request"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_link" ADD CONSTRAINT "document_link_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_link_organization_id_index" ON "document_link" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "document_link_series_id_index" ON "document_link" USING btree ("series_id");--> statement-breakpoint
CREATE INDEX "document_link_page_id_index" ON "document_link" USING btree ("page_id");--> statement-breakpoint
CREATE INDEX "document_link_change_request_id_index" ON "document_link" USING btree ("change_request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_link_series_id_page_id_index" ON "document_link" USING btree ("series_id","page_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_link_series_id_change_request_id_index" ON "document_link" USING btree ("series_id","change_request_id");