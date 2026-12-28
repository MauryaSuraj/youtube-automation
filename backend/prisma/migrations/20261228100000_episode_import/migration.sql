CREATE TABLE "episode_imports" (
  "project_id" UUID NOT NULL,
  "source" JSONB NOT NULL,
  "analysis" JSONB NOT NULL DEFAULT '[]',
  "mode" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'QUEUED',
  "step" TEXT NOT NULL DEFAULT 'Importing story',
  "message" TEXT,
  "error" TEXT,
  "pause_requested" BOOLEAN NOT NULL DEFAULT false,
  "heartbeat" TIMESTAMP(3),
  "claim_token" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "episode_imports_pkey" PRIMARY KEY ("project_id"),
  CONSTRAINT "episode_imports_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "video_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "episode_imports_status_updated_at_idx" ON "episode_imports"("status","updated_at");

ALTER TYPE "WorkflowStageName" ADD VALUE 'CLIPS';
