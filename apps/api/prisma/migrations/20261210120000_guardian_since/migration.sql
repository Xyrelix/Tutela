-- When the user turned on guardian mode, for the public usage chart.
ALTER TABLE "User" ADD COLUMN "guardianSince" TIMESTAMP(3);

-- Existing guardian users: their last update is the closest record of enrolling.
UPDATE "User" SET "guardianSince" = "updatedAt" WHERE "t3Did" IS NOT NULL;
