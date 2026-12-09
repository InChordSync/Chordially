-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "Profile" (
    "id" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Profile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Device" (
    "id" UUID NOT NULL,
    "profileId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Device_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IngestBatch" (
    "id" UUID NOT NULL,
    "seq" SERIAL NOT NULL,
    "profileId" UUID NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "recordCount" INTEGER NOT NULL,

    CONSTRAINT "IngestBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Evidence" (
    "evidenceId" UUID NOT NULL,
    "ingestSeq" SERIAL NOT NULL,
    "batchId" UUID NOT NULL,
    "profileId" UUID NOT NULL,
    "deviceId" UUID NOT NULL,
    "deviceSeq" INTEGER NOT NULL,
    "itemId" TEXT NOT NULL,
    "packVersion" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "response" TEXT NOT NULL,
    "correct" BOOLEAN NOT NULL,
    "misconceptionId" TEXT,
    "trust" TEXT NOT NULL,
    "assisted" BOOLEAN NOT NULL,
    "guessed" BOOLEAN NOT NULL,
    "claimedAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Evidence_pkey" PRIMARY KEY ("evidenceId")
);

-- CreateIndex
CREATE INDEX "Device_profileId_idx" ON "Device"("profileId");

-- CreateIndex
CREATE UNIQUE INDEX "IngestBatch_seq_key" ON "IngestBatch"("seq");

-- CreateIndex
CREATE INDEX "IngestBatch_profileId_idx" ON "IngestBatch"("profileId");

-- CreateIndex
CREATE UNIQUE INDEX "Evidence_ingestSeq_key" ON "Evidence"("ingestSeq");

-- CreateIndex
CREATE INDEX "Evidence_profileId_ingestSeq_idx" ON "Evidence"("profileId", "ingestSeq");

-- AddForeignKey
ALTER TABLE "Device" ADD CONSTRAINT "Device_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IngestBatch" ADD CONSTRAINT "IngestBatch_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Evidence" ADD CONSTRAINT "Evidence_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "IngestBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Evidence" ADD CONSTRAINT "Evidence_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "Profile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

