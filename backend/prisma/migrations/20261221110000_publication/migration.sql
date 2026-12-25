ALTER TYPE "WorkflowStageName" ADD VALUE 'SEO';
CREATE TYPE "PublicationStatus" AS ENUM ('DRAFT','READY','QUEUED','UPLOADING','UPLOADED_PRIVATE','SCHEDULED','PUBLISHED','FAILED','NEEDS_RECONCILIATION');
CREATE TABLE "youtube_connections" (
  "channel_id" UUID PRIMARY KEY REFERENCES "channels"("id") ON DELETE CASCADE,
  "youtube_channel_id" TEXT NOT NULL UNIQUE, "channel_title" TEXT NOT NULL,
  "refresh_token_encrypted" TEXT NOT NULL, "updated_at" TIMESTAMP(3) NOT NULL
);
CREATE TABLE "youtube_oauth_states" (
  "state_hash" TEXT PRIMARY KEY, "owner_id" UUID NOT NULL, "channel_id" UUID NOT NULL,
  "verifier_encrypted" TEXT NOT NULL, "expires_at" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "youtube_oauth_states_expires_at_idx" ON "youtube_oauth_states"("expires_at");
CREATE TABLE "project_publications" (
  "project_id" UUID PRIMARY KEY REFERENCES "video_projects"("id") ON DELETE CASCADE,
  "render_project_id" UUID NOT NULL, "script_version" INTEGER NOT NULL, "metadata" JSONB NOT NULL,
  "metadata_source" TEXT NOT NULL, "status" "PublicationStatus" NOT NULL DEFAULT 'DRAFT',
  "publish_at" TIMESTAMP(3), "made_for_kids" BOOLEAN, "synthetic_content" BOOLEAN NOT NULL DEFAULT true,
  "youtube_video_id" TEXT UNIQUE, "upload_session_encrypted" TEXT, "error_message" TEXT, "thumbnail_status" TEXT,
  "statistics" JSONB NOT NULL DEFAULT '{}', "last_synced_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "project_publications_status_updated_at_idx" ON "project_publications"("status","updated_at");
