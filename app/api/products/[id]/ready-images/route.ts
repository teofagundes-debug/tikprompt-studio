import { randomUUID } from "node:crypto";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";
import sharp from "sharp";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { readyImageLimit, readyImageStoredBytes, readyImageUploadBytes } from "@/lib/ready-image-limits";
import { ensureReadyImageSchema } from "@/lib/ready-image-schema";
import { cleanReadyImageStorage, readyImageStorage } from "@/lib/ready-image-storage";

type Context = { params: Promise<{ id: string }> };
const imageSelect = { id: true, color: true, slot: true, used: true } as const;
const accountLimit = 256 * 1024 * 1024;
const totalLimit = 8 * 1024 * 1024 * 1024;
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

async function scope({ params }: Context): Promise<{ error: Response } | { productId: string; userId: string }> {
  const { user, response } = await requireUser();
  if (!user || response) return { error: response ?? fail("Entre na sua conta.", 401) };
  const { id } = await params;
  const product = await prisma.product.findFirst({
    where: { id, business: { userId: user.id } }, select: { id: true }
  });
  if (!product) return { error: fail("Produto não encontrado.", 404) };
  try {
    await ensureReadyImageSchema();
  } catch (error) {
    console.error("Ready image schema could not be prepared", error);
    return { error: fail("Não foi possível preparar o banco da galeria.", 503) };
  }
  return { productId: product.id, userId: user.id };
}

