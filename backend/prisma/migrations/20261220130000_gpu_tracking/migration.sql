ALTER TABLE "gpu_reservations"
  ADD COLUMN "provider" TEXT,
  ADD COLUMN "provider_job_id" TEXT,
  ADD COLUMN "heartbeat_at" TIMESTAMP(3);
