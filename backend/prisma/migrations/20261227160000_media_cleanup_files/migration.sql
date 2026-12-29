CREATE TABLE "media_cleanup_files" (
  "id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "channel_id" UUID NOT NULL,
  "relative_path" TEXT NOT NULL,
  "byte_size" DOUBLE PRECISION NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "reference_tokens" TEXT[] NOT NULL,
  "removed_at" TIMESTAMP(3),
  "error_message" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "media_cleanup_files_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "media_cleanup_files_relative_path_fingerprint_key" ON "media_cleanup_files"("relative_path", "fingerprint");
CREATE INDEX "media_cleanup_files_owner_id_channel_id_removed_at_idx" ON "media_cleanup_files"("owner_id", "channel_id", "removed_at");
