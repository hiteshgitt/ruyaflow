ALTER TYPE "public"."approval_scope" ADD VALUE 'internal';--> statement-breakpoint
ALTER TABLE "gate_exception" ALTER COLUMN "gate" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "page" ALTER COLUMN "stage" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "page" ALTER COLUMN "stage" SET DEFAULT 'design'::text;--> statement-breakpoint
-- Remap the old seven stages onto the simple workflow in place (no data loss).
UPDATE "page" SET "stage" = CASE "stage"
  WHEN 'intake' THEN 'design' WHEN 'design_ready' THEN 'design'
  WHEN 'client_review' THEN 'internal_review'
  WHEN 'release' THEN 'done' WHEN 'maintenance' THEN 'done'
  ELSE "stage" END;--> statement-breakpoint
UPDATE "gate_exception" SET "gate" = CASE "gate"
  WHEN 'intake' THEN 'design' WHEN 'design_ready' THEN 'design'
  WHEN 'client_review' THEN 'internal_review'
  WHEN 'release' THEN 'done' WHEN 'maintenance' THEN 'done'
  ELSE "gate" END;--> statement-breakpoint
DROP TYPE "public"."stage";--> statement-breakpoint
CREATE TYPE "public"."stage" AS ENUM('design', 'development', 'qa', 'internal_review', 'done');--> statement-breakpoint
ALTER TABLE "gate_exception" ALTER COLUMN "gate" SET DATA TYPE "public"."stage" USING "gate"::"public"."stage";--> statement-breakpoint
ALTER TABLE "page" ALTER COLUMN "stage" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "page" ALTER COLUMN "stage" SET DATA TYPE "public"."stage" USING "stage"::"public"."stage";--> statement-breakpoint
ALTER TABLE "page" ALTER COLUMN "stage" SET DEFAULT 'design'::"public"."stage";