-- AlterTable
ALTER TABLE "Evidence" DROP COLUMN "trust",
ADD COLUMN     "activeMs" INTEGER NOT NULL,
ADD COLUMN     "clientMark" BOOLEAN,
ADD COLUMN     "deviceNow" TIMESTAMP(3),
ADD COLUMN     "payloadHash" TEXT NOT NULL,
ADD COLUMN     "presentedAt" TIMESTAMP(3) NOT NULL;

-- CreateTable
CREATE TABLE "EvidenceVerification" (
    "id" SERIAL NOT NULL,
    "evidenceId" UUID NOT NULL,
    "rulesVersion" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3) NOT NULL,
    "trustLevel" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "reasons" TEXT[],
    "lowerBound" TIMESTAMP(3) NOT NULL,
    "upperBound" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EvidenceVerification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProgressTransition" (
    "id" SERIAL NOT NULL,
    "profileId" UUID NOT NULL,
    "objectiveId" TEXT NOT NULL,
    "fromState" TEXT NOT NULL,
    "toState" TEXT NOT NULL,
    "reasonCode" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "paramsVersion" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProgressTransition_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EvidenceVerification_evidenceId_id_idx" ON "EvidenceVerification"("evidenceId", "id");

-- CreateIndex
CREATE INDEX "ProgressTransition_profileId_objectiveId_id_idx" ON "ProgressTransition"("profileId", "objectiveId", "id");

-- CreateIndex
CREATE INDEX "Evidence_profileId_receivedAt_idx" ON "Evidence"("profileId", "receivedAt");

-- AddForeignKey
ALTER TABLE "EvidenceVerification" ADD CONSTRAINT "EvidenceVerification_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "Evidence"("evidenceId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProgressTransition" ADD CONSTRAINT "ProgressTransition_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

