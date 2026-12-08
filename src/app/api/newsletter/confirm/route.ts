import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { generateUniqueNewsletterCode } from "@/lib/discounts";
import { hashToken, newToken } from "@/lib/drop-alerts-server";

const schema = z.object({ token: z.string().min(20).max(200) });

/** Confirms a pending Drop alerts subscription. Called from the explicit
 *  "Confirm subscription" button, never from a bare GET, so link scanners
 *  cannot subscribe anyone. */
export async function POST(request: NextRequest) {
  let token: string;
  try {
    ({ token } = schema.parse(await request.json()));
  } catch {
    return NextResponse.json({ error: "Invalid confirmation link" }, { status: 400 });
  }

  try {
    const sub = await prisma.newsletter.findUnique({ where: { confirmTokenHash: hashToken(token) } });
    if (!sub || !sub.confirmTokenExpiresAt || sub.confirmTokenExpiresAt.getTime() < Date.now()) {
      return NextResponse.json(
        { error: "This confirmation link is invalid or has expired. Subscribe again to get a new one." },
        { status: 410 },
      );
    }

    await prisma.newsletter.update({
      where: { id: sub.id },
      data: {
        confirmedAt: new Date(),
        unsubscribedAt: null,
        confirmTokenHash: null,
        confirmTokenExpiresAt: null,
        unsubscribeToken: sub.unsubscribeToken ?? newToken(),
        discountCode: sub.discountCode ?? (await generateUniqueNewsletterCode()),
      },
    });

    if (sub.userId) {
      await prisma.user
        .update({ where: { id: sub.userId }, data: { newsletterSubscribed: true } })
        .catch(() => null);
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Newsletter confirm error:", error);
    return NextResponse.json({ error: "Confirmation failed. Try again." }, { status: 500 });
  }
}
