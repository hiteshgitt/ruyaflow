-- Bug keys moved from DEF-NNN to BUG-NNN; keep existing numbers.
UPDATE "defect" SET "key" = 'BUG-' || substring("key" from 5) WHERE "key" LIKE 'DEF-%';
