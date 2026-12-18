CREATE TYPE "public"."budget_kind" AS ENUM('fixed', 'retainer');--> statement-breakpoint
CREATE TABLE "project_budget" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" text NOT NULL,
	"kind" "budget_kind" NOT NULL,
	"minutes" integer NOT NULL,
	"alert_percent" integer DEFAULT 80 NOT NULL,
	"note" text,
	"updated_by_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_budget_positive" CHECK ("project_budget"."minutes" > 0),
	CONSTRAINT "project_budget_alert_range" CHECK ("project_budget"."alert_percent" between 1 and 100)
);
--> statement-breakpoint
ALTER TABLE "project_budget" ADD CONSTRAINT "project_budget_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_budget" ADD CONSTRAINT "project_budget_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_budget" ADD CONSTRAINT "project_budget_updated_by_id_user_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_budget_organization_id_index" ON "project_budget" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_budget_one_per_project" ON "project_budget" USING btree ("project_id");