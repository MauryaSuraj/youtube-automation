CREATE TYPE "AiProviderStatus" AS ENUM ('ACTIVE', 'DISABLED');
CREATE TYPE "ScriptStatus" AS ENUM ('DRAFT', 'APPROVED', 'ARCHIVED');

CREATE TABLE "ai_providers" (
  "id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "status" "AiProviderStatus" NOT NULL DEFAULT 'ACTIVE',
  "base_url" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ai_providers_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ai_providers_name_key" ON "ai_providers"("name");

CREATE TABLE "ai_models" (
  "id" UUID NOT NULL,
  "provider_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "model_type" TEXT NOT NULL DEFAULT 'text',
  "metadata" JSONB NOT NULL DEFAULT '{}',
  "is_default" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ai_models_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ai_models_provider_id_name_key" ON "ai_models"("provider_id", "name");
CREATE INDEX "ai_models_model_type_is_default_idx" ON "ai_models"("model_type", "is_default");

CREATE TABLE "ai_usage_logs" (
  "id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "channel_id" UUID,
  "provider_name" TEXT NOT NULL,
  "model_name" TEXT NOT NULL,
  "operation" TEXT NOT NULL,
  "input_tokens" INTEGER NOT NULL DEFAULT 0,
  "output_tokens" INTEGER NOT NULL DEFAULT 0,
  "duration_ms" INTEGER NOT NULL DEFAULT 0,
  "success" BOOLEAN NOT NULL DEFAULT true,
  "error_message" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ai_usage_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ai_usage_logs_owner_id_channel_id_created_at_idx"
  ON "ai_usage_logs"("owner_id", "channel_id", "created_at");

CREATE TABLE "prompt_templates" (
  "id" UUID NOT NULL,
  "channel_id" UUID,
  "name" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "prompt_templates_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "prompt_templates_channel_id_name_version_key"
  ON "prompt_templates"("channel_id", "name", "version");
CREATE INDEX "prompt_templates_type_is_active_idx"
  ON "prompt_templates"("type", "is_active");

CREATE TABLE "scripts" (
  "id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "channel_id" UUID NOT NULL,
  "title" TEXT NOT NULL,
  "language" TEXT NOT NULL,
  "content" JSONB NOT NULL,
  "status" "ScriptStatus" NOT NULL DEFAULT 'DRAFT',
  "version" INTEGER NOT NULL DEFAULT 1,
  "model_name" TEXT NOT NULL,
  "prompt_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "scripts_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "scripts_channel_id_status_created_at_idx"
  ON "scripts"("channel_id", "status", "created_at");
CREATE INDEX "scripts_owner_id_channel_id_idx"
  ON "scripts"("owner_id", "channel_id");

ALTER TABLE "ai_models"
  ADD CONSTRAINT "ai_models_provider_id_fkey"
  FOREIGN KEY ("provider_id") REFERENCES "ai_providers"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "scripts"
  ADD CONSTRAINT "scripts_owner_id_fkey"
  FOREIGN KEY ("owner_id") REFERENCES "users"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "scripts"
  ADD CONSTRAINT "scripts_channel_id_fkey"
  FOREIGN KEY ("channel_id") REFERENCES "channels"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "prompt_templates"
  ADD CONSTRAINT "prompt_templates_channel_id_fkey"
  FOREIGN KEY ("channel_id") REFERENCES "channels"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
