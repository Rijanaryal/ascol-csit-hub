import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { errorResponse } from "@/lib/http";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  context: {
    params: Promise<{ assignmentId: string; fileId: string }>;
  },
) {
  try {
    const user = await getSessionUser();

    if (!user) {
      return NextResponse.json(
        { error: "Sign in to access assignment files." },
        { status: 401 },
      );
    }

    if (user.role === "student" && !user.semester) {
      return NextResponse.json(
        { error: "Your account needs a semester before assignment files can be shown." },
        { status: 403 },
      );
    }

    const { assignmentId, fileId } = await context.params;

    const assignment = await prisma.assignment.findFirst({
      where: {
        id: assignmentId,
        ...(user.role === "teacher"
          ? { teacherId: user.id }
          : { published: true, semester: user.semester! }),
      },
      include: {
        files: {
          where: { id: fileId },
          take: 1,
        },
      },
    });

    const file = assignment?.files[0];

    if (!file) {
      return NextResponse.json(
        { error: "Assignment file was not found." },
        { status: 404 },
      );
    }

    const allowedTypes = [
      "application/pdf",
      "image/jpeg",
      "image/png",
      "image/webp",
    ];

    const contentType = allowedTypes.includes(file.contentType)
      ? file.contentType
      : "application/octet-stream";

    return new Response(Buffer.from(file.data), {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        "Content-Length": String(file.size),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}