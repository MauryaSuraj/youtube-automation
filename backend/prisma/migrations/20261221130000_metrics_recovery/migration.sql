ALTER TABLE "project_publications" ADD COLUMN "last_sync_attempt_at" TIMESTAMP(3), ADD COLUMN "remote_published_at" TIMESTAMP(3);
CREATE TABLE "publication_metric_snapshots" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "observed_at" TIMESTAMP(3) NOT NULL,
    "statistics" JSONB NOT NULL,
    CONSTRAINT "publication_metric_snapshots_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "publication_metric_snapshots_project_id_observed_at_idx" ON "publication_metric_snapshots"("project_id", "observed_at");
ALTER TABLE "publication_metric_snapshots" ADD CONSTRAINT "publication_metric_snapshots_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project_publications"("project_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "automation_runs" ADD COLUMN "preparation_token" TEXT, ADD COLUMN "preparation_lease_until" TIMESTAMP(3), ADD COLUMN "preparation_attempts" INTEGER NOT NULL DEFAULT 0;
