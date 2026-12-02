import { notFound } from "next/navigation";
import Link from "next/link";
import { requireUser } from "@/lib/session";
import { statementsEnabled } from "@/lib/features";

// Card statements home. Behind a feature flag (see src/lib/features.ts).
// The Spends, Cards and EMI views come in a later change; for now this page
// leads to the import screen and is where a fresh import lands.
export default async function StatementsPage() {
  if (!statementsEnabled()) notFound();
  await requireUser();
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1>Card statements</h1>
        <Link href="/statements/import" className="btn-primary">
          Import statement
        </Link>
      </div>
    </div>
  );
}
