ALTER TABLE "project_publications" ADD COLUMN "thumbnail_design" JSONB;
ALTER TABLE "project_publications" ADD COLUMN "last_audience_sync_attempt_at" TIMESTAMP(3);
ALTER TABLE "project_publications" ADD COLUMN "packaging_approved_at" TIMESTAMP(3);
