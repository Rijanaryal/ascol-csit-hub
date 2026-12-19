import { z } from "zod";
import { hashPassword } from "@/lib/auth";
import { errorResponse } from "@/lib/http";
import { prisma } from "@/lib/db";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(72),
  role: z.enum(["student", "teacher"]),
  semester: z.number().int().min(1).max(8).optional(),
});

export async function POST(request: Request) {
  try {
    const parsed = registerSchema.safeParse(await request.json());

    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ??
            "Check the registration details.",
        },
        { status: 400 },
      );
    }

    const input = parsed.data;

    if (Buffer.byteLength(input.password, "utf8") > 72) {
      return NextResponse.json(
        { error: "Password must be 72 bytes or shorter." },
        { status: 400 },
      );
    }

    if (input.role === "student" && !input.semester) {
      return NextResponse.json(
        { error: "Choose your semester." },
        { status: 400 },
      );
    }

    const email = input.email.toLowerCase();

    const existingUser = await prisma.user.findUnique({
      where: { email },
    });

    if (existingUser) {
      return NextResponse.json(
        { error: "An account with that email already exists." },
        { status: 409 },
      );
    }

    const passwordHash = await hashPassword(input.password);

    const user = await prisma.user.create({
      data: {
        name: input.name,
        email,
        passwordHash,
        role: input.role,
        semester:
          input.role === "student" ? input.semester : null,
      },
    });

    return NextResponse.json(
      { role: user.role },
      { status: 201 },
    );
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      return NextResponse.json(
        { error: "An account with that email already exists." },
        { status: 409 },
      );
    }

    return errorResponse(error);
  }
}