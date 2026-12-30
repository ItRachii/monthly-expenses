"use client";

import Link from "next/link";
import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createGroupAction } from "@/lib/actions/groups";
import { ChevronRightIcon, GroupAddIcon, XIcon } from "@/components/Icons";
import { formatINR } from "@/lib/format";
import { SETTLE_EPS } from "@/lib/settlementMath";
import { Modal } from "@/components/Modal";
import { PageHeader } from "@/components/PageHeader";


export interface GroupItem {
  id: string;
  name: string;
  description: string | null;
  memberCount: number;
  /** Your all-months position in the group: positive means you are owed. */
  net: number;
  unread: number;
}

function Position({ net }: { net: number }) {
  if (net > SETTLE_EPS) return <span className="text-positive">You are owed {formatINR(net)}</span>;
  if (net < -SETTLE_EPS) return <span className="text-negative">You owe {formatINR(-net)}</span>;
  return <span>Settled up</span>;
}

// The groups list: each row opens the group screen, whose gear holds the
// settings. Creating a group happens here.
export function GroupsManager({ groups, children }: { groups: GroupItem[]; /** Shown above the list: pending invites. */ children?: React.ReactNode }) {
  const [showCreate, setShowCreate] = useState(false);

  return (
    <div className="space-y-6">
      <PageHeader title="Groups">
        <button type="button" className="btn-primary max-md:hidden" onClick={() => setShowCreate(true)}>
          Create group
        </button>
      </PageHeader>
      {children}
      {groups.length === 0 ? (
        <div className="alert-info">
          You are not part of any group yet. Create one to get started, or
          wait for an invite!
        </div>
      ) : (
        // Bottom room so the create button never covers the last row.
        <div className="page-grid pb-20 md:pb-0">
          {groups.map((g) => (
            <Link
              key={g.id}
              href={`/g/${encodeURIComponent(g.id)}`}
              className="card col-span-full flex min-w-0 items-center gap-3 transition lg:col-span-6 hover:bg-ink/5 active:scale-[0.99]"
            >
              <div className="min-w-0 flex-1">
                <h2 className="subsection-title truncate">{g.name}</h2>
                <div className="truncate text-sm text-muted">
                  <Position net={g.net} />
                  {g.memberCount > 0 ? <> · {g.memberCount} member{g.memberCount === 1 ? "" : "s"}</> : null}
                </div>
              </div>
              {g.unread > 0 ? (
                <span className="shrink-0 rounded-full bg-primary px-2 py-0.5 text-xs font-semibold tabular-nums text-white">
                  {g.unread > 99 ? "99+" : g.unread}
                  <span className="sr-only"> unread</span>
                </span>
              ) : null}
              <ChevronRightIcon className="h-5 w-5 shrink-0 text-muted" />
            </Link>
          ))}
        </div>
      )}

      {/* Phones: a floating button to create a group, above the bottom nav.
          Desktop has it in the header. */}
      <button
        type="button"
        onClick={() => setShowCreate(true)}
        aria-label="Create a group"
        title="Create a group"
        className="fixed right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 grid h-14 w-14 place-items-center rounded-full border border-ink/15 bg-surface shadow-xl transition hover:bg-ink/5 active:scale-95 md:hidden"
      >
        <GroupAddIcon className="h-7 w-7 text-primary-light" />
      </button>

      {showCreate ? (
        <CreateGroupModal onClose={() => setShowCreate(false)} />
      ) : null}
    </div>
  );
}

function CreateGroupModal({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const uid = useId();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await createGroupAction(name, description);
      if (res.ok) {
        router.refresh();
        onClose();
      } else {
        setError(res.error ?? "Something went wrong.");
      }
    });
  }

  return (
    <Modal sheet width="32rem" labelledBy={`${uid}-title`} onClose={onClose}>
      <form
        onSubmit={submit}
        className="sheet card w-full space-y-4 rounded-b-none md:rounded-xl"
        style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom))" }}
      >
        <div className="flex items-center justify-between">
          <h2 id={`${uid}-title`} className="section-title">Create a group</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="icon-btn"
          >
            <XIcon />
          </button>
        </div>
        <div>
          <label htmlFor={`${uid}-name`} className="label">Group name *</label>
          <input
            id={`${uid}-name`}
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Apartment Mates"
            data-autofocus
          />
        </div>
        <div>
          <label htmlFor={`${uid}-description`} className="label">Description (optional)</label>
          <textarea
            id={`${uid}-description`}
            className="textarea"
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What is this group for?"
          />
        </div>
        {error ? <div className="alert-error">{error}</div> : null}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={pending}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={pending}>
            {pending ? "Creating…" : "Create group"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
