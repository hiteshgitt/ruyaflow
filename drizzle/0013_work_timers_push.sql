CREATE TYPE "public"."session_kind" AS ENUM('task', 'bug', 'stage');--> statement-breakpoint
CREATE TABLE "push_subscription" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"user_agent" text,
	"last_success_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "work_item_session" ALTER COLUMN "work_item_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "start_target" jsonb;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "pushed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "work_item_session" ADD COLUMN "page_id" text;--> statement-breakpoint
UPDATE "work_item_session" s SET "page_id" = w."page_id" FROM "work_item" w WHERE w."id" = s."work_item_id";--> statement-breakpoint
ALTER TABLE "work_item_session" ALTER COLUMN "page_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "work_item_session" ADD COLUMN "kind" "session_kind" DEFAULT 'task' NOT NULL;--> statement-breakpoint
ALTER TABLE "work_item_session" ADD COLUMN "defect_id" text;--> statement-breakpoint
ALTER TABLE "work_item_session" ADD COLUMN "stage" "stage";--> statement-breakpoint
ALTER TABLE "work_item_session" ADD COLUMN "manual" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "push_subscription" ADD CONSTRAINT "push_subscription_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_subscription" ADD CONSTRAINT "push_subscription_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "push_subscription_organization_id_user_id_index" ON "push_subscription" USING btree ("organization_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "push_subscription_endpoint_index" ON "push_subscription" USING btree ("endpoint");--> statement-breakpoint
ALTER TABLE "work_item_session" ADD CONSTRAINT "work_item_session_page_id_page_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_item_session" ADD CONSTRAINT "work_item_session_defect_id_defect_id_fk" FOREIGN KEY ("defect_id") REFERENCES "public"."defect"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "work_item_session_defect_id_index" ON "work_item_session" USING btree ("defect_id");--> statement-breakpoint
CREATE INDEX "work_item_session_page_id_index" ON "work_item_session" USING btree ("page_id");--> statement-breakpoint
ALTER TABLE "work_item_session" ADD CONSTRAINT "work_item_session_target" CHECK (("work_item_session"."kind" = 'task' and "work_item_session"."work_item_id" is not null) or ("work_item_session"."kind" = 'bug' and "work_item_session"."defect_id" is not null) or ("work_item_session"."kind" = 'stage' and "work_item_session"."stage" is not null));