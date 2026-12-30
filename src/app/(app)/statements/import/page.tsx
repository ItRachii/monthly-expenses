import { notFound } from "next/navigation";
import Link from "next/link";
import { requireUser } from "@/lib/session";
import { statementsEnabled } from "@/lib/features";
import { listInstalments, loanSaltFor } from "@/lib/loans";
import { PageHeader } from "@/components/PageHeader";
import { ImportStatement } from "../ImportStatement";

// Import a card statement: read it, confirm, save the whole of it. Behind
// the statements feature flag (see src/lib/features.ts).
export default async function ImportStatementPage() {
  if (!statementsEnabled()) notFound();
  const user = await requireUser();
  const known = await listInstalments(user.email);
  return (
    <div className="space-y-6">
      <PageHeader title="Import statement">
        <Link href="/statements" className="btn-secondary">
          Card statements
        </Link>
      </PageHeader>
      <ImportStatement loanSalt={loanSaltFor(user.email)} known={known} />
    </div>
  );
}
