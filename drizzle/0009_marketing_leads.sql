CREATE TYPE "public"."lead_team_size" AS ENUM('1-5', '6-15', '16-50', '51+');--> statement-breakpoint
CREATE TABLE "lead" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"agency" text NOT NULL,
	"team_size" "lead_team_size" NOT NULL,
	"message" text,
	"preferred_time" text,
	"ip_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "lead_ip_hash_created_at_index" ON "lead" USING btree ("ip_hash","created_at");