
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { errorResponse } from "@/lib/http";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

const maxFileSize = 50 * 1024 * 1024;
const allowedTypes = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);
const maxFilesPerAssignment = 15;

async function matchesFileType(file: File) {
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());

  if (file.type === "application/pdf") {
    return new TextDecoder().decode(bytes.slice(0, 5)) === "%PDF-";
  }

  if (file.type === "image/jpeg") {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }

  if (file.type === "image/png") {
    return bytes.slice(0, 8).join(",") === "137,80,78,71,13,10,26,10";
  }

  if (file.type === "image/webp") {
    return (
      new TextDecoder().decode(bytes.slice(0, 4)) === "RIFF" &&
      new TextDecoder().decode(bytes.slice(8, 12)) === "WEBP"
    );
  }

  return false;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ assignmentId: string }> },
) {
  try {
    const user = await getSessionUser();

    if (!user || user.role !== "teacher") {
      return NextResponse.json(
        { error: "Teacher sign-in is required." },
        { status: 401 },
      );
    }

    const { assignmentId } = await context.params;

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
        { error: "Each file must be 50 MB or smaller." },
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
      "assignment-file";

    const fileData = Buffer.from(await file.arrayBuffer());

    const metadata = await prisma.$transaction(async (tx) => {
      const assignment = await tx.assignment.findFirst({
        where: {
          id: assignmentId,
          teacherId: user.id,
          published: false,
        },
        select: {
          id: true,
          _count: {
            select: { files: true },
          },
        },
      });

      if (!assignment) {
        throw new Error("ASSIGNMENT_NOT_FOUND");
      }

      if (assignment._count.files >= maxFilesPerAssignment) {
        throw new Error("MAX_FILES_REACHED");
      }

      const uploadedFile = await tx.assignmentFile.create({
        data: {
          assignmentId: assignment.id,
          name: safeName,
          contentType: file.type,
          size: file.size,
          data: fileData,
        },
        select: {
          id: true,
          name: true,
          contentType: true,
          size: true,
        },
      });

      return uploadedFile;
    });

    return NextResponse.json({ file: metadata }, { status: 201 });
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === "ASSIGNMENT_NOT_FOUND") {
        return NextResponse.json(
          { error: "Assignment was not found or is already published." },
          { status: 404 },
        );
      }

      if (error.message === "MAX_FILES_REACHED") {
        return NextResponse.json(
          { error: "An assignment can contain at most 15 files." },
          { status: 400 },
        );
      }
    }

    return errorResponse(error);
  }
}
