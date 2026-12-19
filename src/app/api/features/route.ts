
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { campusFeatureTypes, type CampusFeatureType } from "@/lib/campus-features";

export const dynamic = "force-dynamic";

const toDbType = (type: string) => type.replaceAll("-", "_");
const toUiType = (type: string) => type.replaceAll("_", "-") as CampusFeatureType;

const createEntrySchema = z.object({
  type: z.enum(campusFeatureTypes),
  title: z.string().trim().min(3).max(160),
  body: z.string().trim().min(1).max(20000),
  subject: z.string().trim().max(120).optional(),
  semester: z.coerce.number().int().min(1).max(8).optional(),
  tags: z.array(z.string().trim().min(1).max(30)).max(12).default([]),
  dueAt: z.string().datetime().optional(),
  options: z.array(z.string().trim().min(1).max(300)).max(8).default([]),
  correctIndex: z.number().int().min(0).max(7).optional(),
  anonymous: z.boolean().default(false),
}).superRefine((data, ctx) => {
  if (
    ["notes-exchange", "verified-resources", "lab-repository"].includes(data.type) &&
    (!data.subject || !data.semester)
  ) {
    ctx.addIssue({
      code: "custom",
      message: "Subject and semester are required for this feature.",
      path: ["subject"],
    });
  }

  if (data.type === "campus-polls" && data.options.length < 2) {
    ctx.addIssue({
      code: "custom",
      message: "A poll must have at least two options.",
      path: ["options"],
    });
  }

  if (data.type === "question-bank" && data.options.length > 0) {
    if (data.options.length < 2) {
      ctx.addIssue({
        code: "custom",
        message: "A question must have at least two options.",
        path: ["options"],
      });
    }

    if (
      data.correctIndex === undefined ||
      data.correctIndex >= data.options.length
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Select a valid correct answer.",
        path: ["correctIndex"],
      });
    }
  }
});

function parseJsonArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function serialize(entry: any, userId?: string) {
  const votes = parseJsonArray<{ userId: string; option: number }>(entry.votes);
  const ratings = parseJsonArray<{ userId: string; value: number }>(entry.ratings);

  const userRating = userId
    ? ratings.find((rating) => rating.userId === userId)?.value
    : undefined;

  const userVote = userId
    ? votes.find((vote) => vote.userId === userId)?.option
    : undefined;

  return {
    id: entry.id,
    type: toUiType(entry.type),
    title: entry.title,
    body: entry.body,
    subject: entry.subject ?? undefined,
    semester: entry.semester ?? undefined,
    tags: entry.tags ?? [],
    dueAt: entry.dueAt?.toISOString(),
    options: entry.options ?? [],
    authorName: entry.anonymous ? "Anonymous student" : entry.author?.name ?? "Unknown",
    authorRole: entry.author?.role ?? "student",
    anonymous: entry.anonymous,
    verified: entry.verified,
    createdAt: entry.createdAt.toISOString(),
    bookmarked: userId ? entry.bookmarks.includes(userId) : false,
    rating: userRating,
    votes: entry.options.map(
      (_: string, index: number) =>
        votes.filter((vote) => vote.option === index).length,
    ),
    userVote,
    helpfulCount: entry.helpfulBy.length,
    interestedCount: entry.interestedBy.length,
    userInterested: userId ? entry.interestedBy.includes(userId) : false,
    completed: userId ? entry.completedBy.includes(userId) : false,
    file: entry.file
      ? {
          id: entry.file.id,
          name: entry.file.name,
          contentType: entry.file.contentType,
          size: entry.file.size,
        }
      : undefined,
  };
}

function getEntryInclude() {
  return {
    author: {
      select: {
        id: true,
        name: true,
        role: true,
      },
    },
    file: {
      select: {
        id: true,
        name: true,
        contentType: true,
        size: true,
      },
    },
  };
}

export async function GET(request: NextRequest) {
  try {
    const session = await getSessionUser();
    const userId = session?.id;

    const params = request.nextUrl.searchParams;
    const requestedType = params.get("type");
    const semesterParam = params.get("semester");
    const search = params.get("q")?.trim();

    const where: any = {};

    if (requestedType === "notes-of-week") {
      where.type = "notes_exchange";
      where.createdAt = {
        gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
      };
    } else if (requestedType === "smart-search") {
      where.type = {
        in: [
          "notes_exchange",
          "lab_repository",
          "question_bank",
          "verified_resources",
        ],
      };
    } else if (requestedType === "verified-resources") {
      where.type = {
        in: [
          "notes_exchange",
          "lab_repository",
          "question_bank",
          "verified_resources",
        ],
      };

      if (session?.role !== "teacher") {
        where.verified = true;
      }
    } else if (requestedType) {
      if (!campusFeatureTypes.includes(requestedType as CampusFeatureType)) {
        return NextResponse.json(
          { error: "Invalid feature type." },
          { status: 400 },
        );
      }

      where.type = toDbType(requestedType);
    }

    if (semesterParam) {
      const semester = Number(semesterParam);

      if (!Number.isInteger(semester) || semester < 1 || semester > 8) {
        return NextResponse.json(
          { error: "Invalid semester." },
          { status: 400 },
        );
      }

      where.semester = semester;
    }

    if (search) {
      where.OR = [
        { title: { contains: search, mode: "insensitive" } },
        { body: { contains: search, mode: "insensitive" } },
        { subject: { contains: search, mode: "insensitive" } },
        { tags: { has: search } },
      ];
    }

    const entries = await prisma.campusEntry.findMany({
      where,
      include: getEntryInclude(),
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    return NextResponse.json({
      entries: entries.map((entry) => serialize(entry, userId)),
    });
  } catch (error) {
    console.error("GET features error:", error);
    return NextResponse.json(
      { error: "Unable to load features." },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getSessionUser();

    if (!session?.id) {
      return NextResponse.json(
        { error: "Please sign in to create a post." },
        { status: 401 },
      );
    }

    const body = await request.json();
    const parsed = createEntrySchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Please check the submitted information.",
          details: parsed.error.flatten(),
        },
        { status: 400 },
      );
    }

    const data = parsed.data;

    const entry = await prisma.campusEntry.create({
      data: {
        type: toDbType(data.type) as any,
        title: data.title,
        body: data.body,
        subject: data.subject || null,
        semester: data.semester ?? null,
        tags: data.tags,
        dueAt: data.dueAt ? new Date(data.dueAt) : null,
        options: data.options,
        correctIndex: data.correctIndex ?? null,
        anonymous: data.type === "doubt-box" ? true : data.anonymous,
        authorId: session.id,
      },
      include: getEntryInclude(),
    });

    return NextResponse.json(
      { entry: serialize(entry, session.id) },
      { status: 201 },
    );
  } catch (error) {
    console.error("POST features error:", error);
    return NextResponse.json(
      { error: "Unable to create this post." },
      { status: 500 },
    );
  }
}
