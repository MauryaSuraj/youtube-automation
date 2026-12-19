CREATE TYPE "ResearchRunStatus" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED');
CREATE TYPE "IdeaStatus" AS ENUM ('SUGGESTED', 'APPROVED', 'REJECTED', 'ARCHIVED');
CREATE TYPE "CalendarStatus" AS ENUM ('PLANNED', 'APPROVED', 'IN_PRODUCTION', 'PUBLISHED', 'CANCELLED');

CREATE TABLE "channel_competitors" (
  "id" UUID NOT NULL,
  "channel_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "youtube_url" TEXT,
  "youtube_channel_id" TEXT,
  "niche" TEXT,
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "channel_competitors_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "channel_competitors_channel_id_name_key"
  ON "channel_competitors"("channel_id", "name");
CREATE INDEX "channel_competitors_channel_id_idx"
  ON "channel_competitors"("channel_id");

CREATE TABLE "research_runs" (
  "id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "channel_id" UUID NOT NULL,
  "prompt" TEXT NOT NULL,
  "status" "ResearchRunStatus" NOT NULL DEFAULT 'PENDING',
  "model_name" TEXT,
  "error_message" TEXT,
  "completed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "research_runs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "research_runs_channel_id_status_created_at_idx"
  ON "research_runs"("channel_id", "status", "created_at");

CREATE TABLE "research_sources" (
  "id" UUID NOT NULL,
  "run_id" UUID NOT NULL,
  "title" TEXT,
  "url" TEXT,
  "snippet" TEXT,
  "source_type" TEXT NOT NULL DEFAULT 'manual',
  "verified" BOOLEAN NOT NULL DEFAULT false,
  "metadata" JSONB NOT NULL DEFAULT '{}',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "research_sources_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "research_sources_run_id_verified_idx"
  ON "research_sources"("run_id", "verified");

CREATE TABLE "content_ideas" (
  "id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "channel_id" UUID NOT NULL,
  "research_run_id" UUID,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "rationale" TEXT NOT NULL,
  "language" TEXT NOT NULL DEFAULT 'en',
  "status" "IdeaStatus" NOT NULL DEFAULT 'SUGGESTED',
  "production_complexity" INTEGER NOT NULL DEFAULT 3,
  "estimated_score" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "is_estimate" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "content_ideas_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "content_ideas_channel_id_status_created_at_idx"
  ON "content_ideas"("channel_id", "status", "created_at");

CREATE TABLE "topic_scores" (
  "id" UUID NOT NULL,
  "idea_id" UUID NOT NULL,
  "relevance" DOUBLE PRECISION NOT NULL,
  "demand" DOUBLE PRECISION NOT NULL,
  "feasibility" DOUBLE PRECISION NOT NULL,
  "freshness" DOUBLE PRECISION NOT NULL,
  "total_score" DOUBLE PRECISION NOT NULL,
  "scoring_version" TEXT NOT NULL DEFAULT 'v1',
  "explanation" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "topic_scores_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "topic_scores_idea_id_total_score_idx"
  ON "topic_scores"("idea_id", "total_score");

CREATE TABLE "keywords" (
  "id" UUID NOT NULL,
  "idea_id" UUID NOT NULL,
  "term" TEXT NOT NULL,
  "intent" TEXT,
  "is_estimate" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "keywords_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "keywords_idea_id_idx" ON "keywords"("idea_id");

CREATE TABLE "content_calendars" (
  "id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "channel_id" UUID NOT NULL,
  "idea_id" UUID,
  "title" TEXT NOT NULL,
  "planned_date" TIMESTAMP(3) NOT NULL,
  "timezone" TEXT NOT NULL DEFAULT 'UTC',
  "status" "CalendarStatus" NOT NULL DEFAULT 'PLANNED',
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "content_calendars_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "content_calendars_channel_id_planned_date_status_idx"
  ON "content_calendars"("channel_id", "planned_date", "status");

ALTER TABLE "channel_competitors"
  ADD CONSTRAINT "channel_competitors_channel_id_fkey"
  FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "research_runs"
  ADD CONSTRAINT "research_runs_owner_id_fkey"
  FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "research_runs"
  ADD CONSTRAINT "research_runs_channel_id_fkey"
  FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "research_sources"
  ADD CONSTRAINT "research_sources_run_id_fkey"
  FOREIGN KEY ("run_id") REFERENCES "research_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "content_ideas"
  ADD CONSTRAINT "content_ideas_owner_id_fkey"
  FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "content_ideas"
  ADD CONSTRAINT "content_ideas_channel_id_fkey"
  FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "content_ideas"
  ADD CONSTRAINT "content_ideas_research_run_id_fkey"
  FOREIGN KEY ("research_run_id") REFERENCES "research_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "topic_scores"
  ADD CONSTRAINT "topic_scores_idea_id_fkey"
  FOREIGN KEY ("idea_id") REFERENCES "content_ideas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "keywords"
  ADD CONSTRAINT "keywords_idea_id_fkey"
  FOREIGN KEY ("idea_id") REFERENCES "content_ideas"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "content_calendars"
  ADD CONSTRAINT "content_calendars_owner_id_fkey"
  FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "content_calendars"
  ADD CONSTRAINT "content_calendars_channel_id_fkey"
  FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "content_calendars"
  ADD CONSTRAINT "content_calendars_idea_id_fkey"
  FOREIGN KEY ("idea_id") REFERENCES "content_ideas"("id") ON DELETE SET NULL ON UPDATE CASCADE;
