
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { errorResponse } from "@/lib/http";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function POST(
  _request: Request,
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

    const assignment = await prisma.assignment.findFirst({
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
      return NextResponse.json(
        { error: "Assignment was not found or is already published." },
        { status: 404 },
      );
    }

    if (assignment._count.files === 0) {
      return NextResponse.json(
        { error: "Add at least one valid file before publishing." },
        { status: 400 },
      );
    }

    const result = await prisma.assignment.updateMany({
      where: {
        id: assignment.id,
        teacherId: user.id,
        published: false,
        files: {
          some: {},
        },
      },
      data: {
        published: true,
      },
    });

    if (result.count !== 1) {
      return NextResponse.json(
        { error: "Assignment could not be published. Please try again." },
        { status: 409 },
      );
    }

    return NextResponse.json({ published: true });
  } catch (error) {
    return errorResponse(error);
  }
}
