
import { getSessionUser } from "@/lib/auth";
import type { Assignment } from "@/lib/assignment-types";
import { prisma } from "@/lib/db";
import { errorResponse } from "@/lib/http";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET() {
  try {
    const user = await getSessionUser();

    if (!user || user.role !== "student") {
      return NextResponse.json(
        { error: "Student sign-in is required." },
        { status: 401 },
      );
    }

    if (!user.semester) {
      return NextResponse.json(
        {
          error:
            "Your account needs a semester before assignments can be shown.",
        },
        { status: 403 },
      );
    }

    const documents = await prisma.assignment.findMany({
      where: {
        published: true,
        semester: user.semester,
      },
      include: {
        teacher: {
          select: {
            name: true,
          },
        },
        entry: {
          select: {
            subject: true,
          },
        },
        files: {
          select: {
            id: true,
            name: true,
            contentType: true,
            size: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    const assignments: Assignment[] = documents.map((document) => ({
      id: document.id,
      title: document.title,
      subject: document.entry?.subject ?? "General",
      semester: document.semester,
      description: document.description,
      teacherName: document.teacher.name,
      createdAt: document.createdAt.toISOString(),
      publishedAt: document.createdAt.toISOString(),
      dueDate: document.dueAt?.toISOString(),
      files: document.files.map((file) => ({
        id: file.id,
        name: file.name,
        contentType: file.contentType,
        size: file.size,
      })),
      published: true,
    }));

    return NextResponse.json({
      semester: user.semester,
      assignments,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
