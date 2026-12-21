ALTER TABLE "video_projects" ADD COLUMN "production_mode" "ProductionMode" NOT NULL DEFAULT 'NARRATED_STORY';
UPDATE "video_projects" p SET "production_mode" = s."production_mode" FROM "scripts" s WHERE p."script_id" = s."id";
