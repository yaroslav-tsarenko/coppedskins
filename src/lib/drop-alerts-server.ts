import { createHash, randomBytes } from "node:crypto";
import { Resend } from "resend";
import { prisma } from "@/lib/prisma";
import { brand, brandAddressLine } from "@/lib/brand";

/**
 * Drop alerts: double opt-in, unsubscribe and the only sanctioned way to send
 * a marketing email (policy pack v1.1, UI-09 – UI-11, V15).
 *
 * Rules this module enforces:
 * - a subscription is active only after the address owner confirms it;
 * - the confirmation email is neutral (no offers);
 * - every marketing email re-checks suppression right before sending and
 *   carries a working unsubscribe link plus one-click unsubscribe headers;
 * - no open pixels or per-recipient click tracking are added.
 */

/** How long a confirmation link stays valid. */
export const CONFIRM_TOKEN_TTL_MS = 48 * 60 * 60 * 1000;
/** Unconfirmed sign-ups older than this are deleted. */
export const PENDING_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
/** Minimum gap between two confirmation emails to the same address. */
export const RESEND_COOLDOWN_MS = 2 * 60 * 1000;

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function siteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL || "https://coppedskins.com";
  return raw.replace(/\/+$/, "");
}

export function unsubscribeUrl(token: string): string {
  return `${siteUrl()}/drop-alerts/unsubscribe?token=${encodeURIComponent(token)}`;
}

/** Active = confirmed and not unsubscribed. */
export function isActiveSubscriber(sub: { confirmedAt: Date | null; unsubscribedAt: Date | null }): boolean {
  return sub.confirmedAt !== null && sub.unsubscribedAt === null;
}

/** Remove sign-ups that were never confirmed within the retention window. */
export async function purgeExpiredPending(): Promise<void> {
  await prisma.newsletter
    .deleteMany({
      where: {
        confirmedAt: null,
        consentAt: { lt: new Date(Date.now() - PENDING_RETENTION_MS) },
        discountCode: null,
        userId: null,
      },
    })
    .catch((err) => console.error("[DropAlerts] Pending purge failed:", err));
}

// ── Email plumbing ──────────────────────────────────────────

let resend: Resend | null = null;
function getResend(): Resend | null {
  if (!process.env.RESEND_API_KEY) return null;
  if (!resend) resend = new Resend(process.env.RESEND_API_KEY);
  return resend;
}

function getFrom(): string {
  return process.env.RESEND_FROM_EMAIL || process.env.RESEND_FROM || `Coppedskins <${brand.contact.email}>`;
}

function getReplyTo(): string {
  return process.env.RESEND_REPLY_TO || brand.contact.email;
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function layout(content: string, footer: string): string {
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Coppedskins</title></head>
<body style="margin:0;padding:0;background:#f7f7f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1A1A2E;">
  <div style="max-width:600px;margin:0 auto;padding:32px 16px;">
    <div style="text-align:center;margin-bottom:24px;font-size:24px;font-weight:900;color:#3DD6F5;letter-spacing:-0.03em;">Coppedskins</div>
    <div style="background:#fff;border-radius:12px;padding:32px;border:1px solid #e5e5e5;font-size:15px;line-height:1.6;">
      ${content}
    </div>
    <div style="text-align:center;margin-top:24px;font-size:12px;color:#999;line-height:1.6;">
      ${footer}
    </div>
  </div>
</body>
</html>`;
}

function button(href: string, label: string): string {
  return `<div style="text-align:center;margin:24px 0;">
    <a href="${escapeHtml(href)}" style="display:inline-block;padding:14px 32px;background:#3DD6F5;color:#fff;text-decoration:none;border-radius:10px;font-weight:700;font-size:15px;">${label}</a>
  </div>`;
}

const companyLines = `${brand.company.legalName} &middot; Company number ${brand.company.number}<br>${escapeHtml(
  brandAddressLine,
)}<br>${brand.contact.email}`;

/** UI-10: neutral confirmation email, no offers. */
export async function sendConfirmationEmail(email: string, token: string): Promise<boolean> {
  const r = getResend();
  if (!r) {
    console.log("[DropAlerts] Resend not configured; confirmation email not sent");
    return false;
  }
  const confirmUrl = `${siteUrl()}/drop-alerts/confirm?token=${encodeURIComponent(token)}`;
  const html = layout(
    `<p style="margin:0 0 16px;">You requested Drop alerts from Coppedskins, operated by ${brand.company.legalName}. Confirm your email address to receive new skin announcements, stock updates and promotional offers.</p>
     ${button(confirmUrl, "Confirm subscription")}
     <p style="margin:0;color:#666;font-size:13px;">If you did not request this, you can ignore this email. You will not be subscribed without confirmation. This link expires in 48 hours.</p>`,
    `<p style="margin:0 0 8px;">Privacy Policy: <a href="${siteUrl()}/policies/privacy" style="color:#999;">${siteUrl()}/policies/privacy</a><br>Contact: ${brand.contact.email}</p>
     <p style="margin:0;">${companyLines}</p>`,
  );
  try {
    const { error } = await r.emails.send({
      from: getFrom(),
      to: email,
      replyTo: getReplyTo(),
      subject: "Confirm your Coppedskins Drop alerts subscription",
      html,
    });
    if (error) {
      console.error("[DropAlerts] Confirmation email failed:", error);
      return false;
    }
    return true;
  } catch (err) {
    console.error("[DropAlerts] Confirmation email exception:", err);
    return false;
  }
}

/**
 * The only way to send a Drop alerts / promotional email. Suppression is
 * re-checked immediately before sending; unsubscribed, unconfirmed or
 * unknown addresses are skipped. `contentHtml` must not contain tracking
 * pixels or per-recipient tracking links.
 */
export async function sendDropAlertEmail(args: {
  email: string;
  subject: string;
  contentHtml: string;
}): Promise<"sent" | "suppressed" | "failed"> {
  const sub = await prisma.newsletter.findUnique({ where: { email: args.email.trim().toLowerCase() } });
  if (!sub || !isActiveSubscriber(sub) || !sub.unsubscribeToken) return "suppressed";

  const r = getResend();
  if (!r) return "failed";

  const unsubUrl = unsubscribeUrl(sub.unsubscribeToken);
  const oneClickUrl = `${siteUrl()}/api/newsletter/unsubscribe?token=${encodeURIComponent(sub.unsubscribeToken)}`;
  const html = layout(
    args.contentHtml,
    `<p style="margin:0 0 8px;">You received this email because you subscribed to Coppedskins Drop alerts.<br>
       <a href="${escapeHtml(unsubUrl)}" style="color:#999;">Unsubscribe</a> &middot;
       <a href="${siteUrl()}/policies/privacy" style="color:#999;">Privacy Policy</a></p>
     <p style="margin:0;">${companyLines}</p>`,
  );
  try {
    const { error } = await r.emails.send({
      from: getFrom(),
      to: sub.email,
      replyTo: getReplyTo(),
      subject: args.subject,
      html,
      headers: {
        "List-Unsubscribe": `<${oneClickUrl}>, <mailto:${brand.contact.email}?subject=unsubscribe>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    });
    if (error) {
      console.error("[DropAlerts] Marketing email failed:", error);
      return "failed";
    }
    return "sent";
  } catch (err) {
    console.error("[DropAlerts] Marketing email exception:", err);
    return "failed";
  }
}
