CREATE TYPE "UserRole" AS ENUM ('OWNER');
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'DISABLED');
CREATE TYPE "ChannelStatus" AS ENUM ('ACTIVE', 'PAUSED', 'ARCHIVED');

CREATE TABLE "users" (
  "id" UUID NOT NULL,
  "email" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "password_hash" TEXT NOT NULL,
  "role" "UserRole" NOT NULL DEFAULT 'OWNER',
  "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

CREATE TABLE "sessions" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "token_hash" TEXT NOT NULL,
  "csrf_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "revoked_at" TIMESTAMP(3),
  "ip_address" TEXT,
  "user_agent" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions"("token_hash");
CREATE INDEX "sessions_user_id_idx" ON "sessions"("user_id");
CREATE INDEX "sessions_expires_at_idx" ON "sessions"("expires_at");

CREATE TABLE "audit_logs" (
  "id" UUID NOT NULL,
  "user_id" UUID,
  "action" TEXT NOT NULL,
  "entity_type" TEXT NOT NULL,
  "entity_id" TEXT,
  "metadata" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "audit_logs_entity_type_entity_id_idx" ON "audit_logs"("entity_type", "entity_id");

CREATE TABLE "channels" (
  "id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "youtube_channel_id" TEXT,
  "description" TEXT,
  "niche" TEXT,
  "sub_niche" TEXT,
  "language" TEXT NOT NULL DEFAULT 'en',
  "target_audience" TEXT,
  "content_format" TEXT,
  "default_video_duration" INTEGER,
  "preferred_aspect_ratio" TEXT NOT NULL DEFAULT '16:9',
  "publishing_frequency" TEXT,
  "preferred_publishing_days" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "preferred_publishing_time" TEXT,
  "timezone" TEXT NOT NULL DEFAULT 'UTC',
  "status" "ChannelStatus" NOT NULL DEFAULT 'ACTIVE',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "channels_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "channels_youtube_channel_id_key" ON "channels"("youtube_channel_id");
CREATE INDEX "channels_owner_id_status_idx" ON "channels"("owner_id", "status");

CREATE TABLE "channel_settings" (
  "id" UUID NOT NULL,
  "channel_id" UUID NOT NULL,
  "seo_preferences" JSONB NOT NULL DEFAULT '{}',
  "ai_prompt_config" JSONB NOT NULL DEFAULT '{}',
  "monetization_enabled" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "channel_settings_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "channel_settings_channel_id_key" ON "channel_settings"("channel_id");

CREATE TABLE "channel_branding" (
  "id" UUID NOT NULL,
  "channel_id" UUID NOT NULL,
  "logo_url" TEXT,
  "banner_url" TEXT,
  "primary_color" TEXT,
  "secondary_color" TEXT,
  "brand_identity" JSONB NOT NULL DEFAULT '{}',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "channel_branding_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "channel_branding_channel_id_key" ON "channel_branding"("channel_id");

CREATE TABLE "channel_schedules" (
  "id" UUID NOT NULL,
  "channel_id" UUID NOT NULL,
  "day_of_week" INTEGER NOT NULL,
  "time_local" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "channel_schedules_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "channel_schedules_channel_id_day_of_week_time_local_key"
  ON "channel_schedules"("channel_id", "day_of_week", "time_local");
CREATE INDEX "channel_schedules_channel_id_enabled_idx"
  ON "channel_schedules"("channel_id", "enabled");

ALTER TABLE "sessions"
  ADD CONSTRAINT "sessions_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "audit_logs"
  ADD CONSTRAINT "audit_logs_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "channels"
  ADD CONSTRAINT "channels_owner_id_fkey"
  FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "channel_settings"
  ADD CONSTRAINT "channel_settings_channel_id_fkey"
  FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "channel_branding"
  ADD CONSTRAINT "channel_branding_channel_id_fkey"
  FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "channel_schedules"
  ADD CONSTRAINT "channel_schedules_channel_id_fkey"
  FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
