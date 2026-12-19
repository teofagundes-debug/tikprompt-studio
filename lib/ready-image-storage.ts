import { DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { prisma } from "@/lib/prisma";

export function readyImageStorage() {
  const account = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_READY_IMAGES_BUCKET;
  if (!account || !accessKeyId || !secretAccessKey || !bucket) return null;

  return {
    bucket,
    client: new S3Client({
      endpoint: `https://${account}.r2.cloudflarestorage.com`,
      region: "auto",
      credentials: { accessKeyId, secretAccessKey },
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED"
    })
  };
}

export async function cleanReadyImageStorage(storage: NonNullable<ReturnType<typeof readyImageStorage>>) {
  const pending = await prisma.readyImageCleanup.findMany({ take: 8 });
  await Promise.all(pending.map(async ({ objectKey }) => {
    try {
      await storage.client.send(new DeleteObjectCommand({ Bucket: storage.bucket, Key: objectKey }), {
        abortSignal: AbortSignal.timeout(3000)
      });
      await prisma.readyImageCleanup.deleteMany({ where: { objectKey } });
    } catch {
      // Keep the deletion queued for the next gallery operation.
    }
  }));
}
