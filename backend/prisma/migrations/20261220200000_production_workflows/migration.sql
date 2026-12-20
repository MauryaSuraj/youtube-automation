CREATE TYPE "WorkflowMode" AS ENUM ('MANUAL', 'HYBRID', 'AUTOMATIC');
CREATE TYPE "WorkflowStatus" AS ENUM ('ACTIVE', 'WAITING_APPROVAL', 'WAITING_MANUAL', 'WAITING_RENDER', 'FAILED', 'CANCELLED');
CREATE TYPE "WorkflowStageName" AS ENUM ('SCRIPT', 'STORYBOARD', 'MEDIA', 'RENDER');
CREATE TYPE "WorkflowStageStatus" AS ENUM ('QUEUE_PENDING', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED');

CREATE TABLE "production_workflows" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "mode" "WorkflowMode" NOT NULL DEFAULT 'HYBRID',
    "status" "WorkflowStatus" NOT NULL,
    "current_stage" TEXT NOT NULL,
    "message" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "production_workflows_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "production_workflow_stages" (
    "id" UUID NOT NULL,
    "workflow_id" UUID NOT NULL,
    "name" "WorkflowStageName" NOT NULL,
    "status" "WorkflowStageStatus" NOT NULL DEFAULT 'QUEUE_PENDING',
    "input" JSONB NOT NULL,
    "output" JSONB,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error_message" TEXT,
    "dispatched_at" TIMESTAMP(3),
    "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "production_workflow_stages_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "production_workflows_project_id_created_at_idx" ON "production_workflows"("project_id", "created_at");
CREATE INDEX "production_workflows_status_updated_at_idx" ON "production_workflows"("status", "updated_at");
CREATE UNIQUE INDEX "production_workflows_one_open_per_project" ON "production_workflows"("project_id")
    WHERE "status" IN ('ACTIVE', 'WAITING_APPROVAL', 'WAITING_MANUAL', 'WAITING_RENDER');
CREATE UNIQUE INDEX "production_workflow_stages_workflow_id_name_key" ON "production_workflow_stages"("workflow_id", "name");
CREATE INDEX "production_workflow_stages_status_next_attempt_at_idx" ON "production_workflow_stages"("status", "next_attempt_at");

ALTER TABLE "production_workflows" ADD CONSTRAINT "production_workflows_project_id_fkey"
    FOREIGN KEY ("project_id") REFERENCES "video_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "production_workflow_stages" ADD CONSTRAINT "production_workflow_stages_workflow_id_fkey"
    FOREIGN KEY ("workflow_id") REFERENCES "production_workflows"("id") ON DELETE CASCADE ON UPDATE CASCADE;
