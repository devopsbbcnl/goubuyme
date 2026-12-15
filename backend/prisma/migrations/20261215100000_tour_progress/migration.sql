-- CreateEnum
CREATE TYPE "TourStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED', 'SKIPPED');

-- CreateTable
CREATE TABLE "tour_progress" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tourId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "TourStatus" NOT NULL,
    "step" INTEGER NOT NULL DEFAULT 0,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tour_progress_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tour_progress_tourId_status_idx" ON "tour_progress"("tourId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "tour_progress_userId_tourId_key" ON "tour_progress"("userId", "tourId");

-- AddForeignKey
ALTER TABLE "tour_progress" ADD CONSTRAINT "tour_progress_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

