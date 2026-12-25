CREATE TABLE "episode_plans" (
  "project_id" UUID NOT NULL PRIMARY KEY REFERENCES "video_projects"("id") ON DELETE CASCADE,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "brief" JSONB NOT NULL,
  "content" JSONB NOT NULL DEFAULT '{}',
  "approved_stages" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "references" JSONB NOT NULL DEFAULT '{}',
  "handoff_script_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL
);
CREATE TABLE "episode_revisions" (
  "project_id" UUID NOT NULL REFERENCES "episode_plans"("project_id") ON DELETE CASCADE,
  "revision" INTEGER NOT NULL,
  "stage" TEXT NOT NULL,
  "snapshot" JSONB NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("project_id", "revision")
);
