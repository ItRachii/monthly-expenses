import { GroupsIcon, ProfileIcon } from "@/components/NavIcons";
import { PageHeader } from "@/components/PageHeader";
import Link from "next/link";
import { offlineOwnerFor, requireUser } from "@/lib/session";
import { getUserGroups } from "@/lib/groups";
import { SPLIT_EQUAL } from "@/lib/constants";
import { buildAddSetup } from "@/lib/addSetup";
import { AddExpenseForm } from "./AddExpenseForm";
import { ReceiptScanner } from "./ReceiptScanner";

// Two-step Splitwise-style flow: first pick WHERE the expense goes (Personal
// or a group), then fill the form scoped to that choice.
export default async function AddPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const user = await requireUser();
  const ctxParam = typeof sp.ctx === "string" ? sp.ctx : undefined;

  // Step 1 — no destination chosen yet: show the chooser.
  if (!ctxParam) {
    const groups = await getUserGroups(user.email);
    return (
      <div className="space-y-6">
        <PageHeader title="Add expense" description="Where should this expense go?" />
        <div className="page-grid">
          <Link
            href="/add?ctx=personal"
            className="card col-span-full flex min-w-0 items-center gap-3 transition hover:border-ink/20 hover:bg-ink/5 md:col-span-4"
          >
            <span aria-hidden className="text-2xl leading-none">
              <ProfileIcon />
            </span>
            <span>
              <span className="block font-semibold">Personal</span>
              <span className="block text-xs text-muted">Just your own ledger</span>
            </span>
          </Link>
          {groups.map((g) => (
            <Link
              key={g.id}
              href={`/add?ctx=${encodeURIComponent(g.id)}`}
              className="card col-span-full flex min-w-0 items-center gap-3 transition hover:border-ink/20 hover:bg-ink/5 md:col-span-4"
            >
              <span aria-hidden className="text-2xl leading-none">
                <GroupsIcon />
              </span>
              <span>
                <span className="block font-semibold">{g.name}</span>
                <span className="block text-xs text-muted">
                  Split with the group
                </span>
              </span>
            </Link>
          ))}
        </div>
        <p className="text-xs text-muted">
          Need a new group?{" "}
          <Link href="/groups" className="link">
            Create one here
          </Link>
          .
        </p>
      </div>
    );
  }

  // Step 2 — destination chosen: the form, scoped to it.
  const res = await buildAddSetup(user.email, ctxParam);
  const setup = "setup" in res ? res.setup : null;
  const destination = setup?.name ?? "Personal";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Add expense"
        description={
          <>
            Adding to <strong className="font-semibold text-ink">{destination}</strong>{" "}
            <Link href="/add" className="link">
              Change
            </Link>
          </>
        }
      />

      {!setup ? (
        <div className="alert-error">{"error" in res ? res.error : "Something went wrong."}</div>
      ) : (
        // Forms keep to the main column: long lines of fields are hard to follow.
        <div className="page-grid">
          <div className="page-main space-y-6">
            <ReceiptScanner
              ctx={setup.ctx}
              isPersonal={setup.isPersonal}
              categories={setup.categories}
              payerOptions={setup.payerOptions}
              splitOptions={setup.splitOptions}
              defaultPayer={setup.defaultPayer}
            />
            <AddExpenseForm
              ctx={setup.ctx}
              isPersonal={setup.isPersonal}
              categories={setup.categories}
              payerOptions={setup.payerOptions}
              splitOptions={setup.splitOptions}
              defaultPayer={setup.defaultPayer}
              defaultSplit={SPLIT_EQUAL}
              memberCount={setup.memberCount}
              offlineOwner={offlineOwnerFor(user)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
