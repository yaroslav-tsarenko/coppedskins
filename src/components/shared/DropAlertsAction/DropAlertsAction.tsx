"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { Link } from "@/i18n/routing";
import { Button } from "@/components/ui/Button";
import { brand } from "@/lib/brand";

interface Copy {
  title: string;
  intro: string;
  action: string;
  success: string;
}

const COPY: Record<"confirm" | "unsubscribe", Copy> = {
  confirm: {
    title: "Confirm Drop alerts",
    intro:
      "Confirm that you want to receive Drop alerts: new CS2 skin announcements, stock updates and promotional emails from Coppedskins. You can unsubscribe at any time.",
    action: "Confirm subscription",
    success:
      "Your Drop alerts subscription is confirmed. Every email includes an unsubscribe link if you change your mind.",
  },
  unsubscribe: {
    title: "Unsubscribe from Drop alerts",
    intro: "Stop all Coppedskins marketing emails, including Drop alerts, stock updates and offers.",
    action: "Unsubscribe",
    success:
      "You have unsubscribed from Coppedskins marketing emails. You may still receive necessary messages about your account, orders, delivery or security.",
  },
};

/**
 * Confirmation and unsubscribe both need an explicit click: opening the link
 * alone changes nothing, so mail scanners that prefetch links cannot
 * subscribe or unsubscribe anyone.
 */
export function DropAlertsAction({ kind }: { kind: "confirm" | "unsubscribe" }) {
  const copy = COPY[kind];
  const token = useSearchParams().get("token");
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setState("busy");
    setError(null);
    try {
      const res = await fetch(`/api/newsletter/${kind}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setState("error");
        setError(data.error || "Something went wrong.");
        return;
      }
      setState("done");
    } catch {
      setState("error");
      setError("Network error.");
    }
  }

  return (
    <div className="flex min-h-[60vh] items-center justify-center bg-[color:var(--color-bg)] px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-[color:var(--color-line)] bg-[color:var(--color-bg-elevated)] p-8 sm:p-10">
        <h1 className="mb-3 font-serif text-3xl font-medium tracking-tight text-[color:var(--color-text)]">
          {copy.title}
        </h1>

        {!token ? (
          <p className="text-[15px] leading-relaxed text-[color:var(--color-text-secondary)]">
            This link is incomplete. Open the link from your email again, or contact{" "}
            <a href={`mailto:${brand.contact.email}`} className="text-[color:var(--color-accent)] hover:underline">
              {brand.contact.email}
            </a>
            .
          </p>
        ) : state === "done" ? (
          <p className="text-[15px] leading-relaxed text-[color:var(--color-text-secondary)]">{copy.success}</p>
        ) : (
          <>
            <p className="mb-6 text-[15px] leading-relaxed text-[color:var(--color-text-secondary)]">{copy.intro}</p>
            <Button onClick={run} disabled={state === "busy"} className="w-full">
              {state === "busy" ? "…" : state === "error" ? "Try again" : copy.action}
            </Button>
            {error ? (
              <p className="mt-4 text-[13px] text-[color:var(--color-danger)]">
                {error} If the problem continues, contact{" "}
                <a href={`mailto:${brand.contact.email}`} className="underline">
                  {brand.contact.email}
                </a>
                .
              </p>
            ) : null}
          </>
        )}

        <p className="mt-8 text-[13px] text-[color:var(--color-text-tertiary)]">
          Read our{" "}
          <Link href="/policies/privacy" className="text-[color:var(--color-accent)] hover:underline">
            Privacy Policy
          </Link>{" "}
          for details about your information and choices.
        </p>
      </div>
    </div>
  );
}
