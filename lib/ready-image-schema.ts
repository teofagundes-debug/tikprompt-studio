import { prisma } from "@/lib/prisma";

let initialization: Promise<void> | undefined;

export function ensureReadyImageSchema() {
  initialization ??= prepareSchema().catch((error: unknown) => {
    initialization = undefined;
    throw error;
  });
  return initialization;
}

async function prepareSchema() {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(7433122)`;
    const [status] = await tx.$queryRaw<Array<{ gallery: boolean; cleanup: boolean; trigger: boolean; usedColumn: boolean }>>`
      SELECT
        to_regclass('"ReadyImage"') IS NOT NULL AS gallery,
        to_regclass('"ReadyImageCleanup"') IS NOT NULL AS cleanup,
        EXISTS (
          SELECT 1 FROM pg_trigger
          WHERE tgrelid = to_regclass('"ReadyImage"') AND tgname = 'ready_image_cleanup'
        ) AS trigger,
        EXISTS (
          SELECT 1 FROM pg_attribute
          WHERE attrelid = to_regclass('"ReadyImage"') AND attname = 'used' AND NOT attisdropped
        ) AS "usedColumn"
    `;
    if (!status.gallery) {
      await tx.$executeRaw`
        CREATE TABLE IF NOT EXISTS "ReadyImage" (
          "id" TEXT PRIMARY KEY,
          "productId" TEXT NOT NULL REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE,
          "slot" INTEGER NOT NULL CHECK ("slot" BETWEEN 1 AND 7),
          "color" TEXT NOT NULL,
          "objectKey" TEXT NOT NULL UNIQUE,
          "bytes" INTEGER NOT NULL,
          UNIQUE ("productId", "slot")
        )
      `;
    }
    if (!status.usedColumn) {
      await tx.$executeRaw`ALTER TABLE "ReadyImage" ADD COLUMN IF NOT EXISTS "used" BOOLEAN NOT NULL DEFAULT false`;
    }
    if (!status.cleanup) {
      await tx.$executeRaw`
        CREATE TABLE IF NOT EXISTS "ReadyImageCleanup" (
          "objectKey" TEXT PRIMARY KEY,
          "bytes" INTEGER NOT NULL
        )
      `;
    }
    if (!status.trigger) {
      await tx.$executeRaw`
        CREATE OR REPLACE FUNCTION queue_ready_image_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF TG_OP = 'DELETE' OR OLD."objectKey" IS DISTINCT FROM NEW."objectKey" THEN
            INSERT INTO "ReadyImageCleanup" ("objectKey", "bytes")
            VALUES (OLD."objectKey", OLD."bytes") ON CONFLICT DO NOTHING;
          END IF;
          RETURN NULL;
        END;
        $$
      `;
      await tx.$executeRaw`
        CREATE TRIGGER ready_image_cleanup
        AFTER DELETE OR UPDATE OF "objectKey" ON "ReadyImage"
        FOR EACH ROW EXECUTE FUNCTION queue_ready_image_cleanup()
      `;
    }
  });
}
