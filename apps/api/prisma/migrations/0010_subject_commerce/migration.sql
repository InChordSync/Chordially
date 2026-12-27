-- CreateTable
CREATE TABLE "SubjectCommerce" (
    "subjectId" TEXT NOT NULL,
    "accessMode" TEXT NOT NULL,
    "priceUsdc" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT NOT NULL,

    CONSTRAINT "SubjectCommerce_pkey" PRIMARY KEY ("subjectId")
);

-- CreateTable
CREATE TABLE "AccountWallet" (
    "accountId" UUID NOT NULL,
    "publicKey" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "linkedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccountWallet_pkey" PRIMARY KEY ("accountId")
);

-- CreateTable
CREATE TABLE "WalletChallenge" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "publicKey" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),

    CONSTRAINT "WalletChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentIntent" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "subjectId" TEXT NOT NULL,
    "amount" TEXT NOT NULL,
    "assetCode" TEXT NOT NULL,
    "assetIssuer" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "payer" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "txHash" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "failureCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),

    CONSTRAINT "PaymentIntent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Purchase" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "subjectId" TEXT NOT NULL,
    "intentId" UUID NOT NULL,
    "amount" TEXT NOT NULL,
    "assetCode" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "txHash" TEXT NOT NULL,
    "purchasedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Purchase_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AccountWallet_publicKey_key" ON "AccountWallet"("publicKey");

-- CreateIndex
CREATE INDEX "WalletChallenge_accountId_idx" ON "WalletChallenge"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentIntent_reference_key" ON "PaymentIntent"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentIntent_txHash_key" ON "PaymentIntent"("txHash");

-- CreateIndex
CREATE INDEX "PaymentIntent_accountId_idx" ON "PaymentIntent"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "Purchase_intentId_key" ON "Purchase"("intentId");

-- CreateIndex
CREATE UNIQUE INDEX "Purchase_txHash_key" ON "Purchase"("txHash");

-- CreateIndex
CREATE UNIQUE INDEX "Purchase_accountId_subjectId_key" ON "Purchase"("accountId", "subjectId");

-- AddForeignKey
ALTER TABLE "AccountWallet" ADD CONSTRAINT "AccountWallet_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WalletChallenge" ADD CONSTRAINT "WalletChallenge_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentIntent" ADD CONSTRAINT "PaymentIntent_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Purchase" ADD CONSTRAINT "Purchase_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

