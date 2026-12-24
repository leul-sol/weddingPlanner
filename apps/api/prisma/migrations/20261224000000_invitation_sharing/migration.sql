-- Slice 3: record when an invitation link was shared (never "delivered").
ALTER TABLE "Invitation" ADD COLUMN     "lastSharedAt" TIMESTAMP(3),
ADD COLUMN     "shareCount" INTEGER NOT NULL DEFAULT 0;
