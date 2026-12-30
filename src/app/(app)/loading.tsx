// Shown instantly on navigation between pages in this group while the server
// component fetches its data. Keeps the sidebar in place and avoids the "frozen
// on the old page" feel. Also lets <Link> prefetch a loading state for these
// force-dynamic routes.
export default function Loading() {
  return (
    <div className="animate-pulse space-y-6">
      <div className="h-8 w-48 rounded-lg bg-ink/10" />
      {/* The shape most pages open with: two lead cards, then a grid of cards. */}
      <div className="page-grid">
        {Array.from({ length: 2 }).map((_, i) => (
          <div key={i} className="col-span-full h-32 rounded-xl bg-ink/10 lg:col-span-6" />
        ))}
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="col-span-full h-28 rounded-xl bg-ink/10 md:col-span-4" />
        ))}
      </div>
    </div>
  );
}
