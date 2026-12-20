CREATE TABLE "video_projects" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "channel_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "idea_id" UUID,
    "calendar_id" UUID,
    "script_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "video_projects_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "video_projects_calendar_id_key" ON "video_projects"("calendar_id");
CREATE UNIQUE INDEX "video_projects_script_id_key" ON "video_projects"("script_id");
CREATE INDEX "video_projects_owner_id_channel_id_created_at_idx" ON "video_projects"("owner_id", "channel_id", "created_at");

ALTER TABLE "video_projects" ADD CONSTRAINT "video_projects_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "video_projects" ADD CONSTRAINT "video_projects_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "video_projects" ADD CONSTRAINT "video_projects_idea_id_fkey" FOREIGN KEY ("idea_id") REFERENCES "content_ideas"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "video_projects" ADD CONSTRAINT "video_projects_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "content_calendars"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "video_projects" ADD CONSTRAINT "video_projects_script_id_fkey" FOREIGN KEY ("script_id") REFERENCES "scripts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