export async function GET(request: Request, context: Context) {
  const access = await scope(context);
  if ("error" in access) return access.error;
  const { productId } = access;
  const query = new URL(request.url).searchParams;
  const imageId = query.get("image");
  const storage = readyImageStorage();
  if (!imageId) {
    try {
      const images = await prisma.readyImage.findMany({ where: { productId }, orderBy: { slot: "asc" }, select: imageSelect });
      return NextResponse.json({ images, uploadsEnabled: Boolean(storage) }, { headers: { "Cache-Control": "private, no-store" } });
    } catch (error) {
      console.error("Ready image gallery could not load", error);
      return fail("Não foi possível carregar a galeria agora.", 503);
    }
  }
  if (!storage) return fail("Armazenamento indisponível.", 503);
  const image = await prisma.readyImage.findFirst({ where: { id: imageId, productId } });
  if (!image) return fail("Imagem não encontrada.", 404);
  try {
    const file = await storage.client.send(new GetObjectCommand({ Bucket: storage.bucket, Key: image.objectKey }), {
      abortSignal: AbortSignal.timeout(10000)
    });
    if (!file.Body) return fail("Imagem indisponível.", 502);
    const name = image.color.normalize("NFD").replace(/[^a-zA-Z0-9 _-]/g, "").trim() || "imagem";
    return new Response(file.Body.transformToWebStream(), {
      headers: {
        "Content-Type": "image/jpeg",
        "Content-Disposition": `${query.has("download") ? "attachment" : "inline"}; filename="imagem-${name}.jpg"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff"
      }
    });
  } catch {
    return fail("Não foi possível carregar a imagem.", 502);
  }
}

export async function POST(request: Request, context: Context) {
  const access = await scope(context);
  if ("error" in access) return access.error;
  const { productId, userId } = access;
  const storage = readyImageStorage();
  if (!storage) return fail("Armazenamento de imagens ainda não configurado.", 503);
  const length = Number(request.headers.get("content-length"));
  if (!Number.isSafeInteger(length) || length <= 0 || length > readyImageUploadBytes + 16384) {
    return fail("Envie um arquivo de até 5 MB.", 413);
  }
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const color = String(form?.get("color") ?? "").trim();
  const replaceId = String(form?.get("replaceId") ?? "");
  if (!(file instanceof File) || !file.size || file.size > readyImageUploadBytes || !color || color.length > 50) {
    return fail("Informe a cor e selecione uma imagem de até 5 MB.", 400);
  }

  let buffer: Buffer;
  try {
    const image = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 20_000_000, failOn: "error" });
    const metadata = await image.metadata();
    if (!["jpeg", "png", "webp"].includes(metadata.format ?? "") || (metadata.pages ?? 1) > 1) throw new Error();
    const resized = image.rotate().resize({ width: 1920, height: 1920, fit: "inside", withoutEnlargement: true }).flatten({ background: "#fff" });
    buffer = await resized.clone().jpeg({ quality: 86, mozjpeg: true }).toBuffer();
    if (buffer.length > readyImageStoredBytes) buffer = await resized.jpeg({ quality: 70, mozjpeg: true }).toBuffer();
  } catch {
    return fail("Escolha uma imagem JPG, PNG ou WebP válida.", 400);
  }
  if (buffer.length > readyImageStoredBytes) return fail("A imagem ficou muito grande após a compressão.", 413);

  const id = randomUUID();
  const objectKey = `ready-images/${id}.jpg`;
  let uploaded = false;
  try {
    const result = await prisma.$transaction(async (tx) => {
      // Serialize quota checks across uploads; the database also enforces the seven slots.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7433121)`;
      const product = await tx.product.findFirst({ where: { id: productId, business: { userId } }, select: { id: true } });
      if (!product) return fail("Produto não encontrado.", 404);
      const images = await tx.readyImage.findMany({ where: { productId }, select: { ...imageSelect, bytes: true } });
      const existing = images.find((image) => image.id === replaceId);
      if (replaceId && !existing) return fail("Imagem não encontrada.", 404);
      const slot = existing?.slot ?? Array.from({ length: readyImageLimit }, (_, i) => i + 1).find((index) => !images.some((image) => image.slot === index));
      if (!slot) return fail("Limite de 7 imagens por produto atingido.", 409);
      const account = await tx.readyImage.aggregate({ where: { product: { business: { userId } } }, _sum: { bytes: true } });
      const total = await tx.readyImage.aggregate({ _sum: { bytes: true } });
      const pending = await tx.readyImageCleanup.aggregate({ _sum: { bytes: true } });
      const previousBytes = existing?.bytes ?? 0;
      if ((account._sum.bytes ?? 0) - previousBytes + buffer.length > accountLimit) return fail("Limite de armazenamento da conta atingido.", 409);
      if ((total._sum.bytes ?? 0) + (pending._sum.bytes ?? 0) + buffer.length > totalLimit) return fail("Limite de armazenamento da galeria atingido.", 409);
      uploaded = true;
      await storage.client.send(new PutObjectCommand({
        Bucket: storage.bucket, Key: objectKey, Body: buffer, ContentType: "image/jpeg"
      }), { abortSignal: AbortSignal.timeout(5000) });
      const data = { color, objectKey, bytes: buffer.length, used: false };
      const image = existing
        ? await tx.readyImage.update({ where: { id: existing.id }, data, select: imageSelect })
        : await tx.readyImage.create({ data: { ...data, id, productId, slot }, select: imageSelect });
      return NextResponse.json({ image });
    }, { timeout: 10000 });
    await cleanReadyImageStorage(storage).catch(() => {});
    return result;
  } catch (error) {
    console.error("Ready image upload failed", error instanceof Error ? error.name : "UnknownError");
    if (uploaded) {
      try {
        if (!await prisma.readyImage.findUnique({ where: { objectKey }, select: { id: true } })) {
          await prisma.readyImageCleanup.upsert({ where: { objectKey }, create: { objectKey, bytes: buffer.length }, update: {} });
          await cleanReadyImageStorage(storage);
        }
      } catch {
        console.error("Ready image cleanup could not be queued");
      }
    }
    return fail("Não foi possível salvar a imagem. Tente novamente.", 502);
  }
}

export async function PATCH(request: Request, context: Context) {
  const access = await scope(context);
  if ("error" in access) return access.error;
  const id = new URL(request.url).searchParams.get("image");
  const body = await request.json().catch(() => null);
  if (!id || typeof body?.used !== "boolean") return fail("Informe a imagem e a marcação.", 400);

  try {
    const result = await prisma.readyImage.updateMany({
      where: { id, productId: access.productId, product: { business: { userId: access.userId } } },
      data: { used: body.used }
    });
    if (!result.count) return fail("Imagem não encontrada.", 404);
    return NextResponse.json({ used: body.used });
  } catch (error) {
    console.error("Ready image usage update failed", error);
    return fail("Não foi possível salvar a marcação.", 503);
  }
}

export async function DELETE(request: Request, context: Context) {
  const access = await scope(context);
  if ("error" in access) return access.error;
  const id = new URL(request.url).searchParams.get("image");
  if (!id) return fail("Informe a imagem.", 400);
  const result = await prisma.readyImage.deleteMany({ where: { id, productId: access.productId } });
  if (!result.count) return fail("Imagem não encontrada.", 404);
  const storage = readyImageStorage();
  if (storage) await cleanReadyImageStorage(storage).catch(() => {});
  return NextResponse.json({ ok: true });
}
