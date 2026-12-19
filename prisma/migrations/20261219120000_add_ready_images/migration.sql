CREATE TABLE "ReadyImage" (
  "id" TEXT PRIMARY KEY,
  "productId" TEXT NOT NULL REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "slot" INTEGER NOT NULL CHECK ("slot" BETWEEN 1 AND 7),
  "color" TEXT NOT NULL,
  "objectKey" TEXT NOT NULL UNIQUE,
  "bytes" INTEGER NOT NULL,
  UNIQUE ("productId", "slot")
);

CREATE TABLE "ReadyImageCleanup" (
  "objectKey" TEXT PRIMARY KEY,
  "bytes" INTEGER NOT NULL
);

CREATE FUNCTION queue_ready_image_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD."objectKey" IS DISTINCT FROM NEW."objectKey" THEN
    INSERT INTO "ReadyImageCleanup" ("objectKey", "bytes") VALUES (OLD."objectKey", OLD."bytes")
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER ready_image_cleanup
AFTER DELETE OR UPDATE OF "objectKey" ON "ReadyImage"
FOR EACH ROW EXECUTE FUNCTION queue_ready_image_cleanup();
