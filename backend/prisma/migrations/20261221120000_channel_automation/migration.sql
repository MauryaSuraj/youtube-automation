ALTER TYPE "CalendarStatus" ADD VALUE 'SCHEDULED';
CREATE TYPE "AutomationRunStatus" AS ENUM ('QUEUED','PREPARING','PRODUCING','PUBLISHING','COMPLETED','FAILED');
CREATE TABLE "channel_automation" (
  "channel_id" UUID PRIMARY KEY REFERENCES "channels"("id") ON DELETE CASCADE,
  "enabled" BOOLEAN NOT NULL DEFAULT false, "next_publish_at" TIMESTAMP(3) NOT NULL,
  "interval_hours" INTEGER NOT NULL, "lead_hours" INTEGER NOT NULL, "config" JSONB NOT NULL,
  "last_error" TEXT, "updated_at" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "channel_automation_enabled_next_publish_at_idx" ON "channel_automation"("enabled","next_publish_at");
CREATE TABLE "automation_runs" (
  "id" UUID PRIMARY KEY, "channel_id" UUID NOT NULL REFERENCES "channels"("id") ON DELETE CASCADE,
  "planned_date" TIMESTAMP(3) NOT NULL, "status" "AutomationRunStatus" NOT NULL DEFAULT 'QUEUED', "config" JSONB NOT NULL,
  "project_id" UUID UNIQUE REFERENCES "video_projects"("id") ON DELETE SET NULL, "research_run_id" UUID,
  "message" TEXT, "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "automation_runs_channel_id_planned_date_key" UNIQUE ("channel_id","planned_date")
);
CREATE INDEX "automation_runs_status_updated_at_idx" ON "automation_runs"("status","updated_at");
CREATE UNIQUE INDEX "automation_runs_one_open_per_channel" ON "automation_runs"("channel_id")
WHERE "status" IN ('QUEUED','PREPARING','PRODUCING','PUBLISHING');
