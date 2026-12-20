CREATE TABLE "gpu_reservations" (
  "resource" TEXT NOT NULL,
  "owner_token" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "gpu_reservations_pkey" PRIMARY KEY ("resource")
);
