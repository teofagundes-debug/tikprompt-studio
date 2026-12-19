import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { cleanReadyImageStorage, readyImageStorage } from "@/lib/ready-image-storage";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  const { user, response } = await requireUser();
  if (response || !user) return response;

  const { id } = await params;
  const body = await request.json();
  await prisma.product.findFirstOrThrow({ where: { id, business: { userId: user.id } } });
  const product = await prisma.product.update({
    where: { id },
    data: {
      ...(body.name !== undefined ? { name: String(body.name) } : {}),
      ...(body.description !== undefined ? { description: String(body.description ?? "") } : {}),
      ...(body.copyColor !== undefined ? { copyColor: String(body.copyColor ?? "").trim() } : {}),
      ...(body.imageUrl !== undefined ? { imageUrl: String(body.imageUrl || "") || null } : {}),
      ...(body.weeklyFocus !== undefined ? { weeklyFocus: Boolean(body.weeklyFocus) } : {}),
      ...(body.favoriteGroup !== undefined ? { favoriteGroup: String(body.favoriteGroup ?? "").trim() || null } : {})
    }
  });

  return NextResponse.json({ product });
}

export async function DELETE(_request: Request, { params }: Params) {
  const { user, response } = await requireUser();
  if (response || !user) return response;

  const { id } = await params;
  await prisma.product.findFirstOrThrow({ where: { id, business: { userId: user.id } } });
  await prisma.product.delete({ where: { id } });
  const storage = readyImageStorage();
  if (storage) await cleanReadyImageStorage(storage).catch(() => {});
  return NextResponse.json({ ok: true });
}
