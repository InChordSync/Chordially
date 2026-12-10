-- L3: learner accounts, sessions, guest-profile aliasing, device credentials, lesson completion.
-- Additive only: every existing column and row is untouched, so rolling the application back leaves old code working.
-- Rollback (manual, after the application is rolled back):
--   DROP TABLE "LessonCompletion", "ProfileAlias", "LearnerSession", "Account";
--   ALTER TABLE "Device" DROP COLUMN "secretHash", DROP COLUMN "revokedAt";

ALTER TABLE "Device" ADD COLUMN "secretHash" TEXT;
ALTER TABLE "Device" ADD COLUMN "revokedAt" TIMESTAMP(3);

CREATE TABLE "Account" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "profileId" UUID NOT NULL,
    "failedLogins" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Account_email_key" ON "Account"("email");
CREATE UNIQUE INDEX "Account_profileId_key" ON "Account"("profileId");
ALTER TABLE "Account" ADD CONSTRAINT "Account_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "LearnerSession" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "refreshHash" TEXT NOT NULL,
    "retiredHashes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "rotatedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL,
    "lastUsedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "label" TEXT,
    CONSTRAINT "LearnerSession_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LearnerSession_refreshHash_key" ON "LearnerSession"("refreshHash");
CREATE INDEX "LearnerSession_accountId_idx" ON "LearnerSession"("accountId");
CREATE INDEX "LearnerSession_retiredHashes_idx" ON "LearnerSession" USING GIN ("retiredHashes");
ALTER TABLE "LearnerSession" ADD CONSTRAINT "LearnerSession_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ProfileAlias" (
    "aliasProfileId" UUID NOT NULL,
    "canonicalProfileId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "mergedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ProfileAlias_pkey" PRIMARY KEY ("aliasProfileId"),
    CONSTRAINT "ProfileAlias_not_self" CHECK ("aliasProfileId" <> "canonicalProfileId")
);
CREATE INDEX "ProfileAlias_canonicalProfileId_idx" ON "ProfileAlias"("canonicalProfileId");
CREATE INDEX "ProfileAlias_accountId_idx" ON "ProfileAlias"("accountId");
ALTER TABLE "ProfileAlias" ADD CONSTRAINT "ProfileAlias_aliasProfileId_fkey" FOREIGN KEY ("aliasProfileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProfileAlias" ADD CONSTRAINT "ProfileAlias_canonicalProfileId_fkey" FOREIGN KEY ("canonicalProfileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProfileAlias" ADD CONSTRAINT "ProfileAlias_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "LessonCompletion" (
    "profileId" UUID NOT NULL,
    "lessonId" TEXT NOT NULL,
    "releaseId" TEXT NOT NULL DEFAULT '',
    "completedAt" TIMESTAMP(3) NOT NULL,
    "stepsDone" INTEGER NOT NULL DEFAULT 0,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LessonCompletion_pkey" PRIMARY KEY ("profileId","lessonId","releaseId")
);
ALTER TABLE "LessonCompletion" ADD CONSTRAINT "LessonCompletion_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
