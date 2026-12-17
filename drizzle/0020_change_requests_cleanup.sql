ALTER TABLE "change_request" DROP CONSTRAINT "change_request_page_id_page_id_fk";
--> statement-breakpoint
ALTER TABLE "change_request" DROP CONSTRAINT "change_request_authorized_by_id_user_id_fk";
--> statement-breakpoint
ALTER TABLE "change_request" DROP COLUMN "page_id";--> statement-breakpoint
ALTER TABLE "change_request" DROP COLUMN "authorized_by_id";