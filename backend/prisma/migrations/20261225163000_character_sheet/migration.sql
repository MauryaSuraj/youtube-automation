ALTER TABLE "character_versions" ADD COLUMN "profile" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "character_versions" ADD COLUMN "sheet_revision" INTEGER NOT NULL DEFAULT 0;
