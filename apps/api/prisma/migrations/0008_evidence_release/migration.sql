-- Evidence keeps the release its pack came from, so a response stays tied to the content the learner saw.
ALTER TABLE "Evidence" ADD COLUMN "releaseId" UUID;
