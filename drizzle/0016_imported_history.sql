CREATE TABLE "imported_time" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" text NOT NULL,
	"page_id" text,
	"user_id" text,
	"person_name" text,
	"role" text,
	"minutes" integer NOT NULL,
	"started_on" date,
	"finished_on" date,
	"source" text NOT NULL,
	"note" text,
	"created_by_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "imported_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "started_on" date;--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "finished_on" date;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "import_source" text;--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "finished_on" date;--> statement-breakpoint
ALTER TABLE "imported_time" ADD CONSTRAINT "imported_time_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_time" ADD CONSTRAINT "imported_time_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_time" ADD CONSTRAINT "imported_time_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_time" ADD CONSTRAINT "imported_time_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_time" ADD CONSTRAINT "imported_time_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "imported_time_organization_id_project_id_index" ON "imported_time" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE INDEX "imported_time_organization_id_user_id_index" ON "imported_time" USING btree ("organization_id","user_id");