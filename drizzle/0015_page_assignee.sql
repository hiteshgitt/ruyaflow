CREATE TYPE "public"."page_slot" AS ENUM('designer', 'developer', 'qa', 'seo');--> statement-breakpoint
CREATE TABLE "page_assignee" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"page_id" text NOT NULL,
	"slot" "page_slot" NOT NULL,
	"user_id" text NOT NULL,
	"added_by_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "page_assignee" ADD CONSTRAINT "page_assignee_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_assignee" ADD CONSTRAINT "page_assignee_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_assignee" ADD CONSTRAINT "page_assignee_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_assignee" ADD CONSTRAINT "page_assignee_added_by_id_user_id_fk" FOREIGN KEY ("added_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "page_assignee_page_id_slot_user_id_index" ON "page_assignee" USING btree ("page_id","slot","user_id");--> statement-breakpoint
CREATE INDEX "page_assignee_organization_id_user_id_index" ON "page_assignee" USING btree ("organization_id","user_id");