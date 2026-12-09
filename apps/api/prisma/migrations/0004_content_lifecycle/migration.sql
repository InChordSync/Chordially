-- CreateTable
CREATE TABLE "ContentVersion" (
    "id" UUID NOT NULL,
    "subjectId" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "source" JSONB NOT NULL,
    "validation" JSONB NOT NULL,
    "authorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionReason" TEXT,
    "publishedBy" TEXT,
    "publishedAt" TIMESTAMP(3),
    "withdrawnBy" TEXT,
    "withdrawnAt" TIMESTAMP(3),

    CONSTRAINT "ContentVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentBlindSolve" (
    "id" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "solverId" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "total" INTEGER NOT NULL,
    "matched" INTEGER NOT NULL,
    "covered" INTEGER NOT NULL,
    "required" INTEGER NOT NULL,
    "mismatchedItemIds" TEXT[],

    CONSTRAINT "ContentBlindSolve_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentNote" (
    "id" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "authorId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContentNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentRelease" (
    "id" UUID NOT NULL,
    "subjectId" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "versionId" UUID NOT NULL,
    "contentHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT NOT NULL,
    "withdrawnAt" TIMESTAMP(3),

    CONSTRAINT "ContentRelease_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentPointer" (
    "subjectId" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "releaseId" UUID,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT NOT NULL,

    CONSTRAINT "ContentPointer_pkey" PRIMARY KEY ("subjectId","unitId")
);

-- CreateIndex
CREATE INDEX "ContentVersion_subjectId_createdAt_idx" ON "ContentVersion"("subjectId", "createdAt");

-- CreateIndex
CREATE INDEX "ContentBlindSolve_versionId_idx" ON "ContentBlindSolve"("versionId");

-- CreateIndex
CREATE INDEX "ContentNote_versionId_idx" ON "ContentNote"("versionId");

-- CreateIndex
CREATE INDEX "ContentRelease_subjectId_createdAt_idx" ON "ContentRelease"("subjectId", "createdAt");

-- AddForeignKey
ALTER TABLE "ContentBlindSolve" ADD CONSTRAINT "ContentBlindSolve_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "ContentVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentNote" ADD CONSTRAINT "ContentNote_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "ContentVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

