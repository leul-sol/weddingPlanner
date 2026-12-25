-- Invitation designer (slice 8).

-- Built-in global templates are identified by a stable key.
ALTER TABLE "InvitationTemplate" ADD COLUMN "key" TEXT;
CREATE UNIQUE INDEX "InvitationTemplate_key_key" ON "InvitationTemplate"("key");

-- Wedding copies now belong to their wedding: drop orphans, then add the FK
-- so deleting a wedding deletes its copies.
DELETE FROM "InvitationTemplate"
WHERE "weddingId" IS NOT NULL AND "weddingId" NOT IN (SELECT "id" FROM "Wedding");
ALTER TABLE "InvitationTemplate" ADD CONSTRAINT "InvitationTemplate_weddingId_fkey"
  FOREIGN KEY ("weddingId") REFERENCES "Wedding"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The design a wedding's guests see.
ALTER TABLE "Wedding" ADD COLUMN "invitationTemplateId" TEXT;
ALTER TABLE "Wedding" ADD CONSTRAINT "Wedding_invitationTemplateId_fkey"
  FOREIGN KEY ("invitationTemplateId") REFERENCES "InvitationTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;
