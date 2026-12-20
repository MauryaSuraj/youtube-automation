CREATE TABLE "queue_dispatches" (
  "id" UUID NOT NULL,
  "media_job_id" UUID,
  "render_job_id" UUID,
  "queue_name" TEXT NOT NULL,
  "queue_job_id" TEXT NOT NULL,
  "job_name" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "max_attempts" INTEGER NOT NULL,
  "backoff_ms" INTEGER,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "last_error" TEXT,
  "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "dispatched_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "queue_dispatches_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "queue_dispatches_one_job_check" CHECK (("media_job_id" IS NOT NULL) <> ("render_job_id" IS NOT NULL))
);

CREATE UNIQUE INDEX "queue_dispatches_media_job_id_key" ON "queue_dispatches"("media_job_id");
CREATE UNIQUE INDEX "queue_dispatches_render_job_id_key" ON "queue_dispatches"("render_job_id");
CREATE UNIQUE INDEX "queue_dispatches_queue_job_id_key" ON "queue_dispatches"("queue_job_id");
CREATE INDEX "queue_dispatches_dispatched_at_next_attempt_at_idx" ON "queue_dispatches"("dispatched_at", "next_attempt_at");

ALTER TABLE "queue_dispatches" ADD CONSTRAINT "queue_dispatches_media_job_id_fkey"
  FOREIGN KEY ("media_job_id") REFERENCES "media_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "queue_dispatches" ADD CONSTRAINT "queue_dispatches_render_job_id_fkey"
  FOREIGN KEY ("render_job_id") REFERENCES "render_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
