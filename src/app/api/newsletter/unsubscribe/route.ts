import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

/**
 * Unsubscribes from all Coppedskins marketing email (UI-11). Works without
 * signing in. Accepts the token as a query parameter (RFC 8058 one-click
 * POST from mail clients) or in a JSON body (the unsubscribe page). The row
 * is kept as a suppression record with unsubscribedAt set.
 */
export async function POST(request: NextRequest) {
  let token = request.nextUrl.searchParams.get("token");
  if (!token && request.headers.get("content-type")?.includes("application/json")) {
    const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
    if (typeof body?.token === "string") token = body.token;
  }
  if (!token || token.length < 20 || token.length > 200) {
    return NextResponse.json({ error: "Invalid unsubscribe link" }, { status: 400 });
  }

  try {
    const sub = await prisma.newsletter.findUnique({ where: { unsubscribeToken: token } });
    if (!sub) {
      return NextResponse.json({ error: "Invalid unsubscribe link" }, { status: 404 });
    }
    if (!sub.unsubscribedAt) {
      await prisma.newsletter.update({
        where: { id: sub.id },
        data: { unsubscribedAt: new Date(), confirmTokenHash: null, confirmTokenExpiresAt: null },
      });
      if (sub.userId) {
        await prisma.user
          .update({ where: { id: sub.userId }, data: { newsletterSubscribed: false } })
          .catch(() => null);
      }
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Newsletter unsubscribe error:", error);
    return NextResponse.json({ error: "Unsubscribe failed" }, { status: 500 });
  }
}
