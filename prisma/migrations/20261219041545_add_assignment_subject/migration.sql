-- AlterTable
ALTER TABLE "Assignment" ADD COLUMN     "subject" TEXT NOT NULL DEFAULT 'General';

-- CreateIndex
CREATE INDEX "Assignment_teacherId_createdAt_idx" ON "Assignment"("teacherId", "createdAt");

-- CreateIndex
CREATE INDEX "AssignmentFile_assignmentId_idx" ON "AssignmentFile"("assignmentId");
