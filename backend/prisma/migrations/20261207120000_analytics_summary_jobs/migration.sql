-- Admin analytics AI summaries run as background jobs; the result is polled from any backend instance.
CREATE TABLE "analytics_summary_jobs" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "result" JSONB,
    "message" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "analytics_summary_jobs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "analytics_summary_jobs_userId_createdAt_idx" ON "analytics_summary_jobs"("userId", "createdAt");
CREATE INDEX "analytics_summary_jobs_createdAt_idx" ON "analytics_summary_jobs"("createdAt");
