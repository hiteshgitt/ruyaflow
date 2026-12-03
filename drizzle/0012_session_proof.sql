CREATE TYPE "public"."activity_source" AS ENUM('tab', 'system');--> statement-breakpoint
ALTER TYPE "public"."session_end_reason" ADD VALUE 'idle';--> statement-breakpoint
ALTER TABLE "work_item_session" ADD COLUMN "last_heartbeat_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "work_item_session" ADD COLUMN "last_alive_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "work_item_session" ADD COLUMN "heartbeat_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "work_item_session" ADD COLUMN "verified_ms" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "work_item_session" ADD COLUMN "activity_source" "activity_source";--> statement-breakpoint
ALTER TABLE "work_item_session" ADD COLUMN "original_ended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "work_item_session" ADD COLUMN "adjusted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "work_item_session" ADD COLUMN "adjusted_by_id" text;--> statement-breakpoint
ALTER TABLE "work_item_session" ADD COLUMN "adjust_reason" text;--> statement-breakpoint
ALTER TABLE "work_item_session" ADD CONSTRAINT "work_item_session_adjusted_by_id_user_id_fk" FOREIGN KEY ("adjusted_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
