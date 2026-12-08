import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/auth";
import { DROP_ALERTS_CONSENT_VERSION } from "@/lib/drop-alerts";
import {
  CONFIRM_TOKEN_TTL_MS,
  RESEND_COOLDOWN_MS,
  hashToken,
  isActiveSubscriber,
  newToken,
  purgeExpiredPending,
  sendConfirmationEmail,
} from "@/lib/drop-alerts-server";

// Drop alerts is marketing email: a request is accepted only with the
// separate opt-in from the form, against the current consent wording. The
// subscription stays pending until the address owner confirms it (UI-10).
const schema = z.object({
  email: z.string().email(),
  consent: z.literal(true),
  consentVersion: z.literal(DROP_ALERTS_CONSENT_VERSION),
  source: z.string().max(40).optional(),
});

// Same answer whether the address is new, pending or already active, so the
// endpoint does not reveal who is subscribed.
const pendingResponse = () => NextResponse.json({ ok: true, status: "pending" });

export async function POST(request: NextRequest) {
  let parsed: z.infer<typeof schema>;
  try {
    parsed = schema.parse(await request.json());
  } catch {
    return NextResponse.json(
      { error: "A valid email and a ticked Drop alerts consent box are required" },
      { status: 400 },
    );
  }

  try {
    const email = parsed.email.trim().toLowerCase();
    const sessionUser = await getSessionUser();
    const userId = sessionUser?.id ?? null;

    await purgeExpiredPending();

    const existing = await prisma.newsletter.findUnique({ where: { email } });
    if (existing && isActiveSubscriber(existing)) return pendingResponse();
    if (existing?.consentAt && Date.now() - existing.consentAt.getTime() < RESEND_COOLDOWN_MS) {
      return pendingResponse();
    }

    const token = newToken();
    const data = {
      consentVersion: parsed.consentVersion,
      consentSource: parsed.source ?? "footer",
      consentAt: new Date(),
      confirmTokenHash: hashToken(token),
      confirmTokenExpiresAt: new Date(Date.now() + CONFIRM_TOKEN_TTL_MS),
    };

    // userId is unique: link the signed-in user only if no other row has it.
    const canLinkUser =
      userId !== null && !(await prisma.newsletter.findUnique({ where: { userId } }));

    if (existing) {
      const linkUser = canLinkUser && !existing.userId ? { userId } : {};
      await prisma.newsletter.update({ where: { email }, data: { ...data, ...linkUser } });
    } else {
      await prisma.newsletter.create({ data: { email, userId: canLinkUser ? userId : null, ...data } });
    }

    const sent = await sendConfirmationEmail(email, token);
    if (!sent) {
      return NextResponse.json(
        { error: "We couldn't send the confirmation email. Try again later or contact us." },
        { status: 502 },
      );
    }
    return pendingResponse();
  } catch (error) {
    console.error("Newsletter subscribe error:", error);
    return NextResponse.json({ error: "Subscription failed" }, { status: 500 });
  }
}
