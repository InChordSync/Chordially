-- Releases get a strictly increasing sequence per unit. Existing rows are numbered in creation order.
ALTER TABLE "ContentRelease" ADD COLUMN "restoresReleaseId" UUID, ADD COLUMN "sequence" INTEGER;
UPDATE "ContentRelease" r SET "sequence" = n.rn
FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY "subjectId", "unitId" ORDER BY "createdAt", id) AS rn FROM "ContentRelease") n
WHERE r.id = n.id;
ALTER TABLE "ContentRelease" ALTER COLUMN "sequence" SET NOT NULL;
CREATE UNIQUE INDEX "ContentRelease_subjectId_unitId_sequence_key" ON "ContentRelease"("subjectId", "unitId", "sequence");

-- Pointers are per environment. Any pointer that existed becomes the staging pointer.
ALTER TABLE "ContentPointer" DROP CONSTRAINT "ContentPointer_pkey", ADD COLUMN "environment" TEXT NOT NULL DEFAULT 'staging';
ALTER TABLE "ContentPointer" ALTER COLUMN "environment" DROP DEFAULT;
ALTER TABLE "ContentPointer" ADD CONSTRAINT "ContentPointer_pkey" PRIMARY KEY ("subjectId", "unitId", "environment");

-- The audit log is also protected against TRUNCATE, which row-level triggers do not catch.
CREATE TRIGGER audit_event_no_truncate
BEFORE TRUNCATE ON "AuditEvent"
FOR EACH STATEMENT EXECUTE FUNCTION audit_event_immutable();
