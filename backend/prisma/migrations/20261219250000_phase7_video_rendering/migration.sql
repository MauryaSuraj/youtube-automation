CREATE TYPE "RenderProjectStatus" AS ENUM ('DRAFT','QUEUE_PENDING','RENDERING','READY','FAILED','CANCELLED');
CREATE TYPE "RenderOutputType" AS ENUM ('MP4','PREVIEW','THUMBNAIL','SUBTITLE');

CREATE TABLE "render_projects" (
  "id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "channel_id" UUID NOT NULL,
  "script_id" UUID NOT NULL,
  "title" TEXT NOT NULL,
  "format" TEXT NOT NULL DEFAULT 'landscape',
  "width" INTEGER NOT NULL DEFAULT 1920,
  "height" INTEGER NOT NULL DEFAULT 1080,
  "fps" INTEGER NOT NULL DEFAULT 30,
  "status" "RenderProjectStatus" NOT NULL DEFAULT 'DRAFT',
  "timeline" JSONB NOT NULL DEFAULT '{}',
  "error_message" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "render_projects_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "render_projects_owner_id_channel_id_status_idx" ON "render_projects"("owner_id","channel_id","status");
CREATE INDEX "render_projects_script_id_created_at_idx" ON "render_projects"("script_id","created_at");

CREATE TABLE "render_jobs" (
  "id" UUID NOT NULL,
  "project_id" UUID NOT NULL,
  "queue_job_id" TEXT NOT NULL,
  "correlation_id" TEXT NOT NULL,
  "status" "MediaJobStatus" NOT NULL DEFAULT 'QUEUE_PENDING',
  "progress" INTEGER NOT NULL DEFAULT 0,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "max_attempts" INTEGER NOT NULL DEFAULT 2,
  "error_message" TEXT,
  "started_at" TIMESTAMP(3),
  "completed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "render_jobs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "render_jobs_queue_job_id_key" ON "render_jobs"("queue_job_id");
CREATE INDEX "render_jobs_project_id_status_idx" ON "render_jobs"("project_id","status");

CREATE TABLE "render_outputs" (
  "id" UUID NOT NULL,
  "project_id" UUID NOT NULL,
  "type" "RenderOutputType" NOT NULL,
  "relative_path" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "duration_seconds" DOUBLE PRECISION,
  "width" INTEGER,
  "height" INTEGER,
  "metadata" JSONB NOT NULL DEFAULT '{}',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "render_outputs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "render_outputs_project_id_type_idx" ON "render_outputs"("project_id","type");

CREATE TABLE "render_quality_checks" (
  "id" UUID NOT NULL,
  "project_id" UUID NOT NULL,
  "passed" BOOLEAN NOT NULL,
  "codec" TEXT,
  "width" INTEGER,
  "height" INTEGER,
  "fps" DOUBLE PRECISION,
  "duration_seconds" DOUBLE PRECISION,
  "has_video" BOOLEAN NOT NULL DEFAULT false,
  "has_audio" BOOLEAN NOT NULL DEFAULT false,
  "details" JSONB NOT NULL DEFAULT '{}',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "render_quality_checks_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "render_quality_checks_project_id_passed_idx" ON "render_quality_checks"("project_id","passed");

ALTER TABLE "render_projects"
  ADD CONSTRAINT "render_projects_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "render_projects"
  ADD CONSTRAINT "render_projects_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "render_projects"
  ADD CONSTRAINT "render_projects_script_id_fkey" FOREIGN KEY ("script_id") REFERENCES "scripts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "render_jobs"
  ADD CONSTRAINT "render_jobs_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "render_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "render_outputs"
  ADD CONSTRAINT "render_outputs_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "render_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "render_quality_checks"
  ADD CONSTRAINT "render_quality_checks_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "render_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
