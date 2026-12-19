CREATE TYPE "CharacterStatus" AS ENUM ('DRAFT', 'ACTIVE', 'ARCHIVED');
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CHANGES_REQUESTED');
CREATE TYPE "ApprovalEntityType" AS ENUM ('SCRIPT', 'SCRIPT_SCENE', 'CHARACTER');

CREATE TABLE "script_versions" (
  "id" UUID NOT NULL,
  "script_id" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "content" JSONB NOT NULL,
  "model_name" TEXT NOT NULL,
  "prompt_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "script_versions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "script_versions_script_id_version_key" ON "script_versions"("script_id", "version");
CREATE INDEX "script_versions_script_id_created_at_idx" ON "script_versions"("script_id", "created_at");

CREATE TABLE "script_scenes" (
  "id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "channel_id" UUID NOT NULL,
  "script_id" UUID NOT NULL,
  "scene_number" INTEGER NOT NULL,
  "scene_title" TEXT NOT NULL,
  "duration_seconds" INTEGER NOT NULL,
  "narration" TEXT NOT NULL,
  "dialogues" JSONB NOT NULL DEFAULT '[]',
  "character_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "background_description" TEXT,
  "visual_description" TEXT NOT NULL,
  "camera_direction" TEXT,
  "animation_direction" TEXT,
  "sound_effects" JSONB NOT NULL DEFAULT '[]',
  "subtitle_text" TEXT,
  "image_prompt" TEXT,
  "continuity_notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "script_scenes_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "script_scenes_script_id_scene_number_key" ON "script_scenes"("script_id", "scene_number");
CREATE INDEX "script_scenes_channel_id_script_id_idx" ON "script_scenes"("channel_id", "script_id");

CREATE TABLE "characters" (
  "id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "channel_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "status" "CharacterStatus" NOT NULL DEFAULT 'DRAFT',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "characters_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "characters_channel_id_name_key" ON "characters"("channel_id", "name");
CREATE INDEX "characters_channel_id_status_idx" ON "characters"("channel_id", "status");

CREATE TABLE "character_versions" (
  "id" UUID NOT NULL,
  "character_id" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "age_description" TEXT NOT NULL,
  "appearance" TEXT NOT NULL,
  "clothing" TEXT NOT NULL,
  "hairstyle" TEXT NOT NULL,
  "skin_tone" TEXT NOT NULL,
  "personality" TEXT NOT NULL,
  "voice_profile" JSONB NOT NULL DEFAULT '{}',
  "expressions" JSONB NOT NULL DEFAULT '[]',
  "poses" JSONB NOT NULL DEFAULT '[]',
  "approved" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "character_versions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "character_versions_character_id_version_key" ON "character_versions"("character_id", "version");
CREATE INDEX "character_versions_character_id_approved_idx" ON "character_versions"("character_id", "approved");

CREATE TABLE "character_assets" (
  "id" UUID NOT NULL,
  "character_version_id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "relative_path" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "metadata" JSONB NOT NULL DEFAULT '{}',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "character_assets_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "character_assets_character_version_id_kind_idx" ON "character_assets"("character_version_id", "kind");

CREATE TABLE "approvals" (
  "id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "reviewer_id" UUID,
  "entity_id" TEXT NOT NULL,
  "entity_type" "ApprovalEntityType" NOT NULL,
  "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
  "version" INTEGER NOT NULL DEFAULT 1,
  "comments" TEXT,
  "reviewed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "approvals_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "approvals_owner_id_status_entity_type_idx" ON "approvals"("owner_id", "status", "entity_type");
CREATE INDEX "approvals_entity_type_entity_id_version_idx" ON "approvals"("entity_type", "entity_id", "version");

ALTER TABLE "script_versions"
  ADD CONSTRAINT "script_versions_script_id_fkey"
  FOREIGN KEY ("script_id") REFERENCES "scripts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "script_scenes"
  ADD CONSTRAINT "script_scenes_owner_id_fkey"
  FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "script_scenes"
  ADD CONSTRAINT "script_scenes_channel_id_fkey"
  FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "script_scenes"
  ADD CONSTRAINT "script_scenes_script_id_fkey"
  FOREIGN KEY ("script_id") REFERENCES "scripts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "characters"
  ADD CONSTRAINT "characters_owner_id_fkey"
  FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "characters"
  ADD CONSTRAINT "characters_channel_id_fkey"
  FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "character_versions"
  ADD CONSTRAINT "character_versions_character_id_fkey"
  FOREIGN KEY ("character_id") REFERENCES "characters"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "character_assets"
  ADD CONSTRAINT "character_assets_character_version_id_fkey"
  FOREIGN KEY ("character_version_id") REFERENCES "character_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "approvals"
  ADD CONSTRAINT "approvals_owner_id_fkey"
  FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
