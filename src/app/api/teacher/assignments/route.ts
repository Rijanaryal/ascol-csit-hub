
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import type { Assignment } from "@/lib/assignment-types";
import { prisma } from "@/lib/db";
import { errorResponse } from "@/lib/http";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

const assignmentSchema = z.object({
  title: z.string().trim().min(3).max(120),
  subject: z.string().trim().min(2).max(100),
  semester: z.number().int().min(1).max(8),
  description: z.string().trim().max(2000).default(""),
  dueDate: z.string().datetime().optional(),
});

function serializeAssignment(document: {
  id: string;
  title: string;
  subject: string;
  semester: number;
  description: string;
  teacher: { name: string };
  createdAt: Date;
  dueAt: Date | null;
  published: boolean;
  files: {
    id: string;
    name: string;
    contentType: string;
    size: number;
  }[];
}): Assignment {
  return {
    id: document.id,
    title: document.title,
    subject: document.subject,
    semester: document.semester,
    description: document.description,
    teacherName: document.teacher.name,
    createdAt: document.createdAt.toISOString(),
    dueDate: document.dueAt?.toISOString(),
    files: document.files.map((file) => ({
      id: file.id,
      name: file.name,
      contentType: file.contentType,
      size: file.size,
    })),
    published: document.published,
  };
}

export async function GET() {
  try {
    const user = await getSessionUser();

    if (!user || user.role !== "teacher") {
      return NextResponse.json(
        { error: "Teacher sign-in is required." },
        { status: 401 },
      );
    }

    const assignments = await prisma.assignment.findMany({
      where: {
        teacherId: user.id,
      },
      include: {
        teacher: {
          select: { name: true },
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

    return NextResponse.json({
      assignments: assignments.map(serializeAssignment),
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await getSessionUser();

    if (!user || user.role !== "teacher") {
      return NextResponse.json(
        { error: "Teacher sign-in is required." },
        { status: 401 },
      );
    }

    const parsed = assignmentSchema.safeParse(
      await request.json(),
    );

    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ??
            "Check the assignment details.",
        },
        { status: 400 },
      );
    }

    const input = parsed.data;

    const assignment = await prisma.assignment.create({
      data: {
        title: input.title,
        subject: input.subject,
        semester: input.semester,
        description: input.description,
        dueAt: input.dueDate
          ? new Date(input.dueDate)
          : null,
        teacherId: user.id,
        published: false,
      },
      include: {
        teacher: {
          select: { name: true },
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
    });

    return NextResponse.json(
      {
        assignment: serializeAssignment(assignment),
      },
      { status: 201 },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
