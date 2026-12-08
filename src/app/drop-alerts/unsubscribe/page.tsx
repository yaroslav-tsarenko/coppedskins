import { Suspense } from "react";
import { DropAlertsAction } from "@/components/shared/DropAlertsAction/DropAlertsAction";

export const metadata = { title: "Unsubscribe from Drop alerts — Coppedskins", robots: { index: false, follow: false } };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <DropAlertsAction kind="unsubscribe" />
    </Suspense>
  );
}
