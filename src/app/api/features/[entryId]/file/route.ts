
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { errorResponse } from "@/lib/http";

export const runtime = "nodejs";

const maxFileSize = 20 * 1024 * 1024;

const allowedTypes = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

async function matchesFileType(file: File) {
  const bytes = new Uint8Array(
    await file.slice(0, 12).arrayBuffer(),
  );

  if (file.type === "application/pdf") {
    return new TextDecoder().decode(bytes.slice(0, 5)) === "%PDF-";
  }

  if (file.type === "image/jpeg") {
    return bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff;
  }

  if (file.type === "image/png") {
    return bytes.slice(0, 8).join(",") ===
      "137,80,78,71,13,10,26,10";
  }

  if (file.type === "image/webp") {
    return new TextDecoder().decode(bytes.slice(0, 4)) === "RIFF" &&
      new TextDecoder().decode(bytes.slice(8, 12)) === "WEBP";
  }

  return false;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ entryId: string }> },
) {
  try {
    const user = await getSessionUser();

    if (!user?.id) {
      return NextResponse.json(
        { error: "Sign in to upload a resource." },
        { status: 401 },
      );
    }

    const { entryId } = await context.params;

    const entry = await prisma.campusEntry.findFirst({
      where: {
        id: entryId,
        authorId: user.id,
        type: {
          in: ["notes_exchange", "lab_repository"],
        },
      },
      select: {
        id: true,
        file: { select: { id: true } },
      },
    });

    if (!entry) {
      return NextResponse.json(
        { error: "Resource post was not found." },
        { status: 404 },
      );
    }

    if (entry.file) {
      return NextResponse.json(
        { error: "This post already has a file attached." },
        { status: 409 },
      );
    }

    const requestLength = Number(request.headers.get("content-length"));

    if (
      Number.isFinite(requestLength) &&
      requestLength > maxFileSize + 256 * 1024
    ) {
      return NextResponse.json(
        { error: "Files must be 20 MB or smaller." },
        { status: 413 },
      );
    }

    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json(
        { error: "Choose a PDF or image to upload." },
        { status: 400 },
      );
    }

    if (file.size > maxFileSize) {
      return NextResponse.json(
        { error: "Files must be 20 MB or smaller." },
        { status: 413 },
      );
    }

    if (!allowedTypes.has(file.type) || !(await matchesFileType(file))) {
      return NextResponse.json(
        { error: "Only valid PDF, JPEG, PNG, or WebP files are allowed." },
        { status: 415 },
      );
    }

    const safeName =
      file.name.replace(/[\\/\r\n"]/g, "_").slice(0, 180) ||
      "study-resource";

    const data = new Uint8Array(await file.arrayBuffer());

    // The unique entryId constraint prevents attaching multiple files.
    const storedFile = await prisma.resourceFile.create({
      data: {
        entryId: entry.id,
        name: safeName,
        contentType: file.type,
        size: file.size,
        data,
      },
      select: {
        id: true,
        name: true,
        contentType: true,
        size: true,
      },
    });

    return NextResponse.json({ file: storedFile }, { status: 201 });
  } catch (error: any) {
    if (error?.code === "P2002") {
      return NextResponse.json(
        { error: "This post already has a file attached." },
        { status: 409 },
      );
    }

    console.error("Resource upload error:", error);
    return errorResponse(error);
  }
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ entryId: string }> },
) {
  try {
    const user = await getSessionUser();

    if (!user?.id) {
      return NextResponse.json(
        { error: "Sign in to access shared resources." },
        { status: 401 },
      );
    }

    const { entryId } = await context.params;

    const file = await prisma.resourceFile.findUnique({
      where: { entryId },
      select: {
        name: true,
        contentType: true,
        size: true,
        data: true,
      },
    });

    if (!file) {
      return NextResponse.json(
        { error: "Resource file was not found." },
        { status: 404 },
      );
    }

    const contentType = allowedTypes.has(file.contentType)
      ? file.contentType
      : "application/octet-stream";

    return new Response(new Uint8Array(file.data), {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition":
          `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        "Content-Length": String(file.size),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("Resource download error:", error);
    return errorResponse(error);
  }
}
