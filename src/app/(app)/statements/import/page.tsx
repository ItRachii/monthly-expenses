import { notFound } from "next/navigation";
import Link from "next/link";
import { requireUser } from "@/lib/session";
import { statementsEnabled } from "@/lib/features";
import { listInstalments, loanSaltFor } from "@/lib/loans";
import { ImportStatement } from "../ImportStatement";

// Import a card statement: read it, confirm, save the whole of it. Behind
// the statements feature flag (see src/lib/features.ts).
export default async function ImportStatementPage() {
  if (!statementsEnabled()) notFound();
  const user = await requireUser();
  const known = await listInstalments(user.email);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1>Import statement</h1>
        <Link href="/statements" className="btn-secondary">
          Card statements
        </Link>
      </div>
      <ImportStatement loanSalt={loanSaltFor(user.email)} known={known} />
    </div>
  );
}
