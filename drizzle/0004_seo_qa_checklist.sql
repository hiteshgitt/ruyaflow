CREATE TYPE "public"."seo_owner" AS ENUM('not_in_scope', 'client_team', 'our_team');--> statement-breakpoint
ALTER TYPE "public"."approval_scope" ADD VALUE 'seo';--> statement-breakpoint
ALTER TYPE "public"."checklist_kind" ADD VALUE 'seo';--> statement-breakpoint
ALTER TABLE "project" ADD COLUMN "seo_owner" "seo_owner" DEFAULT 'not_in_scope' NOT NULL;--> statement-breakpoint
-- Default QA sign-off checklist for pages that have not passed QA yet. Pages already in
-- internal review or done keep the checklist they were signed off against.
-- (SEO items are created by the app when a project puts SEO in scope: a new enum value
-- cannot be used in the same transaction that adds it.)
INSERT INTO "checklist_item" ("id", "organization_id", "page_id", "kind", "label", "mandatory", "status")
SELECT gen_random_uuid()::text, p."organization_id", p."id", 'qa', d.label, true, 'unrun'
FROM "page" p
CROSS JOIN (VALUES
  (1, 'All bug fixes retested and closed'),
  (2, 'Frontend matches the approved design'),
  (3, 'Responsive on mobile, tablet and desktop'),
  (4, 'Cross-browser (Chrome, Safari, Firefox, Edge)'),
  (5, 'Performance and Core Web Vitals'),
  (6, 'Backend: forms, APIs and integrations work'),
  (7, 'Accessibility basics (keyboard, labels, contrast)'),
  (8, 'Content and links (no placeholders or broken links)'),
  (9, 'Security basics (HTTPS, no exposed data, form validation)')
) AS d(n, label)
WHERE p."stage" IN ('design', 'development', 'qa')
  AND NOT EXISTS (
    SELECT 1 FROM "checklist_item" c
    WHERE c."page_id" = p."id" AND c."kind" = 'qa' AND c."label" = d.label
  );
