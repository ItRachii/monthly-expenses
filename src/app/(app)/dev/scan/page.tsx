import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/session";
import { isDeveloper } from "@/lib/features";
import { PageHeader } from "@/components/PageHeader";
import { ScanInspector } from "./ScanInspector";
import { InfoTip } from "@/components/InfoTip";

// Developer-only view of how a receipt is read, end to end: the same route,
// tunnel, scanner and parser as the scan screen, with every step shown.
// Anyone not in DEVELOPER_EMAILS gets a plain 404, and nothing links here.
export default async function DevScanPage() {
  const user = await requireUser();
  if (!(await isDeveloper(user.email))) notFound();
  return (
    <div className="space-y-6">
      <PageHeader
        title="Scan inspector"
        description={
          <>
            Nothing is saved.{" "}
            <InfoTip label="the scan inspector">
              Developer view. Runs images through the real scanner and parser and shows each step.
            </InfoTip>{" "}
            <Link href="/dev/metrics" className="link">Product metrics</Link>
          </>
        }
      />
      <ScanInspector />
    </div>
  );
}
