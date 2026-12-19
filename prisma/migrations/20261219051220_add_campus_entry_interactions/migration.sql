-- AlterTable
ALTER TABLE "CampusEntry" ADD COLUMN     "bookmarks" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "completedBy" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "correctIndex" INTEGER,
ADD COLUMN     "helpfulBy" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "interestedBy" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "ratings" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "verifiedAt" TIMESTAMP(3),
ADD COLUMN     "verifiedBy" TEXT,
ADD COLUMN     "votes" JSONB NOT NULL DEFAULT '[]';

-- CreateIndex
CREATE INDEX "CampusEntry_verified_createdAt_idx" ON "CampusEntry"("verified", "createdAt");
