CREATE TYPE "MediaAssetKind" AS ENUM (
  'SCENE_IMAGE',
  'CHARACTER_REFERENCE',
  'VOICE_AUDIO',
  'DIALOGUE_AUDIO',
  'SFX',
  'PREVIEW'
);
CREATE TYPE "MediaAssetStatus" AS ENUM ('PENDING', 'PROCESSING', 'READY', 'FAILED', 'ARCHIVED');
CREATE TYPE "MediaJobStatus" AS ENUM ('QUEUE_PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED');

CREATE TABLE "media_assets" (
  "id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "channel_id" UUID NOT NULL,
  "script_id" UUID,
  "scene_id" UUID,
  "character_id" UUID,
  "kind" "MediaAssetKind" NOT NULL,
  "status" "MediaAssetStatus" NOT NULL DEFAULT 'PENDING',
  "relative_path" TEXT,
  "mime_type" TEXT,
  "provider_name" TEXT NOT NULL,
  "provider_model" TEXT,
  "metadata" JSONB NOT NULL DEFAULT '{}',
  "error_message" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "media_assets_owner_id_channel_id_kind_status_idx"
  ON "media_assets"("owner_id", "channel_id", "kind", "status");
CREATE INDEX "media_assets_scene_id_kind_idx" ON "media_assets"("scene_id", "kind");
CREATE INDEX "media_assets_character_id_kind_idx" ON "media_assets"("character_id", "kind");

CREATE TABLE "media_jobs" (
  "id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "channel_id" UUID NOT NULL,
  "script_id" UUID,
  "scene_id" UUID,
  "queue_name" TEXT NOT NULL,
  "queue_job_id" TEXT NOT NULL,
  "correlation_id" TEXT NOT NULL,
  "job_type" TEXT NOT NULL,
  "status" "MediaJobStatus" NOT NULL DEFAULT 'QUEUE_PENDING',
  "progress" INTEGER NOT NULL DEFAULT 0,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "max_attempts" INTEGER NOT NULL DEFAULT 3,
  "payload" JSONB NOT NULL DEFAULT '{}',
  "error_message" TEXT,
  "started_at" TIMESTAMP(3),
  "completed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "media_jobs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "media_jobs_queue_job_id_key" ON "media_jobs"("queue_job_id");
CREATE INDEX "media_jobs_owner_id_channel_id_status_idx"
  ON "media_jobs"("owner_id", "channel_id", "status");
CREATE INDEX "media_jobs_queue_name_status_idx" ON "media_jobs"("queue_name", "status");
CREATE INDEX "media_jobs_scene_id_queue_name_idx" ON "media_jobs"("scene_id", "queue_name");

ALTER TABLE "media_assets"
  ADD CONSTRAINT "media_assets_owner_id_fkey"
  FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "media_assets"
  ADD CONSTRAINT "media_assets_channel_id_fkey"
  FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "media_jobs"
  ADD CONSTRAINT "media_jobs_owner_id_fkey"
  FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "media_jobs"
  ADD CONSTRAINT "media_jobs_channel_id_fkey"
  FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
