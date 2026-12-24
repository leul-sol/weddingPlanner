-- Slice 2: per-wedding guest categories.
-- Replaces the free-text Guest.category column with a GuestCategory table.
-- Existing values are carried over, so no guest loses its category.

-- CreateTable
CREATE TABLE "GuestCategory" (
    "id" TEXT NOT NULL,
    "weddingId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "GuestCategory_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "GuestCategory_weddingId_idx" ON "GuestCategory"("weddingId");
CREATE UNIQUE INDEX "GuestCategory_weddingId_name_key" ON "GuestCategory"("weddingId", "name");
CREATE UNIQUE INDEX "GuestCategory_id_weddingId_key" ON "GuestCategory"("id", "weddingId");

ALTER TABLE "GuestCategory" ADD CONSTRAINT "GuestCategory_weddingId_fkey" FOREIGN KEY ("weddingId") REFERENCES "Wedding"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Default categories for every existing wedding (same list new weddings get,
-- see DEFAULT_GUEST_CATEGORIES in packages/shared).
INSERT INTO "GuestCategory" ("id", "weddingId", "name", "updatedAt")
SELECT gen_random_uuid()::text, w."id", d.name, CURRENT_TIMESTAMP
FROM "Wedding" w
CROSS JOIN (VALUES ('Family'), ('Friends'), ('Colleagues'), ('VIP')) AS d(name)
ON CONFLICT ("weddingId", "name") DO NOTHING;

-- Carry over the old free-text values ("FAMILY" -> "Family"). The old default
-- "OTHER" meant "no category" and becomes NULL.
INSERT INTO "GuestCategory" ("id", "weddingId", "name", "updatedAt")
SELECT DISTINCT ON (g."weddingId", initcap(lower(replace(trim(g."category"), '_', ' '))))
       gen_random_uuid()::text, g."weddingId",
       initcap(lower(replace(trim(g."category"), '_', ' '))), CURRENT_TIMESTAMP
FROM "Guest" g
WHERE g."category" IS NOT NULL
  AND trim(g."category") <> ''
  AND upper(trim(g."category")) <> 'OTHER'
  AND upper(trim(g."category")) <> 'VIP'
ON CONFLICT ("weddingId", "name") DO NOTHING;

-- AlterTable
ALTER TABLE "Guest" ADD COLUMN "categoryId" TEXT;

UPDATE "Guest" g
SET "categoryId" = c."id"
FROM "GuestCategory" c
WHERE c."weddingId" = g."weddingId"
  AND upper(c."name") = upper(replace(trim(g."category"), '_', ' '));

ALTER TABLE "Guest" DROP COLUMN "category";

-- Phone and email are now stored normalized so duplicate checks can compare
-- them directly (same rules as apps/api/src/guests/guest-fields.ts).
UPDATE "Guest" SET "email" = NULLIF(lower(trim("email")), '');
UPDATE "Guest" SET "phone" = NULLIF(regexp_replace(regexp_replace(trim("phone"), '^00', '+'), '[\s().\-/]', '', 'g'), '');

CREATE INDEX "Guest_weddingId_categoryId_idx" ON "Guest"("weddingId", "categoryId");

-- Composite key: a guest can only reference a category of its own wedding.
ALTER TABLE "Guest" ADD CONSTRAINT "Guest_categoryId_weddingId_fkey" FOREIGN KEY ("categoryId", "weddingId") REFERENCES "GuestCategory"("id", "weddingId") ON DELETE NO ACTION ON UPDATE CASCADE;
