
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { errorResponse } from "@/lib/http";

const interactionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("bookmark") }),
  z.object({
    action: z.literal("rate"),
    value: z.number().int().min(1).max(5),
  }),
  z.object({
    action: z.literal("vote"),
    option: z.number().int().min(0).max(7),
  }),
  z.object({ action: z.literal("helpful") }),
  z.object({ action: z.literal("interest") }),
  z.object({ action: z.literal("complete") }),
  z.object({ action: z.literal("verify") }),
  z.object({
    action: z.literal("answer"),
    option: z.number().int().min(0).max(7),
  }),
]);

function toUiType(type: string) {
  return type.replaceAll("_", "-");
}

function arrayValue(value: unknown): string[] {
  return Array.isArray(value) ? value as string[] : [];
}

function jsonArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? value as T[] : [];
}

function serialize(entry: any, userId: string) {
  const votes = jsonArray<{ userId: string; option: number }>(entry.votes);
  const ratings = jsonArray<{ userId: string; value: number }>(entry.ratings);

  const bookmarks = arrayValue(entry.bookmarks);
  const helpfulBy = arrayValue(entry.helpfulBy);
  const interestedBy = arrayValue(entry.interestedBy);
  const completedBy = arrayValue(entry.completedBy);

  const options = entry.options ?? [];

  const userVote = votes.find(
    (vote) => vote.userId === userId,
  )?.option;

  const userRating = ratings.find(
    (rating) => rating.userId === userId,
  )?.value;

  return {
    id: entry.id,
    type: toUiType(entry.type),
    title: entry.title,
    body: entry.body,
    subject: entry.subject ?? undefined,
    semester: entry.semester ?? undefined,
    tags: entry.tags ?? [],
    dueAt: entry.dueAt?.toISOString(),
    options,
    authorName: entry.anonymous
      ? "Anonymous student"
      : entry.author?.name ?? "Unknown",
    authorRole: entry.author?.role ?? "student",
    anonymous: entry.anonymous,
    verified: entry.verified,
    createdAt: entry.createdAt.toISOString(),
    bookmarked: bookmarks.includes(userId),
    rating: userRating,
    votes: entry.type === "campus_polls" && userVote !== undefined
      ? options.map(
          (_: string, index: number) =>
            votes.filter((vote) => vote.option === index).length,
        )
      : undefined,
    userVote,
    helpfulCount: helpfulBy.length,
    interestedCount: interestedBy.length,
    userInterested: interestedBy.includes(userId),
    completed: completedBy.includes(userId),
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

async function getEntry(entryId: string) {
  return prisma.campusEntry.findUnique({
    where: { id: entryId },
    include: {
      author: {
        select: {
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
    },
  });
}

export async function POST(
  request: Request,
  context: { params: Promise<{ entryId: string }> },
) {
  try {
    const user = await getSessionUser();
    const { entryId } = await context.params;

    const parsed = interactionSchema.safeParse(await request.json());

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Choose a valid action." },
        { status: 400 },
      );
    }

    const action = parsed.data;

    if (!user?.id && action.action !== "answer") {
      return NextResponse.json(
        { error: "Sign in to use this feature." },
        { status: 401 },
      );
    }

    const entry = await prisma.campusEntry.findUnique({
      where: { id: entryId },
    });

    if (!entry) {
      return NextResponse.json(
        { error: "This post was not found." },
        { status: 404 },
      );
    }

    // Question answering remains available without signing in.
    if (action.action === "answer") {
      if (
        entry.type !== "question_bank" ||
        action.option >= entry.options.length
      ) {
        return NextResponse.json(
          { error: "Choose an answer from this question." },
          { status: 400 },
        );
      }

      if (typeof entry.correctIndex !== "number") {
        return NextResponse.json(
          { error: "This question does not have a correct answer set." },
          { status: 400 },
        );
      }

      return NextResponse.json({
        correct: action.option === entry.correctIndex,
        explanation: entry.body,
      });
    }

    if (!user?.id) {
      return NextResponse.json(
        { error: "Sign in to use this feature." },
        { status: 401 },
      );
    }

    const userId = user.id;

    // Read-modify-write interactions are performed in a transaction.
    await prisma.$transaction(async (tx) => {
      const current = await tx.campusEntry.findUnique({
        where: { id: entryId },
      });

      if (!current) {
        throw new Error("ENTRY_NOT_FOUND");
      }

      switch (action.action) {
        case "bookmark": {
          const values = arrayValue(current.bookmarks);
          const next = values.includes(userId)
            ? values.filter((id) => id !== userId)
            : [...values, userId];

          await tx.campusEntry.update({
            where: { id: entryId },
            data: { bookmarks: next },
          });
          break;
        }

        case "rate": {
          const ratings = jsonArray<{
            userId: string;
            value: number;
          }>(current.ratings);

          const next = [
            ...ratings.filter((rating) => rating.userId !== userId),
            { userId, value: action.value },
          ];

          await tx.campusEntry.update({
            where: { id: entryId },
            data: { ratings: next as any },
          });
          break;
        }

        case "vote": {
          if (
            current.type !== "campus_polls" ||
            action.option >= current.options.length
          ) {
            throw new Error("INVALID_POLL_OPTION");
          }

          const votes = jsonArray<{
            userId: string;
            option: number;
          }>(current.votes);

          const next = [
            ...votes.filter((vote) => vote.userId !== userId),
            { userId, option: action.option },
          ];

          await tx.campusEntry.update({
            where: { id: entryId },
            data: { votes: next as any },
          });
          break;
        }

        case "helpful": {
          const values = arrayValue(current.helpfulBy);
          const next = values.includes(userId)
            ? values.filter((id) => id !== userId)
            : [...values, userId];

          await tx.campusEntry.update({
            where: { id: entryId },
            data: { helpfulBy: next },
          });
          break;
        }

        case "interest": {
          const values = arrayValue(current.interestedBy);
          const next = values.includes(userId)
            ? values.filter((id) => id !== userId)
            : [...values, userId];

          await tx.campusEntry.update({
            where: { id: entryId },
            data: { interestedBy: next },
          });
          break;
        }

        case "complete": {
          const values = arrayValue(current.completedBy);
          const next = values.includes(userId)
            ? values.filter((id) => id !== userId)
            : [...values, userId];

          await tx.campusEntry.update({
            where: { id: entryId },
            data: { completedBy: next },
          });
          break;
        }

        case "verify": {
          if (user.role !== "teacher") {
            throw new Error("TEACHER_REQUIRED");
          }

          if (
            ![
              "notes_exchange",
              "verified_resources",
              "lab_repository",
              "question_bank",
            ].includes(current.type)
          ) {
            throw new Error("ENTRY_CANNOT_BE_VERIFIED");
          }

          await tx.campusEntry.update({
            where: { id: entryId },
            data: current.verified
              ? {
                  verified: false,
                  verifiedBy: null,
                  verifiedAt: null,
                }
              : {
                  verified: true,
                  verifiedBy: userId,
                  verifiedAt: new Date(),
                },
          });
          break;
        }
      }
    });

    const updated = await getEntry(entryId);

    return NextResponse.json({
      entry: updated ? serialize(updated, userId) : null,
    });
  } catch (error: any) {
    if (error?.message === "ENTRY_NOT_FOUND") {
      return NextResponse.json(
        { error: "This post was not found." },
        { status: 404 },
      );
    }

    if (error?.message === "INVALID_POLL_OPTION") {
      return NextResponse.json(
        { error: "Choose an option from this poll." },
        { status: 400 },
      );
    }

    if (error?.message === "TEACHER_REQUIRED") {
      return NextResponse.json(
        { error: "Only a teacher account can verify a resource." },
        { status: 403 },
      );
    }

    if (error?.message === "ENTRY_CANNOT_BE_VERIFIED") {
      return NextResponse.json(
        { error: "This kind of post cannot be verified." },
        { status: 400 },
      );
    }

    console.error("Feature interaction error:", error);
    return errorResponse(error);
  }
}
